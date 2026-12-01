// dast-runner — GÜVENLİK-KRİTİK saf fonksiyonlar. isLocalhostTarget localhost-kaçağı
// saldırı vektörlerine karşı kilitlenir (adversaryal inceleme exploit'leri); parseNucleiJsonl
// bozuk satır/severity sayımı + injection-sanitize doğrular.

import { describe, expect, it } from "vitest";
import {
  coverageLine,
  isLocalhostTarget,
  parseKatanaUrls,
  parseNucleiJsonl,
  severityToPriority,
  findingToTaskText,
  dedupeFindingsByTemplate,
  buildNucleiArgs,
  DAST_PROFILES,
  NUCLEI_FAST_REQUESTS_PER_URL,
  parseNucleiProgress,
  stripNucleiStats,
  type NucleiFinding,
} from "../src/dast-runner.js";

describe("dast-runner · bulgu → iş-kuyruğu (YZLLM 2026-06-19, sistem işi)", () => {
  const mk = (templateId: string, severity: string, name = "X", matchedAt = "http://localhost:3000/"): NucleiFinding =>
    ({ templateId, severity, name, matchedAt });

  it("severityToPriority: kritik→1 … info→5 (1=en yüksek)", () => {
    expect(severityToPriority("critical")).toBe(1);
    expect(severityToPriority("HIGH")).toBe(2);
    expect(severityToPriority("medium")).toBe(3);
    expect(severityToPriority("low")).toBe(4);
    expect(severityToPriority("info")).toBe(5);
    expect(severityToPriority("garip")).toBe(5);
  });

  it("findingToTaskText: severity + name + şablon + konum içerir, 'gider' yönergesi", () => {
    const t = findingToTaskText(mk("cve-x", "high", "SQL Injection", "http://localhost:3000/api"));
    expect(t).toContain("high");
    expect(t).toContain("SQL Injection");
    expect(t).toContain("cve-x");
    expect(t).toContain("http://localhost:3000/api");
    expect(t).toContain("GİDER"); // "bu zafiyeti GİDER" yönergesi (Türkçe İ — toLowerCase quirk'inden kaçın)
  });

  it("dedupeFindingsByTemplate: aynı templateId tek iş (en yüksek severity korunur)", () => {
    const out = dedupeFindingsByTemplate([
      mk("hdr", "low", "Header @url1"),
      mk("hdr", "medium", "Header @url2"),
      mk("xss", "high", "XSS"),
    ]);
    expect(out.length).toBe(2); // hdr (tek) + xss
    const hdr = out.find((f) => f.templateId === "hdr");
    expect(hdr?.severity).toBe("medium"); // daha yüksek (3<4) korunur
  });

  it("dedupeFindingsByTemplate: boş → boş", () => {
    expect(dedupeFindingsByTemplate([])).toEqual([]);
  });
});

