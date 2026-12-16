// pipeline-end-summary — SAF: akış-sonu DÜRÜST özet satırlarını üretir.
//
// "Sessizce TAMAMLANDI deme" (YZLLM'in #1 endişesi): mekanik gate'ler (Faz 10-17)
// SOFT olduğundan pipeline bir gate patlasa bile `phase-N-complete` yazıp devam
// eder → eski özet yalnız smoke/auth'a bakıp "Akış tamamlandı" diyebiliyordu. Bu
// modül computeVerdict (gate-fail + güvenlik-skip) ile Faz-16 doğrulamasını
// birleştirip işin GERÇEKTEN doğrulanıp doğrulanmadığını açıkça yazar.
//
// Saf (IO yok) → orchestrator vitest'te test edilebilir; index.ts yalnız audit/
// cost okuyup bu fonksiyonu çağırır + sonucu emit eder.

import { realAppSkipPhrase, type HarnessVerdict } from "./harness-verdict.js";
import type { Phase16Verification } from "./playwright-setup.js";
import type { ScopeQuestionCounts } from "./phase-9-debate-review.js";

/** readCosts CostRecord'unun bu özetin ihtiyaç duyduğu yapısal alt-kümesi. */
export interface PipelineEndCost {
  phase: number;
  turns: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
}

/**
 * "Uygulama bu koşuda GERÇEKTEN çalıştı mı?" sorusuna dair POZİTİF kanıtlar.
 *
 * NEDEN (2026-09-18): pipeline sonunda bu soruyu soran hiçbir şey yoktu. Yerine geçen ölçüt
 * "proje klasöründe görünür bir şey var mı"ydı — içeriğe, derlemeye, çalışmaya bakmıyor. Canlı
 * kanıt: 27 dosyalık bir proje vardı, uygulama hiç açılmadı, ekran bomboştu ve akış bunu hiç
 * sormadı. Buradaki alanlar zaten ÜRETİLEN sinyallerdir; tek yaptığımız onları bir satırda toplamak.
 */
export interface RunEvidence {
  /** Faz 16 E2E gerçekten koştu ve geçti. */
  e2ePassed: boolean;
  /** Faz 6 görsel taraması ekranı boş BULMADI (yani bir şey render olmuş). */
  screenNotBlank: boolean;
  /** Uygulamanın giriş zinciri tarandı ve sağlam çıktı. */
  entryGraphOk: boolean;
  /** Bu koşuda çalışma zamanı hatası kaydedilmedi. */
  noRuntimeErrors: boolean;
}

export interface PipelineEndInput {
  /** state.intent_summary (boş olabilir). */
  intent: string;
  /** Faz 16 (E2E) doğrulama: smoke gerçek mi yer-tutucu mu, giriş yapıldı mı. */
  v16: Phase16Verification;
  /** computeVerdict çıktısı; audit okunamazsa null (özet yine üretilir). */
  verdict: HarnessVerdict | null;
  /** Faz-bazında token harcaması (boş olabilir). */
  costs: PipelineEndCost[];
  /** Uygulamanın çalıştığına dair pozitif kanıtlar (verilmezse satır basılmaz). */
  evidence?: RunEvidence;
  /** Hükümle AYNI "istek sınandı mı" boşlukları (harness-verdict featureVerificationGaps; prompt 48). */
  verificationGaps?: string[];
  /** Bu yinelemede `realapp-verify-pass` var mı (olumlu satır). */
  featureVerified?: boolean;
  /** Prompt 224: bu istekteki kapsam dışı koruma bulgularının sayıları (`risk-scope-question`; yoksa satır basılmaz). */
  scopeQuestions?: ScopeQuestionCounts;
  /** Prompt 247: bu istekte değişen eski testler ve değiştiren yol (`oldTestChanges`; boşsa satır basılmaz). */
  oldTestsChanged?: OldTestChange[];
  /** Prompt 252: Faz 9 çürütücüsünün yanlış alarm saydığı, geçersiz sayılıp kaldırılan düşman testleri (boşsa satır basılmaz). */
  removedAdversarialTests?: string[];
}

