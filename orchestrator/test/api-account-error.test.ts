import { describe, expect, it } from "vitest";
import { isApiAccountError } from "../src/claude-api.js";

describe("isApiAccountError (YZLLM: kredi/hesap hatası ≠ proje hatası, tırmanma/analiz YAPMA)", () => {
  it("credit balance too low → true", () => {
    expect(isApiAccountError("Anthropic API isteği geçersiz: Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing.")).toBe(true);
  });
  it("auth + permission + quota → true", () => {
    expect(isApiAccountError("Anthropic API anahtarı geçersiz veya yetersiz.")).toBe(true);
    expect(isApiAccountError("permission_error: no access")).toBe(true);
    expect(isApiAccountError("quota exceeded")).toBe(true);
  });
  it("normal proje/derleme hatası → false (escalation/analiz çalışmalı)", () => {
    expect(isApiAccountError("TypeError: cannot read property x of undefined")).toBe(false);
    expect(isApiAccountError("lint failed: 3 errors")).toBe(false);
    expect(isApiAccountError("Anthropic API rate limit aşıldı")).toBe(false); // transient, hesap değil
  });
});

import { isEnvironmentError } from "../src/claude-api.js";
describe("isEnvironmentError (YZLLM: escalation yalnız PROJE hatasında)", () => {
  it("dev-ortam hataları → true (tırmanma YOK)", () => {
    expect(isEnvironmentError("spawn claude E2BIG")).toBe(true);
    expect(isEnvironmentError("listen EADDRINUSE: address already in use :::5173")).toBe(true);
    expect(isEnvironmentError("Your credit balance is too low")).toBe(true); // hesap da ortam
    expect(isEnvironmentError("sh: vite: command not found")).toBe(true);
  });
  it("OS/kaynak errno'ları → true (proje-fix döngüsüne SIZMAZ; 2026-06-22 tıkanma-envanteri)", () => {
    expect(isEnvironmentError("spawn vitest EAGAIN")).toBe(true); // proses/kaynak tükendi
    expect(isEnvironmentError("Cannot allocate memory: ENOMEM")).toBe(true); // OOM
    expect(isEnvironmentError("write ENOSPC: no space left on device")).toBe(true); // disk dolu
    expect(isEnvironmentError("Error: EMFILE: too many open files")).toBe(true); // fd limiti
    expect(isEnvironmentError("EPERM: operation not permitted, open '/x'")).toBe(true); // izin/TCC
    expect(isEnvironmentError("ELOOP: too many symbolic links")).toBe(true); // symlink döngüsü
  });
  it("execCmd [ENV] timeout/spawn işareti → true (code:1'e yıkanan ortam-faultu yakalanır; döngü-kökü)", () => {
    expect(isEnvironmentError("[ENV] command timed out / process killed after 60000ms (no exit code) — Command failed")).toBe(true);
    expect(isEnvironmentError("[ENV] spawn failed (EAGAIN) — Command failed: vitest")).toBe(true);
  });
  it("proje/kod hatası → false (tırmanma ÇALIŞIR)", () => {
    expect(isEnvironmentError("TypeError: x is not a function")).toBe(false);
    expect(isEnvironmentError("Test failed: expected 3 got 5")).toBe(false);
    expect(isEnvironmentError("lint: 'foo' is assigned but never used")).toBe(false);
  });
  it("çıplak EAGAIN/EPERM proje test-çıktısında → false (Sonnet müfettiş: spawn-context'siz false-positive değil)", () => {
    expect(isEnvironmentError("test: expected errno to equal 'EAGAIN'")).toBe(false);
    expect(isEnvironmentError("assert: error.code === 'EPERM' failed")).toBe(false);
  });
  it("spawn-formu olmayan GERÇEK ortam-EAGAIN → true (kanonik mesaj; false-env-negatif kapatıldı, 2026-06-23)", () => {
    expect(isEnvironmentError("Error: EAGAIN: resource temporarily unavailable, read")).toBe(true);
    expect(isEnvironmentError("EAGAIN: resource temporarily unavailable")).toBe(true);
    expect(isEnvironmentError("posix_spawn: resource temporarily unavailable")).toBe(true);
  });
});