describe("dast-runner · isLocalhostTarget (localhost-kaçağı savunması)", () => {
  it("geçerli loopback hedefleri → true", () => {
    expect(isLocalhostTarget("http://localhost:5173")).toBe(true);
    expect(isLocalhostTarget("http://127.0.0.1:3000/path")).toBe(true);
    expect(isLocalhostTarget("http://[::1]:8080")).toBe(true);
    expect(isLocalhostTarget("https://localhost:443")).toBe(true);
    expect(isLocalhostTarget("http://127.0.0.1")).toBe(true);
    expect(isLocalhostTarget("http://127.1.2.3:9000")).toBe(true); // 127.0.0.0/8
  });

  it("DNS-rebinding / suffix host → false", () => {
    expect(isLocalhostTarget("http://localhost.attacker.com")).toBe(false);
    expect(isLocalhostTarget("http://127.0.0.1.evil.com")).toBe(false);
    expect(isLocalhostTarget("http://evil.com/?x=localhost")).toBe(false);
    expect(isLocalhostTarget("http://notlocalhost")).toBe(false);
  });

  it("userinfo injection → false", () => {
    expect(isLocalhostTarget("http://localhost@evil.com")).toBe(false);
    expect(isLocalhostTarget("http://user:pw@localhost")).toBe(false);
    expect(isLocalhostTarget("http://evil.com#@localhost")).toBe(false);
  });

  it("octal/hex/decimal IP → WHATWG 127.0.0.1'e normalize (gerçekten loopback → true)", () => {
    // KRİTİK: bunlar uzak host'a kaçış DEĞİL — WHATWG URL http(s)'de hepsini
    // dotted-decimal 127.0.0.1'e çevirir, yani gerçekten loopback. Kabul güvenli.
    expect(isLocalhostTarget("http://0x7f000001")).toBe(true); // hex → 127.0.0.1
    expect(isLocalhostTarget("http://2130706433")).toBe(true); // decimal → 127.0.0.1
    expect(isLocalhostTarget("http://0177.0.0.1")).toBe(true); // octal → 127.0.0.1
    // 0.0.0.0 bind-all adresi, loopback DEĞİL → RED.
    expect(isLocalhostTarget("http://0.0.0.0")).toBe(false);
  });

  it("http(s) olmayan protokol → false", () => {
    expect(isLocalhostTarget("ftp://localhost")).toBe(false);
    expect(isLocalhostTarget("file:///etc/passwd")).toBe(false);
    expect(isLocalhostTarget("javascript:alert(1)")).toBe(false);
    expect(isLocalhostTarget("data:text/html,x")).toBe(false);
  });

  it("parse edilemeyen / boş → false", () => {
    expect(isLocalhostTarget("")).toBe(false);
    expect(isLocalhostTarget("not a url")).toBe(false);
    expect(isLocalhostTarget("localhost:5173")).toBe(false); // şema yok → URL parse fail
  });

  it("IPv4-mapped IPv6 → false (fail-closed güvenli taraf)", () => {
    expect(isLocalhostTarget("http://[::ffff:127.0.0.1]")).toBe(false);
  });
});

describe("dast-runner · parseNucleiJsonl", () => {
  it("boş çıktı → 0 bulgu", () => {
    const s = parseNucleiJsonl("");
    expect(s.total).toBe(0);
    expect(s.findings).toEqual([]);
  });

  it("severity sayımı + total tüm satırları kapsar (slice değil)", () => {
    const lines = [
      JSON.stringify({ "template-id": "a", info: { severity: "high", name: "XSS" }, "matched-at": "http://localhost:3000/x" }),
      JSON.stringify({ "template-id": "b", info: { severity: "low", name: "Info leak" }, "matched-at": "http://localhost:3000/y" }),
      JSON.stringify({ "template-id": "c", info: { severity: "high", name: "SQLi" }, "matched-at": "http://localhost:3000/z" }),
    ].join("\n");
    const s = parseNucleiJsonl(lines);
    expect(s.total).toBe(3);
    expect(s.bySeverity.high).toBe(2);
    expect(s.bySeverity.low).toBe(1);
    expect(s.findings).toHaveLength(3);
    expect(s.findings[0]?.name).toBe("XSS");
  });

  it("bozuk satır + boş satır atlanır (sağlam parse)", () => {
    const lines = [
      "not json",
      "",
      JSON.stringify({ "template-id": "a", info: { severity: "medium", name: "x" } }),
      "{ kırık",
    ].join("\n");
    const s = parseNucleiJsonl(lines);
    expect(s.total).toBe(1);
    expect(s.bySeverity.medium).toBe(1);
  });

  it("20'den fazla bulgu: total tümünü sayar, findings ilk 20 detay", () => {
    const lines = Array.from({ length: 25 }, (_, i) =>
      JSON.stringify({ "template-id": `t${i}`, info: { severity: "info", name: `n${i}` } }),
    ).join("\n");
    const s = parseNucleiJsonl(lines);
    expect(s.total).toBe(25);
    expect(s.findings).toHaveLength(20);
    expect(s.bySeverity.info).toBe(25);
  });

  it("markdown/kontrol-char injection sanitize edilir (chat log-injection)", () => {
    const evil = JSON.stringify({
      "template-id": "evil`code`",
      info: { severity: "high", name: "**bold** <script>\n\ninjection" },
      "matched-at": "http://localhost/`x`",
    });
    const s = parseNucleiJsonl(evil);
    const f = s.findings[0]!;
    expect(f.name).not.toContain("`");
    expect(f.name).not.toContain("*");
    expect(f.name).not.toContain("<");
    expect(f.name).not.toContain("\n");
    expect(f.templateId).not.toContain("`");
  });
});