/**
 * SAF (prompt 252): bu istekte kaldırılan düşman testlerinin adları (`adversarial-refuted-test-removed`, ayrıntı JSON {file, test,
 * reason}); okunamayan satır atlanır, aynı ad bir kez.
 */
export function removedAdversarialTests(events: ReadonlyArray<{ event?: string; detail?: unknown }>): string[] {
  const out = new Set<string>();
  for (const e of events) {
    if (e.event !== "adversarial-refuted-test-removed") continue;
    try {
      const o = JSON.parse(String(e.detail ?? "")) as { test?: unknown };
      if (typeof o.test === "string" && o.test) out.add(o.test);
    } catch {
      /* okunamayan satır atlanır */
    }
  }
  return [...out];
}

export interface OldTestChange {
  file: string;
  by: string;
}

/**
 * SAF (prompt 247): bu istekte değişen, istekten önce var olan testler. Kaynak iki iz olayıdır: kabul edilen kapı düzeltmesi
 * (`gate-autofix-old-test-changed`, `file=… gate=N`) ve Faz 9 gerileme merceğinin onayı (`regression-old-test-approved`,
 * `<dosya> units=N`). Aynı dosya ve yol bir kez.
 */
export function oldTestChanges(events: ReadonlyArray<{ event?: string; phase?: number; detail?: unknown }>): OldTestChange[] {
  const out: OldTestChange[] = [];
  const seen = new Set<string>();
  const add = (file: string, by: string) => {
    if (!file || seen.has(`${file}\u0000${by}`)) return;
    seen.add(`${file}\u0000${by}`);
    out.push({ file, by });
  };
  for (const e of events) {
    const d = String(e.detail ?? "");
    if (e.event === "gate-autofix-old-test-changed") {
      const m = /^file=(.+?) gate=(\d+)/.exec(d);
      if (m) add(m[1]!, `Faz ${m[2]} kapı düzeltmesi`);
    } else if (e.event === "regression-old-test-approved") {
      add(d.replace(/ units=\d+$/, ""), "Faz 9, şartname istiyor onayı");
    } else if (e.event === "old-test-spec-change-approved") {
      // Prompt 286: `<dosya> units=N şartname=a onay=b` — şartnamenin açık değer değişikliği ya da bu işte onaylanmış değişiklik.
      const m = /^(.+?) units=\d+ şartname=(\d+)/.exec(d);
      if (m) add(m[1]!, m[2] !== "0" ? "şartname onayıyla" : "bu işteki onayla");
    }
  }
  return out;
}

/**
 * SAF: akış-sonu özet satırları. Gate-fail / güvenlik-skip / yer-tutucu-test /
 * giriş-yok varsa açık "KISMÎ/BAŞARISIZ — doğrulandığını söyleyemem" verdict'i;
 * hiçbiri yoksa "✅ Tamamlandı". Verdict kelimesi geliştiricinin dilinde (TR).
 */
