// Prompt 136 (koşu 115 → 116): ajanın Bash ile arka plana attığı duman sunucusu (`(PORT=3001 node server/index.ts &)`) ajan
// bitince yaşamaya devam etti; Bash aracı her komutu kendi oturumunda koşturduğu için prompt 51'in claude grubunu kapatması onu
// kaçırıyordu. Artık ajan bitince projede kalan artık dinleyiciler süpürülür.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { policyAllowsBash, PURE_REASONING_DISALLOWED_TOOLS, ZERO_TOOLS_DISALLOWED } from "../src/tool-policy.js";
import {
  beginAgentProcessRun,
  isPathUnder,
  parseEtime,
  parseLsofCwd,
  parseLsofListen,
  parsePsList,
  selectAgentLeftoverListeners,
  sweepAgentLeftoverListeners,
  type AgentSweepDeps,
  type PsEntry,
} from "../src/dev-server-launcher.js";

const ROOT = "/Users/u/proj/vet";
const SELF = 500;
const NOW = 1_000_000;
const WINDOW = NOW - 60_000; // ajan 60 sn önce başladı

// orkestratör 500 → claude 600 (kapandı) ; artık 700 (PPID 1, 30 sn önce başladı, projede, 3001)
// yönetilen uygulama 510 (orkestratörün çocuğu) → vite 511 ; kullanıcının SSH tüneli 800 (cwd ev, 3001)
const procs: PsEntry[] = [
  { pid: SELF, ppid: 1, elapsedSec: 3600, command: "node orchestrator" },
  { pid: 510, ppid: SELF, elapsedSec: 20, command: "sh -c npm run dev" },
  { pid: 511, ppid: 510, elapsedSec: 20, command: "node vite" },
  { pid: 700, ppid: 1, elapsedSec: 30, command: "node server/index.ts" },
  { pid: 800, ppid: 1, elapsedSec: 30, command: "ssh -N -L 3001:localhost:3001 host" },
  { pid: 900, ppid: 1, elapsedSec: 120, command: "node old-server.js" },
];
const cwdByPid = new Map<number, string>([
  [511, ROOT],
  [700, `${ROOT}/server`],
  [800, "/Users/u"],
  [900, ROOT],
  [950, ROOT],
]);
const base = { procs, cwdByPid, projectRoot: ROOT, windowStartMs: WINDOW, nowMs: NOW, selfPid: SELF };
const pick = (listeners: { pid: number; ports: number[] }[], over: Partial<typeof base> = {}) =>
  selectAgentLeftoverListeners({ ...base, ...over, listeners }).map((l) => l.pid);

describe("selectAgentLeftoverListeners — dört koşul birlikte", () => {
  it("dördü tutan artık seçilir (koşu 115: PPID 1, projede, pencereden sonra, 3001)", () => {
    expect(selectAgentLeftoverListeners({ ...base, listeners: [{ pid: 700, ports: [3001] }] })).toEqual([
      { pid: 700, ports: [3001], command: "node server/index.ts" },
    ]);
  });
  it("(a) dinlemiyor → seçilmez", () => {
    expect(pick([])).toEqual([]);
    expect(pick([{ pid: 700, ports: [] }])).toEqual([]);
  });
  it("(b) cwd proje kökü dışında → seçilmez (kullanıcının 3001'deki SSH tüneli; benzer adlı kardeş klasör)", () => {
    expect(pick([{ pid: 800, ports: [3001] }])).toEqual([]);
    expect(pick([{ pid: 700, ports: [3001] }], { cwdByPid: new Map([[700, `${ROOT}-eski/server`]]) })).toEqual([]);
    expect(pick([{ pid: 700, ports: [3001] }], { cwdByPid: new Map() })).toEqual([]); // cwd okunamadı
  });
  it("(c) süpürme penceresinden önce başlamış → seçilmez (1 sn pay)", () => {
    expect(pick([{ pid: 900, ports: [3001] }])).toEqual([]);
    expect(pick([{ pid: 700, ports: [3001] }], { windowStartMs: NOW - 29_500 })).toEqual([700]); // pay içinde
    expect(pick([{ pid: 700, ports: [3001] }], { windowStartMs: NOW - 28_000 })).toEqual([]);
  });
  it("(d) orkestratörün canlı torunu (yönetilen uygulama) ve kendisi seçilmez; PPID 1'e geçmiş artık seçilir", () => {
    expect(pick([{ pid: 511, ports: [5173] }])).toEqual([]);
    expect(pick([{ pid: SELF, ports: [7777] }], { cwdByPid: new Map([[SELF, ROOT]]), procs: procs.map((p) => (p.pid === SELF ? { ...p, elapsedSec: 1 } : p)) })).toEqual([]);
    expect(pick([{ pid: 700, ports: [3001] }, { pid: 511, ports: [5173] }])).toEqual([700]);
  });
  it("süreç listesinde yoksa (bu arada çıktı) seçilmez", () => {
    expect(pick([{ pid: 950, ports: [4000] }])).toEqual([]);
  });
});