// GÜVENLİK-KRİTİK: katana keşfettiği URL'leri nuclei'ye besler — off-host kaçağı
// imkânsız olmalı (her URL isLocalhostTarget'tan geçer); kök hep dahil; dedupe; cap.
describe("dast-runner · parseKatanaUrls (tüm-proje crawl → nuclei besleme)", () => {
  const base = "http://localhost:3000";
  const baseCanon = "http://localhost:3000/"; // new URL().href trailing-slash ekler (kanonik)

  it("localhost route'ları toplanır + kök hep dahil + dedupe (kanonik biçim)", () => {
    const stdout = [
      "http://localhost:3000/login",
      "http://localhost:3000/admin",
      "http://localhost:3000/login", // tekrar → dedupe
      "  http://localhost:3000/api/users  ", // boşluk → trim
      "",
    ].join("\n");
    const { urls, capped } = parseKatanaUrls(stdout, base);
    expect(capped).toBe(false);
    expect(urls[0]).toBe(baseCanon); // kök ilk + her zaman dahil (kanonik)
    expect(urls).toContain("http://localhost:3000/login");
    expect(urls).toContain("http://localhost:3000/admin");
    expect(urls).toContain("http://localhost:3000/api/users");
    expect(new Set(urls).size).toBe(urls.length); // tekrarsız
  });

  it("off-host / loopback-dışı URL'ler ATILIR (katana scope kaçsa bile defense-in-depth)", () => {
    const stdout = [
      "http://localhost:3000/ok",
      "http://evil.com/pwn", // dış host → at
      "https://cdn.example.com/app.js", // dış CDN → at
      "http://169.254.169.254/latest/meta-data/", // cloud metadata SSRF → at
      "http://localhost.attacker.com/x", // suffix host → at
      "ftp://localhost:3000/x", // http(s) değil → at
    ].join("\n");
    const { urls } = parseKatanaUrls(stdout, base);
    expect(urls).toContain("http://localhost:3000/ok");
    expect(urls).not.toContain("http://evil.com/pwn");
    expect(urls.some((u) => u.includes("example.com"))).toBe(false);
    expect(urls.some((u) => u.includes("169.254"))).toBe(false);
    expect(urls.some((u) => u.includes("attacker"))).toBe(false);
    expect(urls.some((u) => u.startsWith("ftp:"))).toBe(false);
  });

  // I1 düşman-gözü: satır-içi \r/\t/kontrol-char taşıyan satır REDDEDİLİR. new URL() bu
  // char'ları sessizce siler → gate "localhost" görür ama ham string dosyaya \r ile yazılır →
  // nuclei -l satır-böler → off-host kaçağı. Hem evrensel split hem kontrol-char red.
  it("I1: satır-içi \\r ile gizlenmiş off-host URL kaçırılamaz (CRLF-smuggling)", () => {
    // Tek 'satır' gibi görünen ama içinde \r olan girdi (\n'de bölünmez).
    const smuggle = "http://localhost:3000/a\rhttp://evil.com/x";
    const { urls } = parseKatanaUrls(smuggle, base);
    // Hiçbir çıktı evil.com içermemeli + ham \r taşıyan string yazılmamalı.
    expect(urls.some((u) => u.includes("evil.com"))).toBe(false);
    expect(urls.some((u) => u.includes("\r"))).toBe(false);
  });

  it("I1: evrensel satır-sonu (\\r\\n ve tek \\r) doğru bölünür", () => {
    const stdout = "http://localhost:3000/a\r\nhttp://localhost:3000/b\rhttp://localhost:3000/c";
    const { urls } = parseKatanaUrls(stdout, base);
    expect(urls).toContain("http://localhost:3000/a");
    expect(urls).toContain("http://localhost:3000/b");
    expect(urls).toContain("http://localhost:3000/c");
  });

  // I2 düşman-gözü: yıkıcı (state-değiştiren) GET-yolları nuclei listesine GİRMEZ
  // (katana -crawl-out-scope ile aynı kaynak; defense-in-depth: katana kaçırsa bile).
  it("I2: yıkıcı GET-yolları (logout/delete/purge...) nuclei listesinden elenir", () => {
    const stdout = [
      "http://localhost:3000/safe-page",
      "http://localhost:3000/logout",
      "http://localhost:3000/users/42/delete",
      "http://localhost:3000/admin/purge",
      "http://localhost:3000/account?action=delete", // delete= → yıkıcı
      "http://localhost:3000/api/cache/clear",
    ].join("\n");
    const { urls } = parseKatanaUrls(stdout, base);
    expect(urls).toContain("http://localhost:3000/safe-page");
    expect(urls.some((u) => /logout|delete|purge|clear/i.test(u))).toBe(false);
  });

  it("MAX_SCAN_URLS tavanı aşılırsa capped=true + kök yine dahil (sessiz kırpma yok)", () => {
    // 300 benzersiz localhost route → 250 tavanını aşar.
    const lines = Array.from({ length: 300 }, (_, i) => `http://localhost:3000/p${i}`);
    const { urls, capped } = parseKatanaUrls(lines.join("\n"), base);
    expect(capped).toBe(true);
    expect(urls.length).toBe(250); // MAX_SCAN_URLS
    expect(urls[0]).toBe(baseCanon); // kök tavan içinde garanti
  });

  it("boş crawl çıktısı → yalnız kök (en az kök taranır)", () => {
    const { urls, capped } = parseKatanaUrls("", base);
    expect(urls).toEqual([baseCanon]);
    expect(capped).toBe(false);
  });
});

