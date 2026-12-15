// src/i18n.ts — Frontend ince i18n helper.
//
// Kapsam (şu an): UI'nın en görünür modal/başlık etiketleri. Tüm UI string'lerinin
// i18n'e geçişi ayrı bir tur (~30 string).
//
// Yapı: orchestrator/src/i18n.ts ile paralel desen — t(key, locale) dotted-path
// lookup. Backend `assets/i18n/{tr,en}.json` async yükler; frontend için inline
// sabit dict (Vite resource async load gereksiz kompleksite).

export type Locale = "tr" | "en";

const BUNDLES: Record<Locale, Record<string, string>> = {
  tr: {
    "settings.title": "Ayarlar",
    "settings.tab.models": "Modeller",
    "settings.tab.api_keys": "API Keys",
    "settings.tab.features": "Özellikler",
    "settings.tab.about": "Hakkında",
    "settings.close": "Kapat",
    // Prompt 260: onay sorusunun revize görünümü (AskqReviseView).
    "askq.revise.heading": "Revize",
    "askq.revise.help": "Değişmesini istediğin yeri seç, \"Alıntıla\"ya bas ve altına fikrini yaz. Başka yerler de ekleyebilirsin; hepsi \"Gönder\" ile birlikte gider.",
    "askq.revise.quote": "Alıntıla",
    "askq.revise.quoted": "Alıntı",
    "askq.revise.note_placeholder": "Bu yer için fikrin…",
    "askq.revise.remove": "Sil",
    "askq.revise.general_note": "Genel fikir (alıntısız)",
    "askq.revise.general_placeholder": "Belgenin geneli için fikrin…",
    "askq.revise.empty_quote_hint": "Her alıntının altına bir fikir yaz ya da alıntıyı sil.",
    "askq.revise.send": "Gönder",
    "askq.revise.cancel": "Vazgeç",
  },
  en: {
    "settings.title": "Settings",
    "settings.tab.models": "Models",
    "settings.tab.api_keys": "API Keys",
    "settings.tab.features": "Features",
    "settings.tab.about": "About",
    "settings.close": "Close",
    // Prompt 260: revise view of the approval question (AskqReviseView).
    "askq.revise.heading": "Revise",
    "askq.revise.help": "Select the part you want changed, press \"Quote\" and write your note under it. You can add more parts; \"Send\" sends them all together.",
    "askq.revise.quote": "Quote",
    "askq.revise.quoted": "Quote",
    "askq.revise.note_placeholder": "Your note for this part…",
    "askq.revise.remove": "Delete",
    "askq.revise.general_note": "General note (no quote)",
    "askq.revise.general_placeholder": "Your note for the whole document…",
    "askq.revise.empty_quote_hint": "Write a note under each quote or delete the quote.",
    "askq.revise.send": "Send",
    "askq.revise.cancel": "Cancel",
  },
};

/**
 * Resolve a key in the given locale. Throws if key missing — fallback YOK
 * (YZLLM kuralı). Bilinmeyen key derleme zamanında bulunmalı.
 */
export function t(key: string, locale: Locale = "tr"): string {
  const bundle = BUNDLES[locale];
  const value = bundle[key];
  if (value === undefined) {
    throw new Error(`[i18n] missing key "${key}" for locale "${locale}"`);
  }
  return value;
}
