// auto-answer — "Oto-cevap" toggle (saha 3/5). Kullanıcı composer'daki "Orkestrator"
// butonunun yanındaki checkbox'ı tikleyince pipeline kendiliğinden akar:
//   • ÖNERİLİ netleştirme askq'ları → ana ajanın suggested_answer'ıyla,
//   • önerisi-OLMAYAN netleştirme + ONAYLAR (Approve/Revise/Cancel) → ilk/güvenli seçenekle
// otomatik yanıtlanır (f4941dc, YZLLM 2026-06-15: "oto-cevap onayları da yanıtlar").
// AYRIK: Faz 6 görsel-incelemesi bu yoldan GEÇMEZ (deferred) → kullanıcı sürer.
//
// Modül-singleton (setSandboxPolicy deseni); frontend checkbox `set_auto_answer` komutuyla set
// eder. qa-askq backend'leri (CLI + SDK) emitAndAwait/askq noktasında bunu okur.
// YZLLM 2026-06-20: DEFAULT AÇIK isteniyor → FRONTEND default'u açık (App.tsx localStorage !== "0") +
// mount'ta set_auto_answer{true} ile burayı sync eder. Backend default'u FALSE kalır (headless/test
// izolasyonu: frontend sync'i olmayan birim-testler manuel-onay akışını bozmadan koşar).
//
// KATEGORİ-FARKINDA (YZLLM 2026-07-08, "entegre modda güvenli oto-cevap"): entegre (foreign) projede oto-cevap
// eskiden TAMAMEN bastırılıyordu (_integrateSuppressed). Artık kategori-bazlı: yalnız GÜVENLİ-AKIŞ kararları
// (onay/toplayıcı/faz-kapsam/kavrama) foreign'de oto-cevaplanır; KOD-DEĞİŞTİREN ve KULLANICI-TERCİHİ kararlar
// foreign'de kullanıcıya kalır (bugünkü güvenlik korunur — regresyon yok). Non-foreign davranış BYTE-AYNI.
//
// "Hiçbir şey sorma" (tam otonom) modu prompt 242'de kaldırıldı (2026-12-13); bu dosyanın kararı modun kapalı olduğu
// hâlin aynısıdır.

let _enabled = false;
// YZLLM (cave5): ENTEGRE (foreign-origin) projede oto-cevap bastırma bayrağı. handleOpenProject origin'e göre set eder.
// Artık tam-blok DEĞİL: decideAutoAnswer'da kategoriyle birlikte değerlendirilir (yalnız güvenli-akış foreign'de geçer).
let _integrateSuppressed = false;

/**
 * Oto-cevap karar kategorisi:
 *   safe-flow       = sadece akışı ilerletir/toplar (onay, ack, faz-kapsam, kavrama) — foreign'de OTO-CEVAPLANABİLİR.
 *   dangerous-write = yabancı kodu/davranışı değiştiren aksiyon tetikler (gate-autofix, risk, debug, codegen) — foreign'de KULLANICIDA.
 *   user-preference = kullanıcının kendi tercihi (mock mu gerçek-DB mi gibi) — foreign'de KULLANICIDA.
 */
export type AutoAnswerCategory = "safe-flow" | "dangerous-write" | "user-preference";

/**
 * SAF karar: bu askq oto-cevaplanmalı mı? PARİTE DEĞİŞMEZİ: `if (!suppressed) return true` category'den ÖNCE → non-foreign
 * davranışı eski `_enabled` ile BYTE-AYNI (category ne olursa olsun). Foreign'de yalnız safe-flow geçer; safe-flow
 * clarify'da ek koşul "ajan öneri koydu" (hasSuggestion) — "sadece emin olduğu konularda" (YZLLM). Test edilebilir.
 */
