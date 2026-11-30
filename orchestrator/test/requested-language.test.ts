// Prompt 98 (koşu 69, 73, 74, 75): kullanıcının istediği dil yapısal alan — stack → dil ailesi eşlemesi (tek yer),
// Faz 2 sohbet eki, Faz 8 ajanına giden şart satırı. Saf işlevler; dosya sistemine ve modele dokunulmaz.

import { describe, expect, it } from "vitest";
import { ALL_STACK_IDS, parseRequestedLanguage, stackLanguage } from "../src/types.js";
import { requestedLanguageNote } from "../src/phase-2.js";
import { languageRequirementLine } from "../src/phase-8.js";

describe("stackLanguage — stack → dil ailesi", () => {
  it("brief'teki eşleme", () => {
    const expected: Record<string, string> = {
      "node-npm": "javascript-typescript",
      "node-yarn": "javascript-typescript",
      "node-pnpm": "javascript-typescript",
      "node-bun": "javascript-typescript",
      deno: "javascript-typescript",
      "python-pip": "python",
      "python-poetry": "python",
      "python-uv": "python",
      go: "go",
      rust: "rust",
      ruby: "ruby",
      php: "php",
      maven: "java-kotlin",
      gradle: "java-kotlin",
      dotnet: "csharp",
      dart: "dart",
      flutter: "dart",
      elixir: "elixir",
      swift: "swift",
    };
    for (const s of ALL_STACK_IDS) expect(stackLanguage(s)).toBe(expected[s]);
  });
  it("unknown ve tanınmayan stack → null", () => {
    expect(stackLanguage("unknown")).toBeNull();
    expect(stackLanguage("toString")).toBeNull();
    expect(stackLanguage("cobol")).toBeNull();
  });
  it("parseRequestedLanguage: geçersiz/eksik → unspecified", () => {
    expect(parseRequestedLanguage("python")).toBe("python");
    expect(parseRequestedLanguage("Python")).toBe("unspecified");
    expect(parseRequestedLanguage(undefined)).toBe("unspecified");
    expect(parseRequestedLanguage(3)).toBe("unspecified");
  });
});

describe("Faz 2 sohbet eki", () => {
  it("dil varsa ek, unspecified iken boş", () => {
    expect(requestedLanguageNote("python")).toBe(" İstenen dil: python.");
    expect(requestedLanguageNote("unspecified")).toBe("");
  });
});

describe("languageRequirementLine — Faz 8 ajanına şart satırı", () => {
  it("dil varken ve düzeltme kipi değilken satır var", () => {
    const line = languageRequirementLine("python", false);
    expect(line).toContain("LANGUAGE REQUIREMENT: the user explicitly requires python. Write the code of this phase in python;");
    expect(line).toContain("do not switch languages because of files that already exist or were placed for you.");
  });
  it("unspecified, alan yok ya da düzeltme kipi → satır yok", () => {
    expect(languageRequirementLine("unspecified", false)).toBe("");
    expect(languageRequirementLine(undefined, false)).toBe("");
    expect(languageRequirementLine("python", true)).toBe("");
  });
});