describe("ayrıştırıcılar (bu makinede ölçülen biçim)", () => {
  it("lsof -F dinleyici çıktısı", () => {
    const out = ["p1670", "f3", "n127.0.0.1:38917", "p700", "f20", "n*:3001", "f21", "n[::]:3001", "f22", "n*:9229"].join("\n");
    expect(parseLsofListen(out)).toEqual([
      { pid: 1670, ports: [38917] },
      { pid: 700, ports: [3001, 9229] },
    ]);
  });
  it("lsof cwd çıktısı", () => {
    expect(parseLsofCwd(["p1670", "fcwd", "n/private/tmp/x", "p700", "fcwd", "n/a b/c"].join("\n"))).toEqual(
      new Map([
        [1670, "/private/tmp/x"],
        [700, "/a b/c"],
      ]),
    );
  });
  it("ps etime ve satırlar", () => {
    expect(parseEtime("00:01")).toBe(1);
    expect(parseEtime("12:34")).toBe(754);
    expect(parseEtime("01:02:03")).toBe(3723);
    expect(parseEtime("2-01:02:03")).toBe(2 * 86400 + 3723);
    expect(parseEtime("x")).toBeNull();
    expect(parsePsList(" 1670     1 00:01 /opt/Python -I -m http.server 38917\n  x\n")).toEqual([
      { pid: 1670, ppid: 1, elapsedSec: 1, command: "/opt/Python -I -m http.server 38917" },
    ]);
  });
  it("isPathUnder", () => {
    expect(isPathUnder("/a/b", "/a/b")).toBe(true);
    expect(isPathUnder("/a/b/c", "/a/b/")).toBe(true);
    expect(isPathUnder("/a/bc", "/a/b")).toBe(false);
    expect(isPathUnder("/a", "")).toBe(false);
    expect(isPathUnder("/Users/u", "/")).toBe(true);
  });
});

function mkDeps(over: Partial<AgentSweepDeps> = {}) {
  const alive = new Set<number>([700]);
  const reports: { event: string; detail: string; chat: string }[] = [];
  const kills: [number, string][] = [];
  const deps: AgentSweepDeps = {
    exec: async (_cmd, args) => {
      if (args.includes("-sTCP:LISTEN")) return { ok: true, stdout: "p700\nf20\nn*:3001\np800\nf3\nn127.0.0.1:3001\n" };
      if (args.includes("cwd")) return { ok: true, stdout: `p700\nfcwd\nn${ROOT}\np800\nfcwd\nn/Users/u\n` };
      return { ok: true, stdout: procs.map((p) => `${p.pid} ${p.ppid} 00:${String(Math.min(p.elapsedSec, 59)).padStart(2, "0")} ${p.command}`).join("\n") };
    },
    realpath: async (p) => p,
    kill: (pid, sig) => {
      kills.push([pid, sig]);
      if (sig === "SIGKILL") alive.delete(pid);
    },
    alive: (pid) => alive.has(pid),
    sleep: async () => {},
    now: () => NOW,
    selfPid: SELF,
    stillIdle: () => true,
    report: async (_root, event, detail, chat) => {
      reports.push({ event, detail, chat });
    },
    ...over,
  };
  return { deps, reports, kills, alive };
}

