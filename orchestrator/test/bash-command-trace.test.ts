// Prompt 190 (deneme 163): Faz 9 bulucularının, çürütücülerin ve bağımsız düşman testi yazarının ne koşturduğu hiçbir kayıtta
// yoktu. Çağrı bitince Bash komutları iz kaydına yazılır; süzme ve kısaltma saf yardımcılarda. Yalnız saf yardımcılar sınanır.

import { describe, expect, it } from "vitest";

import { BASH_TRACE_MAX_CHARS, BASH_TRACE_MAX_COMMANDS, bashCommandsOf, bashCommandTrace } from "../src/cli-run.js";

describe("bashCommandsOf: Bash dışı araçlar süzülür (prompt 190, SAF)", () => {
  it("yalnız Bash komutları, sırayla", () => {
    expect(
      bashCommandsOf([
        { name: "Read", input: { file_path: "/p/a.ts" } },
        { name: "Bash", input: { command: "npm test" } },
        { name: "Grep", input: { pattern: "x" } },
        { name: "Glob", input: { pattern: "**/*.ts" } },
        { name: "Write", input: { file_path: "/p/b.ts", content: "y" } },
        { name: "Bash", input: { command: "git status" } },
      ]),
    ).toEqual(["npm test", "git status"]);
  });

  it("komut metni olmayan Bash girdisi atlanır; boş ya da tanımsız liste boş döner", () => {
    expect(bashCommandsOf([{ name: "Bash", input: {} }, { name: "Bash", input: { command: 42 } }, { name: "Bash" }])).toEqual([]);
    expect(bashCommandsOf([])).toEqual([]);
    expect(bashCommandsOf(undefined)).toEqual([]);
  });
});

describe("bashCommandTrace: kısaltma ve komut sayısı sınırı (prompt 190, SAF)", () => {
  it("sınırlar: en çok 30 komut, her biri en çok 200 karakter", () => {
    expect(BASH_TRACE_MAX_COMMANDS).toBe(30);
    expect(BASH_TRACE_MAX_CHARS).toBe(200);
  });

  it("kısa komutlar aynen; fazlası yok", () => {
    expect(bashCommandTrace(["npm test", "ls -la"])).toEqual({ commands: ["npm test", "ls -la"], more: 0 });
    expect(bashCommandTrace([])).toEqual({ commands: [], more: 0 });
  });

  it("tam 200 karakterlik komut aynen; uzunu 200 karakterde kesilir ve … ile biter", () => {
    const exact = "a".repeat(200);
    const long = "b".repeat(201);
    const [a, b] = bashCommandTrace([exact, long]).commands;
    expect(a).toBe(exact);
    expect(b).toHaveLength(200);
    expect(b).toBe(`${"b".repeat(199)}…`);
  });

  it("30'dan fazlası yalnız sayı olarak; ilk 30 komut sırayla kalır", () => {
    const cmds = Array.from({ length: 33 }, (_, i) => `cmd ${i}`);
    const t = bashCommandTrace(cmds);
    expect(t.commands).toEqual(cmds.slice(0, 30));
    expect(t.more).toBe(3);
    expect(bashCommandTrace(cmds.slice(0, 30)).more).toBe(0);
  });

  it("süzme ve kısaltma birlikte: Bash dışı araç sayılmaz, uzun komut kesilir", () => {
    const uses = [
      ...Array.from({ length: 40 }, () => ({ name: "Read", input: { file_path: "/p/x" } })),
      { name: "Bash", input: { command: `pytest ${"t".repeat(300)}` } },
    ];
    const t = bashCommandTrace(bashCommandsOf(uses));
    expect(t.more).toBe(0);
    expect(t.commands).toHaveLength(1);
    expect(t.commands[0]).toHaveLength(200);
    expect(t.commands[0]!.startsWith("pytest ")).toBe(true);
  });

  it("girdi değiştirilmez", () => {
    const cmds = ["x".repeat(500)];
    bashCommandTrace(cmds);
    expect(cmds[0]).toHaveLength(500);
  });
});
