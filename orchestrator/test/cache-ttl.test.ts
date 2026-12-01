// F2 — 1 saatlik prompt cache (opt-in). API yolu: buildCacheControl (cache_control.ttl);
// CLI yolu: setCacheTtl → claudeSpawnEnv (ENABLE_PROMPT_CACHING_1H). Default 5m (geriye uyum).

import { describe, expect, it, afterEach } from "vitest";
import { buildCacheControl } from "../src/claude-api.js";
import { setCacheTtl, claudeSpawnEnv, withPipLegacyCerts } from "../src/codegen/cli-backend.js";

describe("F2 buildCacheControl (saf, API yolu)", () => {
  it("cache_ttl='1h' → { type:'ephemeral', ttl:'1h' }", () => {
    expect(buildCacheControl({ cache_ttl: "1h" })).toEqual({ type: "ephemeral", ttl: "1h" });
  });
  it("cache_ttl='5m'/yok/undefined → ttl YOK (varsayılan 5dk)", () => {
    expect(buildCacheControl({ cache_ttl: "5m" })).toEqual({ type: "ephemeral" });
    expect(buildCacheControl({})).toEqual({ type: "ephemeral" });
    expect(buildCacheControl(undefined)).toEqual({ type: "ephemeral" });
  });
});

describe("F2 setCacheTtl → claudeSpawnEnv (CLI/abonelik yolu)", () => {
  afterEach(() => setCacheTtl("5m")); // modül-singleton state'ini sızdırma

  it("'1h' → ENABLE_PROMPT_CACHING_1H='1'", () => {
    setCacheTtl("1h");
    expect(claudeSpawnEnv().ENABLE_PROMPT_CACHING_1H).toBe("1");
  });

  it("'5m'/undefined → env'de YOK (varsayılan davranış)", () => {
    setCacheTtl("5m");
    expect(claudeSpawnEnv().ENABLE_PROMPT_CACHING_1H).toBeUndefined();
    setCacheTtl(undefined);
    expect(claudeSpawnEnv().ENABLE_PROMPT_CACHING_1H).toBeUndefined();
  });
});

// Prompt 103: korumalı ortamda pip'in truststore katmanı macOS güven servisine erişemiyor → legacy-certs (doğrulama açık).
describe("claudeSpawnEnv — PIP_USE_DEPRECATED=legacy-certs", () => {
  const orig = process.env.PIP_USE_DEPRECATED;
  afterEach(() => {
    if (orig === undefined) delete process.env.PIP_USE_DEPRECATED;
    else process.env.PIP_USE_DEPRECATED = orig;
  });

  it("kullanıcı değeri yoksa legacy-certs", () => {
    delete process.env.PIP_USE_DEPRECATED;
    expect(claudeSpawnEnv().PIP_USE_DEPRECATED).toBe("legacy-certs");
  });
  it("kullanıcı değeri korunur ve eklenir; zaten varsa tekrarlanmaz", () => {
    process.env.PIP_USE_DEPRECATED = "out-of-tree-build";
    expect(claudeSpawnEnv().PIP_USE_DEPRECATED).toBe("out-of-tree-build,legacy-certs");
    expect(withPipLegacyCerts("legacy-certs")).toBe("legacy-certs");
    expect(withPipLegacyCerts("a, legacy-certs")).toBe("a,legacy-certs");
    expect(withPipLegacyCerts("")).toBe("legacy-certs");
  });
});

// Prompt 132 (deneme 105): ajanın koştuğu Python projeye __pycache__ yazmasın — aynı saniyede aynı boyutta değişen dosyada
// bayat .pyc eski kodu çalıştırıyordu (mahkeme ~21 dk aradı).
describe("claudeSpawnEnv — PYTHONDONTWRITEBYTECODE (prompt 132)", () => {
  const orig = process.env.PYTHONDONTWRITEBYTECODE;
  afterEach(() => {
    if (orig === undefined) delete process.env.PYTHONDONTWRITEBYTECODE;
    else process.env.PYTHONDONTWRITEBYTECODE = orig;
  });
  it("(a) ajan ortamı PYTHONDONTWRITEBYTECODE=1 içerir; PIP_USE_DEPRECATED aynen", () => {
    delete process.env.PYTHONDONTWRITEBYTECODE;
    const env = claudeSpawnEnv();
    expect(env.PYTHONDONTWRITEBYTECODE).toBe("1");
    expect(env.PIP_USE_DEPRECATED).toContain("legacy-certs");
  });
  it("kullanıcının değeri korunur", () => {
    process.env.PYTHONDONTWRITEBYTECODE = "yes";
    expect(claudeSpawnEnv().PYTHONDONTWRITEBYTECODE).toBe("yes");
  });
});
