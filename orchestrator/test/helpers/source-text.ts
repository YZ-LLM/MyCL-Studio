// Prompt 168: kaynak metni üzerinde sayım ya da içerme yapan test iddiaları için TEK yardımcı. Aynı sınıf kırmızı üç kez oldu:
// 155 (açıklama satırındaki dize sayıldı), 159 (satır kaydırması), 168 (açıklamadaki çağrı adı sayıldı). İddialar açıklamalardan
// ve satır kaydırmasından etkilenmesin diye: `codeText` açıklamaları atar, `oneLine` boşlukları tekleştirir.

/** Boşlukları (satır sonu, girinti dahil) tek boşluğa indirir. */
export function oneLine(t: string): string {
  return t.replace(/\s+/g, " ");
}

/**
 * Kaynaktan açıklamaları (`// …` ve `/* … *\/`) atar ve boşlukları tekleştirir. Dize içindeki `//` (ör. URL) korunur: tek,
 * çift ve ters tırnaklı dizeler kaçış karakterleriyle izlenir. Düzenli ifade değişmezleri ayrıca tanınmaz (içinde `//` geçen
 * düzenli ifade nadirdir).
 */
export function codeText(src: string): string {
  let out = "";
  let i = 0;
  let q: string | null = null;
  while (i < src.length) {
    const ch = src[i]!;
    if (q) {
      out += ch;
      if (ch === "\\" && i + 1 < src.length) {
        out += src[i + 1];
        i += 2;
        continue;
      }
      if (ch === q) q = null;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      q = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 2;
      out += " ";
      continue;
    }
    out += ch;
    i++;
  }
  return oneLine(out);
}