export function buildPipelineEndLines(input: PipelineEndInput): string[] {
  const { intent, v16, verdict, costs } = input;
  const lines: string[] = ["📋 **Akış özeti**"];
  lines.push(
    intent
      ? `• İstediğin: ${intent.slice(0, 200)}`
      : "• İstediğin: (kayıtlı bir niyet özeti yok)",
  );

  const uyarilar: string[] = [];
  // Mekanik kalite-gate'leri (lint/test/perf/güvenlik/e2e/load) — en yüksek öncelik.
  if (verdict && verdict.gateFailures.length > 0) {
    const fazlar = verdict.gateFailures.map((g) => `Faz ${g.phase}`).join(", ");
    uyarilar.push(
      `Kalite-gate'leri geçemedi: ${fazlar} — bu fazların bulgusu çözülmeden (ya da kabul edilerek) geçildi, akış devam etti (sonuç doğrulanmadı).`,
    );
  }
  if (verdict && verdict.securitySkipped.length > 0) {
    uyarilar.push(
      `Güvenlik taraması atlandı (${verdict.securitySkipped.join(", ")}) — araç eksikti, "tam tarandı" denemez.`,
    );
  }
  // Prompt 108: hükümle aynı liste — işletim sisteminin engellediği kapı araçları.
  if (verdict && verdict.blockedTools.length > 0) {
    uyarilar.push(
      `Bazı kapı araçları koşamadı — işletim sistemi engelledi: ${verdict.blockedTools.join(", ")}. Bu boyutlar doğrulanmadı.`,
    );
  }
  // Prompt 110: hükümle aynı kural.
  if (verdict && verdict.integrationMissing) {
    uyarilar.push("Entegrasyon testi koşmadı — bu proje türünde uçtan uca davranışın tek kanıtı entegrasyon testleridir.");
  }
  if (verdict && verdict.e2eSkipped.length > 0) {
    uyarilar.push(
      `Uçtan uca (E2E) test koşamadı (${verdict.e2eSkipped.join(", ")}) — akış uçtan uca doğrulanmadı.`,
    );
  }
  if (verdict && verdict.realAppSkipped.length > 0) {
    // 2026-11-28 (prompt 30): uygulama açılamadığı için koşamayan adım (Faz 12 sayfa ölçümü / Faz 17) ayrı adla.
    if (verdict.realAppSkipped.includes("app-open-unavailable")) {
      uyarilar.push(
        "Çalışan uygulama gereken adım (sayfa performans ölçümü ya da sızma testi) için uygulama açılamadı — o ölçüm doğrulanmadı.",
      );
    }
    if (verdict.realAppSkipped.some((x) => x !== "app-open-unavailable")) {
      // Prompt 186: neden hükmün taşıdığı ayrıntıdan ("koşamadı (…)" ya da "sayılmadı (…)"); sabit metin yok.
      uyarilar.push(
        `Gerçek uygulama doğrulaması ${realAppSkipPhrase(verdict.realAppSkipDetails)} — fix yalnız birim-doğrulandı, çalışan app'te kanıtlanmadı.`,
      );
    }
  }
  // Prompt 217: hükümle aynı kaynak — Faz 9 deneme anahtarıyla atlandı; başka dal özeti kazansa da bu satır görünür.
  if (verdict?.riskReviewSkipped) {
    uyarilar.push(
      `Faz 9 risk incelemesi deneme anahtarıyla atlandı (${verdict.riskReviewSkipped}) — inceleme ve düzeltme dağıtımı yapılmadı, ` +
        "Faz 8'in Faz 9'a bıraktığı bulgular da incelenmedi.",
    );
  }
  // Prompt 200: hükümle aynı kaynak (`postReviewStatus`) — Faz 9'dan sonraki düzeltmelerin farkı incelenmedi.
  if (verdict?.postReviewGap) {
    uyarilar.push(`Faz 9'dan sonra yapılan düzeltmeler risk incelemesinden geçmedi (${verdict.postReviewGap}).`);
  }
  // Prompt 48: hükümle AYNI girdi (featureVerificationGaps). Verilmezse eski v16 kuralı (geriye uyum; testler).
  if (input.verificationGaps) {
    uyarilar.push(...input.verificationGaps);
  } else {
    if (v16.smokeKind === "placeholder") {
      uyarilar.push(
        "E2E testi genel bir sayfa kontrolüydü; istediğin özellik **özel olarak test edilmedi**.",
      );
    }
    if (v16.authStatus === "placeholder") {
      uyarilar.push("Giriş yapılmadı (giriş bilgisi yer tutucu).");
    }
  }
  if (input.featureVerified) {
    lines.push("• ✅ İsteğin temel senaryosu çalışan uygulamada uçtan uca doğrulandı (gerçek arka uçla).");
  }

  // SAHTE YEŞİL KÖK FİX (2026-09-15, canlı kanıt: cüzdan koşusu). Aşağıdaki dal "Sonuç" satırını
  // hükme değil, UYARI LİSTESİNİN DOLULUĞUNA bakarak seçiyordu. Liste yalnız gate hatası / atlanan
  // tarama / yer tutucu sinyallerinden dolduğu için, listesi boş olan her FAIL sessizce yeşil dala
  // düşüyordu. Kritik olan şu: computeVerdict'in ÜÇ sert FAIL yolu da bu listeleri BOŞ bırakır —
  // kayıt kurcalandı ve boş build dalları sabit boş döner, "pipeline tamamlanmadı" dalında ise koşu
  // hiç gate'e ulaşmadığı için doğal olarak boştur. Yani hüküm ne kadar ağırsa özet o kadar yeşildi.
  // Canlı kanıt: Faz 2-17 HİÇ koşmadı, hüküm FAIL geldi, kullanıcı "tüm gate'ler yeşil" okudu.
  // Hükmün kendi dürüst metni (verdict.summary) zaten üretiliyordu ama hiç okunmuyordu.
  //
  // KAPSAM SINIRI: düzeltme YALNIZ bu özet metnindedir. computeVerdict'in PASS/PARTIAL/FAIL
  // semantiğine dokunulmaz — prototip kaydı (prototype-cache)
  // o hükme bağlıdır; hükmü sertleştirmek onları sessizce devre dışı bırakırdı.
  if (verdict && verdict.verdict !== "PASS" && uyarilar.length === 0) {
    uyarilar.push(verdict.summary);
  }
  // Hüküm HİÇ hesaplanamadıysa (denetim kaydı okunamadı) "tüm gate'ler yeşil" demek kanıtsız bir
  // iddiadır. Çağıran zaten görünür uyarı veriyor ve pipeline_end'i PARTIAL emit ediyor; özet de
  // aynı gerçeği söylesin (üç kanal birbiriyle çelişmesin).
  if (!verdict && uyarilar.length === 0) {
    uyarilar.push(
      "Pipeline sonu hükmü hesaplanamadı (denetim kaydı okunamadı) — gate sonuçları doğrulanmadı.",
    );
  }

  // DÜŞTÜ, DÜZELTİLDİ (2026-11-28, prompt 28): bir kez düşüp sonra temiz geçen fazlar "geçemedi" DEĞİL —
  // uyarı listesine girmez. Prompt 271: MyCL kendi onarımını sohbete yazmaz — düşüp düzelen fazlar denetim kaydındadır
  // (`error-analysis` tuttu ve tutmadı satırları), bitiş özetinde ayrı satır olmaz.
  // Bağımsız düşman testinin bulgusu (`adversarial-test-fail`) aynı Faz 8 geçişinde yeşil tamamlanmayla kapanır: kod
  // DÜZELTİLMEDİ, bulgu Faz 9 risk incelemesine devredildi → "düzeltildi" denmez, doğru adıyla ayrı yazılır.
  const cozulen = verdict?.resolvedFailures ?? [];
  const devredilen = cozulen.filter((g) => g.event === "adversarial-test-fail");
  // Prompt 68: MyCL'in gözlemi (ajan "ihlal yok" dedi, takım kırmızıydı) ayrı anlatılır — ajan ihlal bildirmedi.
  const gozlenen = devredilen.filter((g) => String(g.detail ?? "").includes("agent claimed broke=false"));
  if (gozlenen.length > 0) {
    lines.push(
      "• ℹ️ Bağımsız düşman testi ihlal bildirmedi ama MyCL, yazdığı testlerin kırmızı kaldığını gördü; bulgu Faz 9 risk " +
        "incelemesine devredildi, Faz 8 kapısı yeşil geçti (bulgu orada ayrıca düzeltilmedi).",
    );
  }
  if (devredilen.length > gozlenen.length) {
    lines.push(
      "• ℹ️ Bağımsız düşman testi bir kabul ölçütü ihlali bildirdi; bulgu Faz 9 risk incelemesine devredildi, " +
        "Faz 8 kapısı yeşil geçti (bulgu orada ayrıca düzeltilmedi).",
    );
  }

  // Prompt 224: kapsam dışı korumalar için Faz 9'un kararları (sorulan, yanıt, yalnız gösterilen, eksik karar). Bilgi satırı;
  // sonucu değiştirmez.
  const sq = input.scopeQuestions;
  if (sq && sq.total > 0) {
    lines.push(
      `• 📌 Şartnamenin kapsam dışı bıraktığı korumalar: ${sq.total} bulgu — ${sq.asked} sana soruldu (${sq.added} eklendi, ` +
        `${sq.declined} eklenmedi${sq.unanswered > 0 ? `, ${sq.unanswered} yanıtsız kaldı` : ""}), ${sq.shown} yalnız gösterildi` +
        (sq.invalid > 0 ? `, ${sq.invalid} bulguda sorma kararı eksik ya da bozuktu (sorulmadı)` : "") +
        ".",
    );
  }

  // Prompt 247: kullanıcı kodu okumuyor; önceki işlerin testlerinden hangisinin bu istekte değiştiğini MyCL söyler. Bilgi
  // satırı; sonucu değiştirmez (değişiklik eski test ölçüsünden geçti ya da onaylandı).
  const eskiTestler = input.oldTestsChanged ?? [];
  if (eskiTestler.length > 0) {
    lines.push(
      `• 📝 Bu istekten önce var olan testlerden değişenler: ${eskiTestler.map((t) => `${t.file} (${t.by})`).join(", ")} — ` +
        "kaybolan beklenti yok ya da onaylandı.",
    );
  }

  // Prompt 252: kullanıcı kod okumuyor; test adları olduğu gibi. Bilgi satırı (bulgu çürütüldü, sonucu değiştirmez).
  const kaldirilan = input.removedAdversarialTests ?? [];
  if (kaldirilan.length > 0) {
    lines.push(
      `• 🧹 Şu düşman testleri geçersiz sayılıp kaldırıldı (Faz 9 çürütücüsü bulguyu yanlış alarm saydı): ${kaldirilan.join("; ")}.`,
    );
  }

  if (uyarilar.length > 0) {
    lines.push("• ⚠ Dürüst uyarı: " + uyarilar.join(" "));
    const sonucKelime =
      verdict?.verdict === "FAIL" ? "BAŞARISIZ" : "KISMÎ (tam doğrulanmadı)";
    lines.push(
      `• Sonuç: ${sonucKelime} — akış ilerledi ama yukarıdaki nedenlerle işin **gerçekten doğrulandığını söyleyemem**.`,
    );
  } else {
    lines.push("• Sonuç: ✅ Tamamlandı — tüm gate'ler yeşil, güvenlik tarandı.");
  }

  // ÇALIŞMA KANITI (2026-09-18). Dikkat: buradaki metin "çalışmıyor" DEMEZ — kanıt yokluğu,
  // çalışmadığının kanıtı değildir (yanlış alarm yasağı). Söylediği tek şey şu: bu koşuda
  // uygulamanın çalıştığına dair pozitif bir kanıt toplanamadı.
  const ev = input.evidence;
  if (ev) {
    const kanitlar = [
      ev.e2ePassed ? "E2E geçti" : null,
      ev.screenNotBlank ? "ekran boş değil" : null,
      ev.entryGraphOk ? "giriş zinciri sağlam" : null,
      ev.noRuntimeErrors ? "çalışma zamanı hatası yok" : null,
    ].filter((x): x is string => x !== null);
    lines.push(
      kanitlar.length > 0
        ? `• 🚦 Çalışma kanıtı: ${kanitlar.join(" · ")}`
        : "• 🚦 Çalışma kanıtı: uygulamanın çalıştığı bu koşuda kanıtlanmadı.",
    );
  }

  // Token gözlemi — toplam + per-faz döküm (regresyon görünür).
  if (costs.length > 0) {
    const inTok = costs.reduce((s, c) => s + c.input_tokens, 0);
    const outTok = costs.reduce((s, c) => s + c.output_tokens, 0);
    const cacheRead = costs.reduce((s, c) => s + c.cache_read_input_tokens, 0);
    const turns = costs.reduce((s, c) => s + c.turns, 0);
    const k = (n: number) => `${Math.round(n / 1000)}k`;
    lines.push(
      `• 🧮 Token: ${k(inTok)} giriş / ${k(outTok)} çıkış · ${turns} tur · cache okuma ${k(cacheRead)}`,
    );
    const perPhase = costs
      .filter((c) => c.input_tokens + c.output_tokens > 0)
      .map((c) => `Faz ${c.phase}=${k(c.input_tokens + c.output_tokens)}`)
      .join(", ");
    if (perPhase) lines.push(`   ${perPhase}`);
  }

  return lines;
}