describe("sweepAgentLeftoverListeners", () => {
  it("yalnız artığı kapatır: TERM, bekleme, hâlâ yaşıyorsa KILL; her biri için iz kaydı ve sohbet", async () => {
    const { deps, reports, kills } = mkDeps();
    const r = await sweepAgentLeftoverListeners(ROOT, WINDOW, deps);
    expect(r?.map((x) => x.pid)).toEqual([700]);
    expect(kills).toEqual([
      [700, "SIGTERM"],
      [700, "SIGKILL"],
    ]);
    expect(reports).toHaveLength(1);
    expect(reports[0].event).toBe("agent-leftover-killed");
    expect(reports[0].detail).toBe("pid=700 port=3001 cmd=node server/index.ts");
    expect(reports[0].chat).toContain("port 3001");
  });
  it("TERM'le kapanan sürece KILL gönderilmez", async () => {
    const { deps, kills, alive } = mkDeps();
    deps.kill = (pid, sig) => {
      kills.push([pid, sig]);
      alive.delete(pid);
    };
    await sweepAgentLeftoverListeners(ROOT, WINDOW, deps);
    expect(kills).toEqual([[700, "SIGTERM"]]);
  });
  it("(d) lsof yok ya da hata verirse görünür uyarı + iz kaydı; sohbet uyarısı proje başına bir kez", async () => {
    const { deps, reports, kills } = mkDeps({ exec: async () => ({ ok: false, error: "lsof: ENOENT" }) });
    const root = "/Users/u/proj/lsofsuz";
    expect(await sweepAgentLeftoverListeners(root, WINDOW, deps)).toBeNull();
    expect(await sweepAgentLeftoverListeners(root, WINDOW, deps)).toBeNull();
    expect(reports.map((r) => r.event)).toEqual(["agent-leftover-scan-failed", "agent-leftover-scan-failed"]);
    expect(reports[0].chat).toContain("taranamadı");
    expect(reports[1].chat).toBe("");
    expect(kills).toEqual([]);
  });
  it("ps hata verirse de görünür uyarı", async () => {
    const base0 = mkDeps();
    const { deps, reports } = mkDeps({
      exec: async (cmd, args) => (cmd === "ps" ? { ok: false, error: "ps: boom" } : base0.deps.exec(cmd, args)),
    });
    expect(await sweepAgentLeftoverListeners("/Users/u/proj/pssiz", WINDOW, deps)).toBeNull();
    expect(reports[0].event).toBe("agent-leftover-scan-failed");
  });
  it("kapatmadan önce yeni ajan başladıysa süpürme bırakılır", async () => {
    const { deps, kills } = mkDeps({ stillIdle: () => false });
    expect(await sweepAgentLeftoverListeners(ROOT, WINDOW, deps)).toEqual([]);
    expect(kills).toEqual([]);
  });
  it("kök ev dizini ya da üstüyse süpürme yok (tarafsız klasör emniyeti)", async () => {
    for (const root of [homedir(), "/"]) {
      const { deps, kills } = mkDeps();
      expect(await sweepAgentLeftoverListeners(root, WINDOW, deps)).toEqual([]);
      expect(kills).toEqual([]);
    }
  });
});

