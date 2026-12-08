// Prompt 202: başlatma sözleşmesi kaynağında (Faz 4 write_spec) + zaman aşımı nedeninin doğru söylenmesi.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { specToMarkdown, startContractProblem } from "../src/phase-4.js";
import { startContractNeed } from "../src/dev-server-command.js";
import { buildDevServerFailMessage, devServerFailFacts, otherLocalPorts } from "../src/dev-server-launcher.js";

const base = {
  title: "Spec",
  scope: "Scope text.",
  acceptance_criteria: [{ id: "AC1", statement: "works" }],
  out_of_scope: ["x"],
  risks: [{ title: "r", detail: "d" }],
};

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mycl-start-contract-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("startContractProblem (saf)", () => {
  it("zorunlu değilse alan olmasa da sorun yok (var olan proje, bugünkü davranış)", () => {
    expect(startContractProblem(undefined, { required: false })).toBeNull();
  });
  it("zorunluyken alan yok ya da yalnız boş girdiler → neden döner", () => {
    expect(startContractProblem(undefined, { required: true, needsUi: false })).toMatch(/start_commands required/);
    expect(startContractProblem([{ command: " ", starts: "x" }], { required: true, needsUi: false })).toMatch(/start_commands required/);
    // CLI iskeletinden kopyalanan yer tutucu gerçek komut sayılmaz.
    expect(startContractProblem([{ command: "...", starts: "...", opens_ui: false }], { required: true, needsUi: false })).toMatch(/start_commands required/);
  });
  it("arayüzlü projede arayüzü açan komut işaretli değilse neden döner; işaretliyse null", () => {
    const e = [{ command: "npm run dev", starts: "web server" }];
    expect(startContractProblem(e, { required: true, needsUi: true })).toMatch(/opens_ui=true/);
    expect(startContractProblem([{ ...e[0], opens_ui: true }], { required: true, needsUi: true })).toBeNull();
    expect(startContractProblem(e, { required: true, needsUi: false })).toBeNull();
  });
  it("neden CLI yolunun 120 karakterlik kesiminden kısa", () => {
    const a = startContractProblem(undefined, { required: true, needsUi: true }) ?? "";
    const b = startContractProblem([{ command: "a", starts: "b" }], { required: true, needsUi: true }) ?? "";
    expect(`Error: ${a}`.length).toBeLessThanOrEqual(120);
    expect(`Error: ${b}`.length).toBeLessThanOrEqual(120);
  });
});

describe("specToMarkdown — Dev Workflow & Scripts alandan basılır", () => {
  it("start_commands varsa bölüm komutlarla ve PORT sözleşmesiyle yazılır", () => {
    const md = specToMarkdown({
      ...base,
      start_commands: [
        { command: "npm run dev", starts: "backend and frontend", opens_ui: true },
        { command: "npm run dev:backend", starts: "API server" },
      ],
    });
    expect(md).toContain("## Dev Workflow & Scripts");
    expect(md).toContain("- `npm run dev` — backend and frontend (opens the UI)");
    expect(md).toContain("- `npm run dev:backend` — API server");
    expect(md).toContain("`PORT` environment variable");
  });
  it("alan yoksa bölüm yazılmaz (var olan proje)", () => {
    expect(specToMarkdown(base)).not.toContain("Dev Workflow");
  });
});

describe("startContractNeed (tmpdir)", () => {
  it("boş proje (stack bilinmiyor, kod yok) → zorunlu, arayüz gerekli", async () => {
    expect(await startContractNeed(root, "unknown" as never, "web")).toEqual({ required: true, needsUi: true });
  });
  it("package.json'da dev betiği var → zorunlu değil", async () => {
    await writeFile(join(root, "package.json"), JSON.stringify({ scripts: { dev: "node server.js" } }));
    expect(await startContractNeed(root, "node-npm", "web")).toEqual({ required: false });
  });
  it("package.json var ama dev/start yok → zorunlu; api türünde arayüz gerekmez", async () => {
    await writeFile(join(root, "package.json"), JSON.stringify({ scripts: { test: "vitest" } }));
    expect(await startContractNeed(root, "node-npm", "api")).toEqual({ required: true, needsUi: false });
  });
  it("kütüphane ve komut satırı türü → zorunlu değil (başlatılacak bir şey yok)", async () => {
    expect(await startContractNeed(root, "unknown" as never, "library")).toEqual({ required: false });
    expect(await startContractNeed(root, "unknown" as never, "cli")).toEqual({ required: false });
  });
  it("kod var ama stack tanınmıyor → görünür atlama notu", async () => {
    await mkdir(join(root, "src"));
    const need = await startContractNeed(root, "unknown" as never, "web");
    expect(need.required).toBe(false);
    expect(!need.required && need.skipNote).toMatch(/stack tanınmadı/);
  });
});

describe("zaman aşımı nedeni (port_timeout)", () => {
  it("otherLocalPorts: beklenen dışındaki yerel portları bulur, beklenen portu saymaz", () => {
    const out = "Server listening on http://localhost:3210\nvite ready at http://localhost:5173";
    expect(otherLocalPorts(out, 5173)).toEqual([3210]);
    expect(otherLocalPorts("listening on port 3210", 5173)).toEqual([3210]);
    expect(otherLocalPorts(undefined, 5173)).toEqual([]);
  });

  it("devServerFailFacts: öldü demez; PORT verildiğini, başka portu ve sözleşmeyi söyler", () => {
    const facts = devServerFailFacts({
      cmd: "npm run dev",
      port: 5173,
      reason: "port_timeout",
      portEnv: true,
      output: "listening on http://localhost:3210",
    });
    expect(facts).toContain("the process was running but did not answer on the expected port 5173");
    expect(facts).toContain("PORT=5173 was passed");
    expect(facts).toContain("3210");
    expect(facts).toContain("listen on the PORT environment variable");
    expect(facts).not.toMatch(/died|exited/);
  });

  it("buildDevServerFailMessage: package.json'lı tek sunucuda ÖLDÜ yazmaz, PORT sözleşmesini ve 3210'u yazar", async () => {
    await writeFile(join(root, "package.json"), JSON.stringify({ scripts: { dev: "node server.js" } }));
    const msg = await buildDevServerFailMessage(root, 0, 5173, 20_000, false, {
      output: "Server listening on http://localhost:3210",
      commands: ["npm run dev"],
      lastReason: "port_timeout",
      portEnv: true,
    });
    expect(msg).not.toContain("ÖLDÜ");
    expect(msg).not.toContain("pid=");
    expect(msg).toContain("süreç çalışıyordu ama beklenen portta (5173)");
    expect(msg).toContain("PORT ortam değişkeni: verildi (PORT=5173)");
    expect(msg).toContain("Çıktıda görülen başka yerel port: 3210");
    expect(msg).toContain("istenen port yalnız `PORT` yokken varsayılan olur");
    expect(msg).not.toContain("dev:frontend");
  });

  it("buildDevServerFailMessage: süreç gerçekten öldüyse eski ÖLDÜ satırı korunur", async () => {
    const msg = await buildDevServerFailMessage(root, -1, 5173, 20_000, false, {
      commands: ["npm run dev"],
      lastReason: "process_died",
      portEnv: true,
    });
    expect(msg).toContain("✗ ÖLDÜ");
  });
});
