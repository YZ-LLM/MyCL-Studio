// Prompt 127 (deneme 102): var olan veteriner projesine "tarihe göre filtre" isteği. Faz 1 niyet özeti kullanıcının
// istemediği bir varsayılan yazdı ("The filter defaults to today's date on load") → liste açılışta artık yalnız bugünü
// gösterdi; ilk yinelemenin uçtan uca testi bu değişen eski davranışa çarptı, ~45 dk düzeltme zinciri başladı. Şablonlar
// "conservative default"u tanımlamıyordu; Faz 4 kapsam kayması kuralı "var olan davranışı değiştiren varsayım"ı anmıyordu.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { templatePath } from "../src/phase-registry.js";

const p1 = readFileSync(templatePath("phase-01-intent.md"), "utf-8");
const p4 = readFileSync(templatePath("phase-04-spec.md"), "utf-8");

describe("Faz 1 şablonu — tutucu varsayılanın tanımı", () => {
  it("var olan projede tutucu varsayılan var olan davranışı korumaktır; yeni seçenek bugünkü davranışla başlar", () => {
    expect(p1).toContain("## What \"conservative default\" means");
    expect(p1).toContain("In an EXISTING project, a conservative default means **keeping every existing behavior exactly as it is**.");
    expect(p1).toContain("a new date\n  filter starts EMPTY and the list shows everything, exactly as before.");
    expect(p1).toContain("A default that changes what users see today is **NOT conservative**.");
  });
  it("yeni projede bugünkü kural aynen (en basit, en az şaşırtan seçim) ve öteki kurallar duruyor", () => {
    expect(p1).toContain("In a NEW project (nothing built yet) a conservative default is the simplest, least surprising choice.");
    expect(p1).toContain("For every non-critical unknown, adopt a conservative default INSTEAD of asking.");
    expect(p1).toContain("An unasked\n  unknown → conservative default + list it in the approval summary, NOT a question.");
  });
});

describe("Faz 4 şablonu — var olan davranışı değiştiren varsayım kapsam kaymasıdır", () => {
  it("istenmeyen değişiklik eklenmez; kaçınılmaz değişiklik eski davranışı anan açık ölçüt olur", () => {
    expect(p4).toContain("**Changing existing behavior the user did not ask to change is scope-creep too.**");
    expect(p4).toContain("new options start in the state that keeps today's behavior.");
    expect(p4).toContain("write that change as an explicit AC that names the old\nbehavior");
    // İnceleme bulgusu: onay kapısı yalnız önceki bir ölçütle eşleşip değişen ölçütü sorar (prompt 121) — şablon bunu abartmaz.
    expect(p4).toContain("so the change is visible in the spec the user approves (and when it\nrewrites an earlier AC, the behavior-consent gate also asks about it).");
  });
});