export function decideAutoAnswer(
  category: AutoAnswerCategory,
  s: { enabled: boolean; suppressed: boolean; isApproval?: boolean; hasSuggestion?: boolean },
): boolean {
  if (!s.enabled) return false;
  if (!s.suppressed) return true; // NON-FOREIGN: kategori'ye bakmadan eski davranış (parite)
  if (category !== "safe-flow") return false; // FOREIGN: dangerous + user-preference → kullanıcıda
  if (s.isApproval) return true; // foreign güvenli onay/ack → oto
  return s.hasSuggestion === true; // foreign güvenli clarify → yalnız ajan öneri koyduysa
}

/**
 * SAF: qa-askq (Faz 1/2/9) askq'sını kategoriye çevir. Faz 1/2 NETLEŞTİRME (onay değil) = kullanıcı-tercihi
 * (mock mu gerçek-DB mi → mevcut isUserPreferenceClarify niyeti); Faz 9 risk = kod-değiştiren (dispatchRiskFixes);
 * diğer (onaylar + diğer faz clarify) = güvenli-akış. Test edilebilir.
 */
export function classifyQaAskq(tag: string, isApproval: boolean): AutoAnswerCategory {
  if (!isApproval && (tag === "phase-1" || tag === "phase-2")) return "user-preference";
  if (tag === "phase-9") return "dangerous-write";
  return "safe-flow";
}

export function setAutoAnswerSuggested(on: boolean): void {
  _enabled = on;
}

/** Entegre-projede oto-cevap bastırma bayrağını set et (origin==="foreign"). */
export function setIntegrateModeSuppression(on: boolean): void {
  _integrateSuppressed = on;
}

// (isIntegrateSuppressed KALDIRILDI — mahkeme denetimi 2026-07-11: 0 çağıran, ölü export.)

/**
 * Kullanıcının GLOBAL oto-cevap tercihi (entegre-bastırmadan BAĞIMSIZ). Foreign'de autoAnswerSuggested() bastırma
 * yüzünden false döner; bu ise ham toggle'ı verir. YZLLM 2026-07-09: entegre modda GÜVENLİK düzeltmelerini "ajan eminse
 * otomatik uygula" opt-in'i için — güvenlik-fix kararı (Faz 13) foreign'de bu bayrakla açılır (kategori-bastırmayı aşar).
 */
export function isAutoAnswerEnabled(): boolean {
  return _enabled;
}

/**
 * Oto-cevap AÇIK + bu kategori foreign'de izinli mi? Çağıran kategorisini verir; DEFAULT "dangerous-write" = FAIL-SAFE
 * (etiketlenmemiş çağrı foreign'de OFF, non-foreign'de parite). opts: isApproval (onay/ack), hasSuggestion (öneri var mı).
 */
export function autoAnswerSuggested(
  category: AutoAnswerCategory = "dangerous-write",
  opts?: { isApproval?: boolean; hasSuggestion?: boolean },
): boolean {
  return decideAutoAnswer(category, {
    enabled: _enabled,
    suppressed: _integrateSuppressed,
    isApproval: opts?.isApproval,
    hasSuggestion: opts?.hasSuggestion,
  });
}

/**
 * Oto-cevap AÇIKSA (ve bu kategori foreign'de izinliyse) bu askq için seçilecek TR cevabı döndürür (öneri varsa onu,
 * yoksa ilk seçeneği); değilse null → caller kullanıcı cevabını bekler. Mesaj YAZMAZ (saf). category DEFAULT dangerous.
 */
export function autoAnswerPick(
  options_tr: string[],
  suggested_tr?: string,
  category: AutoAnswerCategory = "dangerous-write",
  opts?: { isApproval?: boolean },
): string | null {
  const allowed = decideAutoAnswer(category, {
    enabled: _enabled,
    suppressed: _integrateSuppressed,
    isApproval: opts?.isApproval,
    hasSuggestion: suggested_tr !== undefined,
  });
  if (!allowed) return null;
  if (suggested_tr === undefined && options_tr.length === 0) return null;
  return suggested_tr ?? options_tr[0]!;
}

// ── Korumalı sorular: composer metniyle yalnız kullanıcının kendi seçimi geçer ──

