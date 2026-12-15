import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { debugAskReasonMessage, decideDebugFixApplication, UNCERTAIN_DIAGNOSIS_TR } from "../src/phase-0.js";
import { codeText, oneLine } from "./helpers/source-text.js";

// Çift-soru fix (YZLLM 2026-07-03 "aynı şeyi 2 kere sordu"): D2 kararı — SOR mu OTO-UYGULA mı.
// userChoiceHonored = kullanıcı error-analysis'te seçti VE D1 recommended'ı o yöne EXPLICIT kilitledi
// (user_choice_feasible === true; mahkeme EXPLICIT-TRUE dayattı). Bu + restart değil → auto (tekrar sorma).
// Prompt 265: güven "high" iken davranış aynen (aşağıdaki ilk altı test); güven "uncertain" ve kullanıcı seçmediyse sor.
describe("decideDebugFixApplication", () => {
  it("ASIL FİX: kullanıcı-seçimi D1'ce onaylandı (honored) + restart değil → 'auto' (çift-soru bastırılır)", () => {
    expect(
      decideDebugFixApplication({ restartsPipeline: false, otoCevap: false, userChoiceHonored: true, confidence: "high" }),
    ).toBe("auto");
  });

  it("Edge 3b: honored olsa bile pipeline-restart → 'ask' (büyük karar guardrail)", () => {
    expect(
      decideDebugFixApplication({ restartsPipeline: true, otoCevap: false, userChoiceHonored: true, confidence: "high" }),
    ).toBe("ask");
  });

  it("EXPLICIT-TRUE değil (undefined/false → honored=false) + oto kapalı → 'ask' (yanlış-yön sessiz uygulanmaz)", () => {
    // D1 feasible=true dönmediyse (unuttu VEYA yönü çürüttü) → honored=false → sor.
    expect(
      decideDebugFixApplication({ restartsPipeline: false, otoCevap: false, userChoiceHonored: false, confidence: "high" }),
    ).toBe("ask");
  });

  it("kullanıcı seçmedi (honored=false) + oto-cevap AÇIK → 'auto' (mevcut oto-cevap davranışı korunur)", () => {
    expect(
      decideDebugFixApplication({ restartsPipeline: false, otoCevap: true, userChoiceHonored: false, confidence: "high" }),
    ).toBe("auto");
  });

  it("oto-cevap AÇIK ama pipeline-restart → 'ask' (guardrail oto-cevaptan güçlü)", () => {
    expect(
      decideDebugFixApplication({ restartsPipeline: true, otoCevap: true, userChoiceHonored: false, confidence: "high" }),
    ).toBe("ask");
  });

  it("honored + oto-cevap AÇIK + restart değil → 'auto'", () => {
    expect(
      decideDebugFixApplication({ restartsPipeline: false, otoCevap: true, userChoiceHonored: true, confidence: "high" }),
    ).toBe("auto");
  });
});

