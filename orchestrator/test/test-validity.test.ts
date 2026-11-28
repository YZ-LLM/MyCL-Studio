import { describe, expect, it } from "vitest";
import { parseMutation, pickCandidate } from "../src/test-validity.js";
describe("test-validity (mutasyon prob saf yardımcıları)", () => {
  it("pickCandidate: test/spec/d.ts DIŞLA, gerçek kaynak seç", () => {
    expect(pickCandidate(["src/foo.test.ts", "src/bar.ts"])).toBe("src/bar.ts");
    expect(pickCandidate(["src/x.spec.js", "tests/y.js", "src/z.d.ts"])).toBeUndefined();
    expect(pickCandidate(["backend/auth.py"])).toBe("backend/auth.py");
  });
  // PROMPT 44 (koşu 47): yoklama eslint.config.js'i bozup yanlış "sahte yeşil riski" uyarısı veriyordu.
  it("pickCandidate: araç ayar dosyaları aday değil; adı config olan kaynak dosyası aday", () => {
    expect(pickCandidate(["eslint.config.js", "server/app.ts"])).toBe("server/app.ts");
    expect(pickCandidate(["eslint.config.js", "vite.config.ts", "playwright.config.ts", "vitest.config.mjs", ".eslintrc.cjs"])).toBeUndefined();
    expect(pickCandidate(["src/config.ts"])).toBe("src/config.ts");
    expect(pickCandidate(["mycl-e2e/x.e2e.ts", "src/a.test.ts", "tests/b.js"])).toBeUndefined();
  });
  it("parseMutation: geçerli JSON → {old,new}; aynıysa/bozuksa null", () => {
    expect(parseMutation('{"old_line":"return true","new_line":"return false"}')).toEqual({ old_line: "return true", new_line: "return false" });
    expect(parseMutation('{"old_line":"x","new_line":"x"}')).toBeNull();
    expect(parseMutation("no json")).toBeNull();
  });
});