import { isTimeoutHang, isTimeoutHangOnly } from "../src/claude-api.js";
describe("isTimeoutHangOnly (SAF-asılma = teşhis edilir; sert errno kuyrukta = gerçek env → STOP; YZLLM 2026-07-09)", () => {
  it("yalnız timeout imzası (errno YOK) → true (belirsiz asılma → teşhis/gerçek-çözüm)", () => {
    expect(isTimeoutHangOnly("[ENV] command timed out / process killed after 120000ms (no exit code) — Command failed")).toBe(true);
    expect(isTimeoutHangOnly("[ENV] command timed out / process killed after 120000ms (no exit code) — [WebServer] node:events:502")).toBe(true);
  });
  it("timeout imzası + KUYRUKTA sert errno/port → false (gerçek ortam → mevcut STOP korunur)", () => {
    expect(isTimeoutHangOnly("[ENV] command timed out / process killed after 120000ms — listen EADDRINUSE address already in use :::5173")).toBe(false);
    expect(isTimeoutHangOnly("[ENV] command timed out / process killed — Cannot allocate memory: ENOMEM")).toBe(false);
    expect(isTimeoutHangOnly("[ENV] command timed out / process killed — spawn vite ENOENT")).toBe(false);
  });
  it("timeout imzası YOK (spawn failed / düz env / proje) → false", () => {
    expect(isTimeoutHangOnly("[ENV] spawn failed (EAGAIN) — Command failed")).toBe(false);
    expect(isTimeoutHangOnly("listen EADDRINUSE :::5173")).toBe(false);
    expect(isTimeoutHangOnly("TypeError: x is not a function")).toBe(false);
  });
  it("isTimeoutHang: yalnız timeout/asılma imzasını tanır", () => {
    expect(isTimeoutHang("[ENV] command timed out / process killed after 60000ms")).toBe(true);
    expect(isTimeoutHang("command timed out / process killed")).toBe(true);
    expect(isTimeoutHang("[ENV] spawn failed")).toBe(false);
    expect(isTimeoutHang("normal test fail")).toBe(false);
  });
  it("REGRESYON: isEnvironmentError timeout'u HÂLÂ yakalar (divert-öncesi sınıflandırma değişmez)", () => {
    expect(isEnvironmentError("[ENV] command timed out / process killed after 120000ms (no exit code)")).toBe(true);
    expect(isEnvironmentError("[ENV] spawn failed (EAGAIN) — x")).toBe(true);
  });
});

import { isSpawnEnvFailure } from "../src/base/mechanical-runner.js";
describe("isSpawnEnvFailure (testler KOŞMADI = tdd-unverified; fix-döngüsü tetiklenmez)", () => {
  const r = (stderr: string) => ({ code: 1, stdout: "", stderr });
  it("E2BIG/ENOMEM/EAGAIN/posix_spawn → true", () => {
    expect(isSpawnEnvFailure(r("spawn vitest E2BIG"))).toBe(true);
    expect(isSpawnEnvFailure(r("Cannot allocate memory ENOMEM"))).toBe(true);
    expect(isSpawnEnvFailure(r("spawn node EAGAIN"))).toBe(true);
  });
  it("execCmd [ENV] timeout/spawn işareti → true (errno metni olmayan timeout yakalanır)", () => {
    expect(isSpawnEnvFailure(r("[ENV] command timed out / process killed after 60000ms (no exit code)"))).toBe(true);
    expect(isSpawnEnvFailure(r("[ENV] spawn failed (ENOMEM) — x"))).toBe(true);
  });
  it("gerçek proje fail (lint/test) → false (fix-döngüsü ÇALIŞMALI)", () => {
    expect(isSpawnEnvFailure(r("2 problems (2 errors, 0 warnings)"))).toBe(false);
    expect(isSpawnEnvFailure(r("AssertionError: expected 3 to equal 5"))).toBe(false);
  });
});

