// 2026-11-28 (ekransız deneme koşusu 33): bağımlılık kurulumu ERESOLVE ile düştü, yine de uygulama üç kez başlatıldı;
// kullanıcıya "vite: command not found" gösterildi ve "elle npm install" dendi. Kurulum düşünce başlatma denenmez,
// düşüş nedeni kurulum komutu + çıktının son satırlarıdır. Faz 5 düşüşünün düzeltmesi Faz 5'i yeniden koşar.

import { describe, expect, it } from "vitest";
import { installFailureReason, installOutputTail, salientInstallError } from "../src/service-provision.js";
import { fixRouteKind, queuedBehindParkedMessage } from "../src/resume-decision.js";

describe("kurulum düşüşü — neden kurulum çıktısının son satırları", () => {
  it("son satırlar boşluklar atılarak alınır; çakışan paket adları kalır", () => {
    const out = [
      "npm error code ERESOLVE",
      "",
      "npm error ERESOLVE unable to resolve dependency tree",
      "npm error Found: vite@7.0.0",
      "npm error Could not resolve dependency:",
      "npm error peer vite@\"^5.0.0\" from @vitejs/plugin-react@4.2.0",
      "   ",
    ].join("\n");
    const tail = installOutputTail(out, 3);
    expect(tail).toBe(
      'npm error Found: vite@7.0.0\nnpm error Could not resolve dependency:\nnpm error peer vite@"^5.0.0" from @vitejs/plugin-react@4.2.0',
    );
  });
  it("düşüş nedeni komutu ve çıktıyı taşır, uygulamanın başlatılmadığını söyler", () => {
    const r = installFailureReason({ cmd: "npm install", outputTail: "npm error peer vite@^5" });
    expect(r).toContain("`npm install`");
    expect(r).toContain("NOT started");
    expect(r).toContain("npm error peer vite@^5");
  });
});

describe("Faz 5 düşüşünün düzeltme yolu Faz 5'i yeniden koşar", () => {
  it("Faz 5 düşüşünde backend-only → ui-only (rötuş kipi Faz 5'i koşar)", () => {
    expect(fixRouteKind("backend-only", 5)).toBe("ui-only");
  });
  it("öteki etiketler ve öteki fazlar değişmez", () => {
    expect(fixRouteKind("ui-only", 5)).toBe("ui-only");
    expect(fixRouteKind("full-stack", 5)).toBe("full-stack");
    expect(fixRouteKind("backend-only", 8)).toBe("backend-only");
    expect(fixRouteKind("backend-only", undefined)).toBe("backend-only");
  });
});

// 2026-11-28 (koşu 34/35): Faz 6'nın kısa nedeni npm'in son satırıydı (günlük dosyasının yolu).
describe("kurulum düşüşünün kısa nedeni anlamlı satırdır", () => {
  it("son satır günlük yolu olsa da ERESOLVE nedeni seçilir", () => {
    const tail = installOutputTail(
      [
        "npm error code ERESOLVE",
        "npm error ERESOLVE unable to resolve dependency tree",
        'npm error peer eslint@"^8.0.0-0" from eslint-plugin-react-hooks@4.6.2',
        "npm error A complete log of this run can be found in: /tmp/x/_logs/debug-0.log",
      ].join("\n"),
    );
    const s = salientInstallError(tail);
    expect(s).toContain("ERESOLVE");
    expect(s).not.toContain("complete log");
  });
});

describe("parkta bekleyen işin arkasına eklenen istek için ileti", () => {
  it("arayüz onayı bekleniyorsa ne yazılacağını söyler", () => {
    const m = queuedBehindParkedMessage(1, "ui-review");
    expect(m).toContain("onayını bekliyor");
    expect(m).toContain("`tamam`");
    expect(m).toContain("`iptal`");
  });
  it("açık soru bekleniyorsa seçeneği söyler; bekleyen yoksa eski ileti", () => {
    expect(queuedBehindParkedMessage(2, "question")).toContain("seçeneklerden birini");
    expect(queuedBehindParkedMessage(1, null)).toBe(
      "📥 1 iş kuyruğa eklendi (öncelikle) — çalışan iş bitince sırayla, her biri Faz 1'den işlenecek.",
    );
  });
});

// Prompt 113 (koşu 86): esbuild'in kurulum betiği ikiliyi çalıştırdı, Santa onu başlar başlamaz öldürdü; MyCL bunu bildirim
// dosyası hatası sanıp ~20 dk döngüye girdi. Yoklama sahtelenir; gerçek program koşmaz.
import { osBlockedInstallProgram, osBlockedInstallText, osKilledProgram } from "../src/service-provision.js";
import { execErrorResult } from "../src/base/mechanical-runner.js";
import { environmentErrorAdvice, isEnvironmentError, isTimeoutHangOnly, osBlockOf } from "../src/claude-api.js";