// I4 düşman-gözü: rapor gerçek kapsamı yansıtır — crawl çalışsa bile yalnız kök
// bulunduysa "tüm proje" DEME (SPA/auth-wall sahte-yeşili).
describe("dast-runner · coverageLine (dürüst kapsam — sahte 'tüm proje' yok)", () => {
  it("crawl + çok route → 'tüm proje tarandı'", () => {
    const line = coverageLine({ crawled: true, urlCount: 12, capped: false, katanaMissing: false });
    expect(line).toContain("tüm proje tarandı");
    expect(line).toContain("12");
  });

  it("I4: crawl çalıştı ama yalnız kök (urlCount=1) → 'tüm proje' DEMEZ (SPA dürüstlüğü)", () => {
    const line = coverageLine({ crawled: true, urlCount: 1, capped: false, katanaMissing: false });
    expect(line).not.toContain("tüm proje");
    expect(line).toContain("yalnız ana sayfa");
    expect(line).toContain("EDİLMEDİ");
  });

  it("capped → sınır görünür bildirilir (sessiz kırpma yok)", () => {
    const line = coverageLine({ crawled: true, urlCount: 250, capped: true, katanaMissing: false });
    expect(line).toContain("sınırland");
    expect(line).toContain("250");
  });

  it("katana yok → kurulum önerisi + 'tüm proje' demez", () => {
    const line = coverageLine({ crawled: false, urlCount: 1, capped: false, katanaMissing: true });
    expect(line).not.toContain("tüm proje");
    expect(line).toContain("katana");
  });
});