import { isProviderUnreachable, overlayCompileFailureStep } from "../src/claude-api.js";
import { analysisFailureKind, isAnalysisProviderUnreachable } from "../src/error-analysis.js";
import { isCliUsageLimitError } from "../src/cli-rate-limit.js";
import { shouldPreserveIterationState } from "../src/resume-decision.js";

// Prompt 64 (koşu 54): ağ gidince çağrılar "Can't reach the API server … (ENOTFOUND)" ile düştü; iş deneme sayıldı, iterasyon
// durumu sıfırlandı, ~40 dk boşa döndü. Ağdan ulaşılamama da var olan erişim beklemesine girer.
describe("isProviderUnreachable — sağlayıcıya ağdan ulaşılamıyor (yalnız sağlayıcı çağrısının hata metni)", () => {
  it("sağlayıcı imzaları → true", () => {
    expect(isProviderUnreachable("claude exit=1 :: API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)")).toBe(true);
    expect(isProviderUnreachable("API Error: Connection error.")).toBe(true);
    expect(isProviderUnreachable("Error: Connection error. APIConnectionError")).toBe(true);
    expect(isProviderUnreachable("APIConnectionTimeoutError: Request timed out.")).toBe(true);
    expect(isProviderUnreachable("getaddrinfo ENOTFOUND api.anthropic.com")).toBe(true);
    expect(isProviderUnreachable("getaddrinfo EAI_AGAIN api.anthropic.com")).toBe(true);
    expect(isProviderUnreachable("TypeError: fetch failed")).toBe(true);
  });
  it("proje çıktısına benzeyen satırlar → false", () => {
    expect(isProviderUnreachable("Error: connect ECONNREFUSED 127.0.0.1:3001")).toBe(false);
    expect(isProviderUnreachable("getaddrinfo ENOTFOUND db.local")).toBe(false);
    expect(isProviderUnreachable("Your credit balance is too low")).toBe(false);
  });
});

describe("overlayCompileFailureStep — kaplama derlenemedi", () => {
  it("ağ hatası → bekleme (\"iki denemede de derlenemedi\" yolu değil); kredi/limit → bugünkü bekleme; öteki → dur", () => {
    expect(overlayCompileFailureStep("claude exit=1 :: API Error: Can't reach the API server (ENOTFOUND)", isCliUsageLimitError)).toBe(
      "wait-network",
    );
    expect(overlayCompileFailureStep("Your credit balance is too low", isCliUsageLimitError)).toBe("wait-account");
    expect(overlayCompileFailureStep("gate önerisi okunamadı: no json block", isCliUsageLimitError)).toBe("stop");
  });
});

describe("analysisFailureKind — hata analizi çağrısı düştü", () => {
  it("ağ hatası → unreachable (kaydet + devam değil); kredi → permanent; öteki → fail", () => {
    expect(analysisFailureKind("API Error: Can't reach the API server")).toBe("unreachable");
    expect(analysisFailureKind("credit balance is too low")).toBe("permanent");
    expect(analysisFailureKind("no valid block")).toBe("fail");
    expect(isAnalysisProviderUnreachable({ providerUnreachable: true, detail: "x" })).toBe(true);
    expect(isAnalysisProviderUnreachable(null)).toBe(false);
    expect(isAnalysisProviderUnreachable({ id: "a" })).toBe(false);
  });
  it("beklerken iterasyon durumu korunur (var olan kural; iş deneme sayılmaz, durum sıfırlanmaz)", () => {
    const r = shouldPreserveIterationState({ outageWaiting: true, currentPhase: 14, hasIntent: true, iterationStartedAt: 1000 });
    expect(r).toMatchObject({ preserve: true, resumePhase: 14 });
  });
});