describe("(c) eşzamanlı ajanlar — süpürme son ajan bitince, en erken pencereyle", () => {
  it("bir ajan biterken öteki koşuyorsa ertelenir; son biten en erken başlangıçla süpürür", async () => {
    let t = 1000;
    const sweep = vi.fn(async () => []);
    const root = "/p/eszamanli";
    const endA = beginAgentProcessRun(root, { now: () => t, sweep });
    t = 5000;
    const endB = beginAgentProcessRun(root, { now: () => t, sweep });
    endA();
    endA(); // ikinci çağrı no-op
    await Promise.resolve();
    expect(sweep).not.toHaveBeenCalled();
    endB();
    await vi.waitFor(() => expect(sweep).toHaveBeenCalledTimes(1));
    expect(sweep.mock.calls[0][0]).toBe(root);
    expect(sweep.mock.calls[0][1]).toBe(1000);
  });
  it("süpürme sonrası yeni ajan yeni pencere açar; başka projenin ajanı ertelemez", async () => {
    let t = 10;
    const sweep = vi.fn(async () => []);
    const end1 = beginAgentProcessRun("/p/x", { now: () => t, sweep });
    const other = beginAgentProcessRun("/p/y", { now: () => t, sweep });
    end1();
    await vi.waitFor(() => expect(sweep).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0)); // süpürmenin kapanışı (pencere silinir)
    t = 99;
    const end2 = beginAgentProcessRun("/p/x", { now: () => t, sweep });
    end2();
    await vi.waitFor(() => expect(sweep).toHaveBeenCalledTimes(2));
    expect(sweep.mock.calls[1][1]).toBe(99);
    other();
  });
  it("süpürme sürerken yeni ajan başlarsa pencere korunur (stillIdle false) ve sonraki süpürme en erken pencereyi kullanır", async () => {
    let t = 1;
    let release: () => void = () => {};
    const idleSeen: boolean[] = [];
    const sweep = vi.fn((_r: string, _w: number, idle: () => boolean) => new Promise<unknown>((res) => (release = () => { idleSeen.push(idle()); res([]); })));
    const end1 = beginAgentProcessRun("/p/z", { now: () => t, sweep });
    end1();
    await vi.waitFor(() => expect(sweep).toHaveBeenCalledTimes(1));
    t = 50;
    const end2 = beginAgentProcessRun("/p/z", { now: () => t, sweep });
    release();
    await vi.waitFor(() => expect(idleSeen).toEqual([false]));
    end2();
    await vi.waitFor(() => expect(sweep).toHaveBeenCalledTimes(2));
    expect(sweep.mock.calls[1][1]).toBe(1);
  });
});

describe("(e) çağrı yerleri ortak işlevi çağırır; prompt 51'in grup kapatması aynen", () => {
  const cliRun = readFileSync(new URL("../src/cli-run.ts", import.meta.url), "utf-8");
  const backend = readFileSync(new URL("../src/codegen/cli-backend.ts", import.meta.url), "utf-8");
  it("cli-run: yalnız Bash'li çağrıda kayıt; bitişte grup kapatmasından SONRA süpürme", () => {
    expect(cliRun).toContain("const endAgentRun = policyAllowsBash(opts.disallowedTools) ? beginAgentProcessRun(opts.cwd) : () => {};");
    const kill = cliRun.indexOf("if (child.pid) killProcessTree(child.pid);");
    expect(kill).toBeGreaterThan(0);
    expect(cliRun.indexOf("endAgentRun();", kill)).toBeGreaterThan(kill);
    expect(cliRun).toContain("detached: true,");
    expect(cliRun).not.toContain("ajanın arka planda bıraktığı süreçler (sunucu, izleyici) claude'un grubunda");
  });
  it("cli-backend: spawn'dan sonra kayıt; finish'te grup kapatmasından SONRA süpürme", () => {
    expect(backend).toContain("const endAgentRun = beginAgentProcessRun(opts.state.project_root);");
    const kill = backend.indexOf("killProcessTree(child.pid);");
    expect(backend.indexOf("endAgentRun();", kill)).toBeGreaterThan(kill);
  });
  it("inceleme bulgusu: üçüncü Bash'li başlatıcı (cli-session) da ortak işlevi çağırır; kayıt ve bitiş", () => {
    const session = readFileSync(new URL("../src/cli-session.ts", import.meta.url), "utf-8");
    expect(session).toContain("const endAgentRun = policyAllowsBash(opts.disallowedTools) ? beginAgentProcessRun(opts.cwd) : () => {};");
    const kill = session.indexOf('try { child.kill("SIGTERM"); } catch { /* zaten bitti */ }');
    expect(session.indexOf("endAgentRun();", kill)).toBeGreaterThan(kill);
  });
  it("ajan ortamına yeni işaret eklenmedi (ortam aynen)", () => {
    expect(backend).not.toContain("MYCL_AGENT_RUN");
    expect(cliRun).not.toContain("MYCL_AGENT_RUN");
  });
});