/**
 * SAF: bu askq id-öneki YIKICI / kullanıcı-tetikli mi → orkestratörün yorumuyla cevaplanMAZ (bilinçli korunur).
 * agent_decision_* = cancel_pipeline (iş/pipeline iptali, geri-alınamaz iş kaybı). dast_confirm_* = 🛡️ Güvenlik Taraması
 * (kullanıcı butonu, makine yükü + yan etki). full_test_confirm_* = 🧪 Full Test, maintenance_confirm_* = 🔧 Bakım Turu
 * (kullanıcı butonları, makine yükü + bakımda bağımlılık yazımı). plan_approve_* = 🗺️ plan onayı (kullanıcının açık
 * şartı: plan HERKESİN onayından değil, ONUN onayından geçer). Otonom ajan bunları seçmemeli.
 */
export function isProtectedAskqId(id: string): boolean {
  return (
    id.startsWith("agent_decision_") ||
    id.startsWith("dast_confirm_") ||
    id.startsWith("full_test_confirm_") ||
    id.startsWith("maintenance_confirm_") ||
    id.startsWith("plan_approve_")
  );
}

/**
 * SAF: bu askq orkestratörün yorumuyla cevaplanabilir mi? KULLANICI-ONLY ise HAYIR — (a) id-öneki korumalı (agent_decision_
 * cancel / dast_confirm_ DAST) VEYA (b) protected bayraklı (forceUserPrompt düşük-güven onay — düz-uuid id, önek taşımaz).
 * Bu koruma TEK KAYNAK: composer yönlendirmesi (routeComposerAskqAnswer) ve renderActiveAskqSection aynı kararı verir.
 */
export function isAutonomouslyAnswerableAskq(askq: { id: string; protected?: boolean }): boolean {
  return !isProtectedAskqId(askq.id) && !askq.protected;
}

/**
 * SAF (2026-11-27, koşu 29): korumalı soruya kullanıcının KENDİ yazdığı cevap — mesaj, seçeneklerden biriyle (baş ve son
 * boşluk, büyük küçük harf hariç) AYNI ise o seçenek; değilse null. Korumalı soru composer metninden yalnız böyle
 * cevaplanır: orkestratörün "tamam"ı "Evet, geç" sayması gibi bir yorum korumayı aşamaz.
 */
export function protectedAskqUserChoice(
  askq: { options: Array<string | { label: string; value: string }> },
  userText: string,
): string | null {
  // İki küçültme: Türkçe (İ→i) ve dil bağımsız (İngilizce "I" Türkçe kuralda "ı" olur, "Install" eşleşmezdi).
  const same = (a: string, b: string) =>
    a.trim().toLocaleLowerCase("tr") === b.trim().toLocaleLowerCase("tr") || a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!userText.trim()) return null;
  for (const o of askq.options) {
    // Tıklamada kart seçeneğin DEĞERİNİ gönderir → yazılan cevap da değeri iletir (etiketle eşleşir).
    if (typeof o === "string") {
      if (same(o, userText)) return o;
    } else if (same(o.label, userText) || same(o.value, userText)) {
      return o.value;
    }
  }
  return null;
}

/**
 * SAF: orkestratörün `answer_askq` kararı için yönlendirme. Korumasız soru → orkestratörün cevabı aynen (eski davranış).
 * Korumalı soru → kullanıcının mesajı bir seçenekle aynıysa o seçenek; değilse "yeniden değerlendir" (cevap iletilmez).
 */
export function routeComposerAskqAnswer(
  askq: { id: string; protected?: boolean; options: Array<string | { label: string; value: string }> },
  userText: string,
  proposedAnswer: string,
): { kind: "forward"; answer: string } | { kind: "reevaluate" } {
  if (isAutonomouslyAnswerableAskq(askq)) return { kind: "forward", answer: proposedAnswer };
  const choice = protectedAskqUserChoice(askq, userText);
  return choice === null ? { kind: "reevaluate" } : { kind: "forward", answer: choice };
}