// PROMPT 36 (koşu 45): hızlı profil 4 adreste 36.996 istek planlayıp 60 sn'de yüzde 1'de kesiliyordu.
describe("dast-runner · hızlı profil bitebilir (süre × hız ≥ iş hacmi)", () => {
  it("ölçülen istek sayısıyla ilişki kilitli: timeout/1000 × rate ≥ adres × 1100 × 1.5", () => {
    const f = DAST_PROFILES.fast;
    expect(NUCLEI_FAST_REQUESTS_PER_URL).toBe(1100);
    expect((f.nuclei.timeoutMs / 1000) * f.nuclei.rateLimit).toBeGreaterThanOrEqual(
      f.maxScanUrls * NUCLEI_FAST_REQUESTS_PER_URL * 1.5,
    );
  });

  it("hızlı profil yalnız üç aileyi koşar; önem süzgeci ve yıkıcı dışlama aynen; ilerleme satırı açık", () => {
    const args = buildNucleiArgs({ kind: "list", file: "/tmp/x.txt" }, DAST_PROFILES.fast);
    const ts = args.flatMap((a, i) => (a === "-t" ? [args[i + 1]] : []));
    expect(ts).toEqual(["http/misconfiguration", "http/exposures", "http/vulnerabilities/generic"]);
    expect(args[args.indexOf("-severity") + 1]).toBe("high,critical");
    expect(args[args.indexOf("-exclude-tags") + 1]).toBe("intrusive,dos,fuzz");
    expect(args).toContain("-stats-json");
    expect(args[args.indexOf("-stats-interval") + 1]).toBe("5");
  });

  it("tam profil şablon kümesini daraltmaz (🛡️ butonu kapsamı aynen)", () => {
    const args = buildNucleiArgs({ kind: "url", url: "http://localhost:5173" }, DAST_PROFILES.full);
    expect(args).not.toContain("-t");
    expect(args[args.indexOf("-exclude-tags") + 1]).toBe("intrusive,dos,fuzz");
  });
});

describe("dast-runner · zaman aşımında ilerleme", () => {
  const stats = (r: number, t: number, p: number) =>
    JSON.stringify({ duration: "0:00:50", errors: "3", requests: String(r), total: String(t), percent: String(p) });

  it("son durum satırı okunur", () => {
    const stderr = [stats(100, 36996, 0), "[WRN] bir uyarı", stats(714, 36996, 1)].join("\n");
    expect(parseNucleiProgress(stderr)).toEqual({ requests: 714, total: 36996, percent: 1 });
  });

  it("durum satırı yoksa null (ileti bugünkü hâliyle kalır)", () => {
    expect(parseNucleiProgress("[ERR] something\n")).toBeNull();
    expect(parseNucleiProgress("")).toBeNull();
  });

  it("durum satırları araç hatası imzasından ayıklanır (`errors` alanı yanlış alarm vermez)", () => {
    const stderr = [stats(10, 100, 10), "[FTL] could not load templates"].join("\n");
    expect(stripNucleiStats(stderr)).toBe("[FTL] could not load templates");
    expect(stripNucleiStats(stats(10, 100, 10))).not.toMatch(/error/i);
  });

  it("kırpma bildirimi profilin tavanını söyler", () => {
    expect(coverageLine({ crawled: true, urlCount: 4, capped: true, katanaMissing: false, cap: 4 })).toContain("ilk 4 ile");
  });
});

// Prompt 109 (koşu 82): nuclei işletim sistemince (Santa) 0,12 sn'de öldü, `close` exitCode:null + exitSignal:"SIGKILL" verdi
// ve tarama "temiz" çıktı. Sinyalle ölen tarama "yapılmadı" sayılır.
import { katanaCrawlOutcome, killedBySignal, nucleiSignalKillResult } from "../src/dast-runner.js";
import { pentestFailureDetail } from "../src/phase-17-decision.js";
import { computeVerdict } from "../src/harness-verdict.js";
import type { AuditEvent } from "../src/types.js";

