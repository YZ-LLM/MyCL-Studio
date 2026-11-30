import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devServerCandidates, procfileWebCommand } from "./dev-server-command.js";
import { commandsFor, expectedPortsFor } from "./intent-router/handlers/command.js";
import { augmentPortFlag, withDepsBinOnPath } from "./dev-server-launcher.js";

// KATI #1: dev-server komutu profil `dev`'den okunmalı (hardcode switch'ten değil). Bu testler non-Node web
// stack'lerinde doğru web-server komutunun zincirin BAŞINA geldiğini + Node'un DOKUNULMADIĞINI kilitler.
describe("devServerCandidates — profil `dev` öncelikli (dev-server profil bypass fix)", () => {
  it("python-pip: profil dev (uvicorn) zincirin BAŞINDA, commandsFor fallback korunur", async () => {
    const cmds = await devServerCandidates("python-pip", {});
    expect(cmds[0]).toContain("uvicorn"); // profil dev — hardcode 'python main.py' DEĞİL
    expect(cmds).toContain(".venv/bin/python main.py"); // commandsFor(run) fallback hâlâ zincirde (prompt 86: proje .venv'i)
  });

  it("ruby: profil dev (rackup) başta — web-server başlatır (eski 'ruby main.rb' değil)", async () => {
    const cmds = await devServerCandidates("ruby", {});
    expect(cmds[0]).toContain("rackup");
    expect(cmds[0]).not.toContain("ruby main.rb");
  });

  it("elixir: profil dev (phx.server) başta", async () => {
    const cmds = await devServerCandidates("elixir", {});
    expect(cmds[0]).toContain("phx.server");
  });

  it("Node (node-npm): commandsFor AYNEN — profil prepend YOK (script-tespiti zengin, dokunulmaz)", async () => {
    const scripts = { dev: "vite", build: "vite build" };
    const cmds = await devServerCandidates("node-npm", scripts);
    expect(cmds).toEqual(await commandsFor("node-npm", "run", scripts)); // birebir aynı
  });

  it("expectedPortFor uyumu: uvicorn komutunun portu 8000 → probe doğru portu yoklar", async () => {
    const cmds = await devServerCandidates("python-uv", {});
    expect(cmds[0]).toMatch(/uvicorn/); // python-uv profil dev de uvicorn
  });
});

// Prompt 93 (koşu 73): ajan sunucuyu standart kütüphaneyle yazdı (`python -m server.main`); profilin `uvicorn main:app`
// tahmini çalışmazdı. Node dışı projede başlatma sözleşmesi kökteki Procfile'ın `web:` satırı.
describe("Procfile `web:` — Node dışı projede ilk başlatma adayı", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mycl-procfile-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  it("procfileWebCommand: yorum ve öteki süreçler yok sayılır", () => {
    expect(procfileWebCommand("# api\nworker: python -m jobs\nweb: python -m server.main\n")).toBe("python -m server.main");
    expect(procfileWebCommand("worker: x\n")).toBeNull();
    expect(procfileWebCommand("")).toBeNull();
  });
  it("python-pip: web: satırı İLK aday, .venv/bin PATH önekiyle; ardından bugünkü profil zinciri", async () => {
    await writeFile(join(root, "Procfile"), "# start\nworker: python -m jobs\nweb: python -m server.main\n");
    const cmds = await devServerCandidates("python-pip", {}, root);
    expect(cmds[0]).toBe(`export PATH='${root}/.venv/bin':"$PATH"; python -m server.main`);
    expect(cmds.slice(1)).toEqual(await devServerCandidates("python-pip", {}));
  });
  it("Procfile yokken bugünkü zincir", async () => {
    expect(await devServerCandidates("python-pip", {}, root)).toEqual(await devServerCandidates("python-pip", {}));
  });
  it("Node'da Procfile yok sayılır", async () => {
    await writeFile(join(root, "Procfile"), "web: node server.js\n");
    const scripts = { dev: "vite" };
    expect(await devServerCandidates("node-npm", scripts, root)).toEqual(await commandsFor("node-npm", "run", scripts));
  });
  it("profilde deps_dir yoksa önek yok (python-uv)", async () => {
    await writeFile(join(root, "Procfile"), "web: uv run python -m app\n");
    expect((await devServerCandidates("python-uv", {}, root))[0]).toBe("uv run python -m app");
  });
  it("PATH öneki port tahminini bozmaz; açık --port kazanır; port zorlama önekli komutu korur", () => {
    const prefixed = withDepsBinOnPath("python -m server.main", "/Users/x/puma-shop", ".venv");
    expect(expectedPortsFor(prefixed)).toEqual([8080]); // yoldaki 'puma' 9292'ye götürmez
    expect(expectedPortsFor(withDepsBinOnPath("uvicorn app:app --port 7000", "/p", ".venv"))).toEqual([7000]);
    const forced = augmentPortFlag(withDepsBinOnPath("uvicorn app:app", "/p", ".venv"), 9001);
    expect(forced).toBe(`export PATH='/p/.venv/bin':"$PATH"; uvicorn app:app --port 9001`);
  });
});