describe("kurulumda işletim sisteminin öldürdüğü program (prompt 113)", () => {
  const ESBUILD = "/p/node_modules/esbuild/bin/esbuild";
  const RUN86 = [
    "npm error code 1",
    "npm error path /p/node_modules/esbuild",
    "npm error command failed",
    "npm error command sh -c node install.js",
    "npm error node:child_process:966",
    "npm error     throw err;",
    `npm error Error: Command failed: ${ESBUILD} --version`,
    "npm error     at checkExecSyncError (node:child_process:891:11) {",
    "npm error   status: null,",
    "npm error   signal: 'SIGKILL',",
    "npm error   output: [ null, Buffer(0) [Uint8Array] [], Buffer(0) [Uint8Array] [] ],",
    "npm error   pid: 4321,",
    "npm error   stdout: Buffer(0) [Uint8Array] [],",
    "npm error   stderr: Buffer(0) [Uint8Array] []",
    "npm error }",
  ].join("\n");
  const killedProbe = async (cmd: string) => execErrorResult({ code: null, killed: false, signal: "SIGKILL", stderr: "" }, 1, cmd);
  const okProbe = async () => ({ code: 0, stdout: "0.21.5", stderr: "" });

  it("koşu 86 çıktısı → program esbuild ikilisi; kabuğun Killed satırı da tanınır", () => {
    expect(osKilledProgram(RUN86)).toEqual({ program: ESBUILD, signal: "SIGKILL", emptyOutput: true });
    expect(osKilledProgram("/bin/sh: line 1:  77 Killed: 9  ./node_modules/.bin/esbuild --version\n")).toEqual({
      program: "./node_modules/.bin/esbuild",
      signal: "SIGKILL",
      emptyOutput: false,
    });
  });

  it("yoklama da ölürse sınıf, ileti ve sert ortam işareti; failPhase durur ama yeniden kuyruğa almaz", async () => {
    const calls: string[] = [];
    const b = await osBlockedInstallProgram(RUN86, "/p", async (cmd) => {
      calls.push(cmd);
      return killedProbe(cmd);
    });
    expect(calls).toEqual([`${ESBUILD} --version`]);
    expect(b).toEqual({ program: ESBUILD, signal: "SIGKILL", evidence: "probe" });
    const t = osBlockedInstallText(b!);
    expect(t.message).toBe(
      `📦 Bağımlılık kurulumu, işletim sistemi bir programı başlar başlamaz durdurduğu için başarısız: \`${ESBUILD}\` (SIGKILL, çıktı yok). ` +
        "Proje hatası değil; bir güvenlik yazılımı (ör. Santa) bu programı engelliyor olabilir. Programa izin vermen gerekiyor.",
    );
    expect(t.failReason).toBe(`[ENV] blocked by OS: ${ESBUILD} killed by SIGKILL at start`);
    expect(isEnvironmentError(t.failReason)).toBe(true);
    expect(isTimeoutHangOnly(t.failReason)).toBe(false);
    expect(environmentErrorAdvice(`${t.failReason}\nsh: vite: command not found`)).toContain(`\`${ESBUILD}\` programını başlar başlamaz durdurdu`);
    expect(osBlockOf(t.failReason)).toEqual({ program: ESBUILD, signal: "SIGKILL" }); // failPhase: park, yeniden kuyruk yok
    expect(osBlockOf("Error: listen EADDRINUSE: address already in use :::3000")).toBeNull(); // port: bugünkü gibi kuyruğa
  });

  it("npm kurulumu geri alıp ikiliyi sildiyse (yoklama 127): çıktısız döküm engel sayılır; çıktılı döküm sayılmaz", async () => {
    const notFound = async () => ({ code: 127, stdout: "", stderr: `sh: ${ESBUILD}: No such file or directory` });
    expect(await osBlockedInstallProgram(RUN86, "/p", notFound)).toEqual({ program: ESBUILD, signal: "SIGKILL", evidence: "dump" });
    const withOutput = RUN86.replace("stderr: Buffer(0) [Uint8Array] []", "stderr: <Buffer 65 72 72>");
    expect(await osBlockedInstallProgram(withOutput, "/p", notFound)).toBeNull();
    // Kabuğun Killed satırı tek başına yeterli değil: yoklama 127 ise bugünkü yol.
    expect(await osBlockedInstallProgram("/bin/sh: line 1: 77 Killed: 9 ./x --version\n", "/p", notFound)).toBeNull();
  });

  it("değişmeyenler: ERESOLVE → null; yoklama 0 dönerse bugünkü yol; çıktılı sıradan düşüş tanınmaz", async () => {
    const eresolve = "npm error code ERESOLVE\nnpm error ERESOLVE unable to resolve dependency tree\nnpm error peer react@\"^17\"";
    expect(osKilledProgram(eresolve)).toBeNull();
    expect(await osBlockedInstallProgram(eresolve, "/p", killedProbe)).toBeNull();
    expect(await osBlockedInstallProgram(RUN86, "/p", okProbe)).toBeNull();
    // node-gyp gibi çıktı veren derleme: status sayısal, sinyal yok.
    expect(osKilledProgram("gyp ERR! build error\nError: Command failed: make\n  status: 2,\n  signal: null,")).toBeNull();
  });
});