describe("dast-runner · sinyalle ölen nuclei ve katana (prompt 109)", () => {
  const T = "http://localhost:3000/";
  const base = { stdout: "", stderr: "", timedOut: false };

  it("(a) SIGKILL, çıktı yok → ok:false, killed_at_start; ileti 'temiz' sonucu vermez", () => {
    const r = nucleiSignalKillResult({ ...base, exitCode: null, exitSignal: "SIGKILL" }, 1, T);
    expect(r?.ok).toBe(false);
    expect(r?.error).toBe("killed_at_start");
    expect(r?.summary_tr).toContain("`nuclei` başlar başlamaz işletim sistemi tarafından durduruldu (SIGKILL, çıktı yok)");
    expect(r?.summary_tr).toContain("sonuç temiz DEĞİL");
    expect(r?.summary_tr).not.toMatch(/temiz —|✅/);
    // Durum satırı tek başına "çıktı" sayılmaz; çıkış 137 de sinyal sayılır.
    const stats = JSON.stringify({ requests: "0", total: "10", percent: "0" });
    expect(nucleiSignalKillResult({ ...base, stderr: stats, exitCode: 137 }, 1, T)?.error).toBe("killed_at_start");
    // İstek atılmışsa tarama başlamıştı → killed_by_signal, ilerlemeyle.
    const mid = JSON.stringify({ requests: "6", total: "10", percent: "60" });
    const r2 = nucleiSignalKillResult({ ...base, stderr: mid, exitCode: null, exitSignal: "SIGKILL" }, 1, T);
    expect(r2?.error).toBe("killed_by_signal");
    expect(r2?.summary_tr).toContain("yüzde 60");
  });

  it("(b) Faz 17 ayrıntısı killed_at_start tool=\"nuclei\" → hüküm PARTIAL, blockedTools'ta nuclei, güvenlik listesinde değil", () => {
    const detail = pentestFailureDetail({ error: "killed_at_start" });
    expect(detail).toBe('killed_at_start tool="nuclei"');
    const v = computeVerdict([
      { ts: 1, phase: 17, event: "phase-17-skipped", caller: "t", detail },
      { ts: 2, phase: 17, event: "phase-17-complete", caller: "t" },
    ] as AuditEvent[]);
    expect(v.verdict).toBe("PARTIAL");
    expect(v.blockedTools).toEqual(["nuclei"]);
    expect(v.securitySkipped).toEqual([]);
  });

  it("(c) çıktı varken sinyal → killed_by_signal; Faz 17 ayrıntısı bugünkü scan_failed biçimi, hüküm PARTIAL", () => {
    const r = nucleiSignalKillResult({ ...base, stderr: "[INF] Templates loaded\n", exitCode: null, exitSignal: "SIGKILL" }, 4, T);
    expect(r?.error).toBe("killed_by_signal");
    expect(r?.summary_tr).toContain("MyCL zaman aşımı değil");
    expect(r?.summary_tr).toContain("sonuç temiz DEĞİL");
    const detail = pentestFailureDetail(r!);
    expect(detail).toBe("scan_failed killed_by_signal");
    const v = computeVerdict([
      { ts: 1, phase: 17, event: "phase-17-skipped", caller: "t", detail },
      { ts: 2, phase: 17, event: "phase-17-complete", caller: "t" },
    ] as AuditEvent[]);
    expect(v.verdict).toBe("PARTIAL");
    expect(v.securitySkipped).toEqual(["phase-17-skipped"]);
  });

  it("(d) değişmeyenler: çıkış 0 temiz; bulgu yazılmışsa bugünkü yol; zaman aşımı ve başlatma hatası kendi yolunda", () => {
    expect(nucleiSignalKillResult({ ...base, exitCode: 0, exitSignal: null }, 1, T)).toBeNull();
    const finding = JSON.stringify({ "template-id": "x", info: { severity: "high", name: "X" }, "matched-at": T });
    expect(nucleiSignalKillResult({ ...base, stdout: finding, exitCode: null, exitSignal: "SIGKILL" }, 1, T)).toBeNull();
    expect(killedBySignal({ timedOut: true, exitSignal: "SIGKILL" })).toBe(false);
    expect(killedBySignal({ timedOut: false, spawnError: new Error("ENOENT") })).toBe(false);
    expect(killedBySignal({ timedOut: false, exitCode: 1, exitSignal: null })).toBe(false);
    expect(pentestFailureDetail({ error: "timeout", progress: { percent: 40, requests: 4, total: 10 } })).toBe(
      "scan_failed timeout 40% (4/10 requests)",
    );
  });

  it("(e) katana sinyalle ölünce crawl başarısız: crawled false, kapsam satırı bunu söyler", () => {
    expect(katanaCrawlOutcome({ ...base, exitCode: null, exitSignal: "SIGKILL" }, T, 4)).toEqual({ ok: false });
    expect(coverageLine({ crawled: false, urlCount: 1, capped: false, katanaMissing: false })).toContain("crawl başarısız");
    const ok = katanaCrawlOutcome({ ...base, stdout: `${T}a\n${T}b\n`, exitCode: 0, exitSignal: null }, T, 4);
    expect(ok.ok).toBe(true);
  });
});