describe("inceleme bulguları", () => {
  it("policyAllowsBash: araçsız ve salt akıl yürütme politikasında yok; Bash'li politikada var", () => {
    expect(policyAllowsBash(ZERO_TOOLS_DISALLOWED)).toBe(false);
    expect(policyAllowsBash(PURE_REASONING_DISALLOWED_TOOLS)).toBe(false);
    expect(policyAllowsBash(["Write", "Edit"])).toBe(true);
    expect(policyAllowsBash(["Bash(rm *)"])).toBe(true);
  });
  it("iç içe kök (modül paralel çalışma ağacı) koşarken üst kökün süpürmesi ertelenir; o bitince ikisi de süpürülür", async () => {
    const t = 7;
    const sweep = vi.fn(async () => []);
    const endRoot = beginAgentProcessRun("/p/ana", { now: () => t, sweep });
    const endWt = beginAgentProcessRun("/p/ana/.mycl/worktrees/m1", { now: () => t, sweep });
    endRoot();
    await new Promise((r) => setTimeout(r, 0));
    expect(sweep).not.toHaveBeenCalled();
    endWt();
    await vi.waitFor(() => expect(sweep).toHaveBeenCalledTimes(2));
    expect(sweep.mock.calls.map((c) => c[0]).sort()).toEqual(["/p/ana", "/p/ana/.mycl/worktrees/m1"]);
  });
  it("sondaki '/' aynı kök sayılır", async () => {
    const sweep = vi.fn(async () => []);
    const a = beginAgentProcessRun("/p/slash/", { now: () => 1, sweep });
    const b = beginAgentProcessRun("/p/slash", { now: () => 2, sweep });
    a();
    await new Promise((r) => setTimeout(r, 0));
    expect(sweep).not.toHaveBeenCalled();
    b();
    await vi.waitFor(() => expect(sweep).toHaveBeenCalledTimes(1));
    expect(sweep.mock.calls[0][1]).toBe(1);
  });
  it("süpürme sürerken iç içe kökte ajan başlarsa üst kökün penceresi KAYBOLMAZ; o ajan bitince aynı pencereyle yeniden süpürülür", async () => {
    let release: () => void = () => {};
    const idleSeen: boolean[] = [];
    const calls: [string, number][] = [];
    const sweep = vi.fn((root: string, w: number, idle: () => boolean) => {
      calls.push([root, w]);
      if (calls.length === 1) return new Promise<unknown>((res) => (release = () => { idleSeen.push(idle()); res([]); }));
      return Promise.resolve([]);
    });
    const endRoot = beginAgentProcessRun("/p/ust", { now: () => 3, sweep });
    endRoot();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const endWt = beginAgentProcessRun("/p/ust/.mycl/worktrees/w", { now: () => 40, sweep });
    release();
    await vi.waitFor(() => expect(idleSeen).toEqual([false]));
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toHaveLength(1); // iç içe ajan koşarken yeniden denenmez
    endWt();
    await vi.waitFor(() => expect(calls.map((c) => c[0]).sort()).toEqual(["/p/ust", "/p/ust", "/p/ust/.mycl/worktrees/w"]));
    expect(calls.filter((c) => c[0] === "/p/ust").map((c) => c[1])).toEqual([3, 3]);
  });
});