describe("prompt 265: emin olmayan teşhis kendiliğinden uygulanmaz", () => {
  // Bütün tablo: güven × otomatik onay × kullanıcının seçimi × yeniden başlatma.
  const cases: Array<[boolean, boolean, boolean, "high" | "uncertain", "ask" | "auto"]> = [
    // restartsPipeline, otoCevap, userChoiceHonored, confidence → beklenen
    [false, true, false, "high", "auto"],
    [false, true, false, "uncertain", "ask"], // ASIL DEĞİŞİKLİK: otomatik onay açık ama ajan emin değil → sor
    [false, false, false, "high", "ask"],
    [false, false, false, "uncertain", "ask"],
    [false, true, true, "high", "auto"],
    [false, true, true, "uncertain", "auto"], // kullanıcı bu çözümü kendisi seçti → güvenden bağımsız uygulanır
    [false, false, true, "high", "auto"],
    [false, false, true, "uncertain", "auto"],
    [true, true, false, "high", "ask"],
    [true, true, false, "uncertain", "ask"],
    [true, false, false, "high", "ask"],
    [true, false, false, "uncertain", "ask"],
    [true, true, true, "high", "ask"],
    [true, true, true, "uncertain", "ask"],
    [true, false, true, "high", "ask"],
    [true, false, true, "uncertain", "ask"],
  ];
  it.each(cases)("restart=%s oto=%s seçti=%s güven=%s → %s", (restartsPipeline, otoCevap, userChoiceHonored, confidence, want) => {
    expect(decideDebugFixApplication({ restartsPipeline, otoCevap, userChoiceHonored, confidence })).toBe(want);
  });

  // Önce D2 bloğu kesilir, sonra açıklamalar atılır (codeText düzenli ifade değişmezini tanımaz; dosyanın başka yerleri etkilemesin).
  const raw = readFileSync(new URL("../src/phase-0.ts", import.meta.url), "utf-8");
  const start = raw.indexOf("const restartsPipeline = chosen.planKind");
  const end = raw.indexOf("private async runD1Cli(");
  const src = oneLine(codeText(raw.slice(start, end)));
  it("D2 bloğu bulundu", () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
  });

  it("karar güveni alır; emin olmayan sorunun sorusu korunur (otomatik onay cevaplamaz)", () => {
    expect(src).toContain("const debugDecision = decideDebugFixApplication({ restartsPipeline, otoCevap, userChoiceHonored, confidence, });");
    expect(src).toContain('const uncertainAsk = confidence === "uncertain" && !appliedPriorSelection;');
    expect(src).toContain("...(uncertainAsk ? { protected: true } : {}),");
    // MyCL'in kendi otomatik seçimi kullanıcının seçimi sayılmaz (hata çözümleme yolu, inceleme bulgusu)
    expect(src).not.toContain("selected_by_mycl"); // karar D2 bloğunda değil, userPreChose'da
    expect(raw).toContain("const userPreChose = !!this.priorAnalysis?.user_selected && !this.priorAnalysis.selected_by_mycl;");
    // durum kaydına da yazılır: uygulama kapanıp açılınca yeniden sorulan soru da korunur
    expect(src).toContain("...(uncertainAsk ? { user_only: true } : {}),");
    const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
    expect(idx).toContain("user_selected: selEn, failed_phase: cached.phase, ...(_autoAnsweredAskqIds.has(id) ? { selected_by_mycl: true } : {}), });");
    expect(idx).toContain("if (pendingDiag.user_only) emitAskq({ ...restoredAskq, protected: true }); else emit(\"askq\", restoredAskq);");
  });

  it("ileti sade Türkçe: ajanın emin olmadığını ve seçimi kullanıcının yapacağını söyler; eski ileti yok", () => {
    expect(UNCERTAIN_DIAGNOSIS_TR).toContain("Ajan bu teşhisten emin değil");
    expect(UNCERTAIN_DIAGNOSIS_TR).toContain("sen seç");
    expect(src).toContain("const reasonMsg = debugAskReasonMessage(chosen, { restartsPipeline, userDirectionRejected, uncertainAsk });");
    const chosen = { label: "Çözüm A", description: "açıklama" };
    const off = { restartsPipeline: false, userDirectionRejected: false, uncertainAsk: false };
    expect(debugAskReasonMessage(chosen, { ...off, uncertainAsk: true })).toContain(UNCERTAIN_DIAGNOSIS_TR);
    expect(debugAskReasonMessage(chosen, off)).toContain("(Otomatik cevap kapalı — otomatik uygulamıyorum; sen seç.)");
    expect(debugAskReasonMessage(chosen, { ...off, uncertainAsk: true, restartsPipeline: true })).toContain("tüm pipeline'ı yeniden başlatmayı");
    expect(debugAskReasonMessage(chosen, { ...off, uncertainAsk: true, userDirectionRejected: true })).toContain("seçtiğin yönü uygulanamaz");
    expect(raw).not.toContain("en güvenli doğru seçenek tercih edildi");
  });
});
