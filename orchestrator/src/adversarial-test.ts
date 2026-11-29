// adversarial-test — BAĞIMSIZ düşman-test yazarı (YZLLM 2026-06-12: "güveni kökten sağlamlaştır"). Faz 8'de testi
// YAZAN ile kodu yazan AYNI ajan → taraflı testler (yazdığını test eder, kırmaya çalışmaz). Bu modül AYRI bir ajan
// çağırır: amacı kodu spec'in AC'lerine karşı KIRMAK — edge/sınır/hata-yolu/eşzamanlılık testleri yazıp koşar,
// gerçek bir AC ihlali bulursa bildirir. Bulgular GÖRÜNÜR + audit'lenir (sahte-yeşili bağımsız gözle yakalar).
// Yazdığı testler projede KALIR (kalıcı düşman-kapsam). Sandbox'lı (cli-run --settings); proje-dışına çıkamaz.

import { readFile } from "node:fs/promises";
import { runClaudeCli } from "./cli-run.js";
import { currentSpecPath } from "./devs-paths.js";
import { SUBAGENT_SPAWN_TOOLS } from "./tool-policy.js";
import { backendForRole } from "./config.js";
import { VERIFY_BEFORE_CLAIM } from "./agent-language.js";
import { appendAudit } from "./audit.js";
import { emitChatMessage, emitClaudeStream } from "./ipc.js";
import { log } from "./logger.js";
import type { MyclConfig } from "./config.js";
import type { State } from "./types.js";

export interface AdversarialResult {
  ran: boolean;
  broke?: boolean; // gerçek bir AC ihlali bulundu mu
  failures?: string[];
  note: string;
}

export const ADVERSARIAL_SYSTEM = [
  "You are an INDEPENDENT adversarial test engineer — you did NOT write the code under test, and your ONLY goal is",
  "to BREAK it against the acceptance criteria (AC) in the spec. The original tests may be biased (written by the",
  "same agent that wrote the code), so write DIFFERENT tests: edge cases, boundary values, empty/null/huge/unicode",
  "inputs, error/failure paths, authorization bypass attempts, off-by-one, concurrency where relevant.",
  "",
  "Steps: (1) read the spec ACs and the relevant source under test; (2) write a SMALL focused set of adversarial",
  "tests (in the project's existing test framework/dir) targeting the riskiest ACs; (3) RUN them with the project's",
  "test command via Bash; (4) report ONLY genuine AC violations (a test that fails because the CODE is wrong, NOT",
  "because your test is wrong or tests out-of-spec behavior).",
  "",
  // 2026-11-29 (prompt 57, koşu 54): ajan `package.json`'da olmayan bir paketle test yazdı; sonraki bir kurulum paketi
  // budayınca test düştü ve regresyon koruması ilgisiz bir lint düzeltmesini suçladı.
  "## DEPENDENCIES — use ONLY what the project already declares",
  "- Use ONLY packages already listed in the project's dependency manifest (dev dependencies included).",
  "- Do NOT install, add, update or remove any package (no npm/pnpm/yarn/bun install or add, pip install, poetry add,",
  "  cargo add, go get, bundle add, composer require, …) and do NOT edit the manifest or the lock file.",
  "- If the helper you want is not declared, write the test with what IS declared (e.g. the project's existing HTTP",
  "  test helper or the test framework's own utilities).",
  "",
  // 2026-11-29 (prompt 68, koşu 58): ajan "ihlal yok" dedi ama yazdığı dört test kırmızı kaldı; MyCL artık takımı kendisi koşar.
  "## BEFORE YOU FINISH — the suite must match your verdict",
  "- Run the FULL test suite. Every test you wrote must either PASS or demonstrate a real AC violation that you list in",
  "  `failures`. If you judge one of your own tests invalid, fix that test case or remove it (Edit) — never leave it red.",
  "  MyCL re-runs the suite after you; a red test with broke=false is reported as a finding.",
  "",
  'After running, emit EXACTLY ONE JSON object as the LAST thing: {"broke":true|false,"failures":["<AC ref + what concretely broke>"]}.',
  "If everything holds under adversarial testing, broke=false, failures=[]. Keep tests valid and runnable.",
  "",
  VERIFY_BEFORE_CLAIM,
].join("\n");

/**
 * SAF: metindeki dengeli `{...}` adaylarını SONDAN BAŞA verir. Dize içindeki ayraçlar ve kaçışlar sayılmaz —
 * eski `/\{[\s\S]*?\}/` ilk `}` karakterinde kesiyordu; bulgu metninde `{ error: "x" }` geçince hüküm
 * ayrışmıyor, ihlal bildirilmiyordu (koşu 37). Kod bloğu (```json) çevresi de böylece sorun olmaz.
 */
function balancedObjectsFromEnd(text: string): string[] {
  const out: string[] = [];
  // Aday tavanı: hüküm sonda olduğu için ilk birkaç aday yeter; kod dolu uzun çıktıda karesel taramayı önler.
  for (
    let start = text.lastIndexOf("{"), tried = 0;
    start >= 0 && tried < 500;
    start = start > 0 ? text.lastIndexOf("{", start - 1) : -1, tried++
  ) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        out.push(text.slice(start, i + 1));
        break;
      }
    }
  }
  return out;
}

export function parseAdversarialVerdict(text: string): { broke: boolean; failures: string[] } | null {
  // SON geçerli hüküm nesnesini al (ajan önce düşünüp sonra verdict basar). Uzun çıktıda yalnız son kısım taranır.
  for (const cand of balancedObjectsFromEnd(text.slice(-100_000))) {
    try {
      const o = JSON.parse(cand) as { broke?: unknown; failures?: unknown };
      if (o && typeof o.broke === "boolean") {
        return {
          broke: o.broke,
          failures: Array.isArray(o.failures) ? o.failures.filter((x): x is string => typeof x === "string").slice(0, 8) : [],
        };
      }
    } catch {
      /* sonraki adaya geç */
    }
  }
  return null;
}

/**
 * Bağımsız düşman-test yazarı koş. backend=cli → claude (Read/Write/Edit/Bash, sandbox'lı). Spec yoksa/üretemezse
 * ran:false (sessiz). Gerçek AC ihlali bulursa görünür uyarı + `adversarial-test-fail` audit (Faz 9 + kullanıcı ele alır).
 */
export async function runAdversarialTester(state: State, config: MyclConfig): Promise<AdversarialResult> {
  let spec: string;
  try {
    spec = await readFile(currentSpecPath(state), "utf-8");
  } catch {
    return { ran: false, note: "spec yok — düşman testi atlandı" };
  }
  if (backendForRole(config, "main") !== "cli") {
    // API yolu da desteklenir ama düşman-test Write/Bash gerektirir; şimdilik CLI/abonelik yolunda koşar.
    return { ran: false, note: "düşman testi yalnız CLI/abonelik yolunda (Write/Bash gerekir)" };
  }
  emitChatMessage("system", "🧪 Bağımsız düşman testi yazarı — kodu yazan DEĞİL ayrı bir ajan, kodu KIRMAYA çalışan testler yazıp koşuyor…");
  let r: Awaited<ReturnType<typeof runClaudeCli>>;
  try {
    r = await runClaudeCli({
      systemPrompt: ADVERSARIAL_SYSTEM,
      userMessage: `SPEC (acceptance criteria to attack):\n${spec.slice(0, 12000)}\n\nWrite + run adversarial tests now; then emit the JSON verdict.`,
      modelId: config.selected_models.main,
      cwd: state.project_root,
      allowedTools: ["Read", "Write", "Edit", "Bash", "Glob", "Grep"],
      disallowedTools: [...SUBAGENT_SPAWN_TOOLS], // test'i KENDİ yazar/koşar; alt-ajan doğurmasın (kaçış + 200+sn donma)
      timeoutMs: 600_000, // YZLLM 2026-06-12: 10 dk idle (çıktı yoksa) — hung'u kurtar; aktif test yazımı/koşumu çıktı akıtır, ölmez
      // ZAMAN-KAYBI PLANI (YZLLM 2026-07-07): 15dk wall-clock (default 30dk yerine). Düşman-test ana Faz 8 yeşilinde
      // koşan 2. TAM ajan (2026-11-28'den beri düzeltme geçişlerinde değil) → tavanı yarıya indir (güven-sağlamlaştırma korunur, kuyruğu kısaltır). Bayrakla kapatılabilir.
      wallClockMs: 900_000,
      // İTERASYON GATE'LERİ (Faz C): düşman-test ajanı projeye test DOSYASI yazar ve iterasyon
      // içinde koşar → dondurulmuş dosya / yeni dosya / bağımlılık yasakları burada da geçerli.
      gateOverlayPhase: 8,
      // Görünürlük (prompt 57; müfettişle aynı): araç çağrıları akışa + iz kaydına düşer (koşu 54'te paketin nasıl
      // getirildiği kayıtta yoktu).
      observer: (tu) => emitClaudeStream({ sub: "tool_use", tool_name: tu.name, tool_input: tu.input }),
    });
  } catch (e) {
    log.warn("adversarial-test", "çağrı başarısız", e);
    return { ran: false, note: "düşman testi ajanı çalışamadı" };
  }
  if (!r.ok) return { ran: false, note: `düşman testi ajanı hata: ${r.error ?? "?"}` };
  const v = parseAdversarialVerdict(r.text);
  if (!v) return { ran: false, note: "düşman testi verdict'i üretilemedi" };
  if (!v.broke) {
    emitChatMessage("system", "✅ Bağımsız düşman testi: kod saldırı testlerine dayandı — AC ihlali bulunamadı.");
    return { ran: true, broke: false, note: "dayandı" };
  }
  await appendAudit(state.project_root, {
    ts: Date.now(),
    phase: 8,
    event: "adversarial-test-fail",
    caller: "mycl-orchestrator",
    detail: `independent adversarial tester broke ACs: ${v.failures.join(" | ").slice(0, 200)}`,
  });
  emitChatMessage(
    "system",
    "⚠️ Bağımsız düşman testi bir AC ihlali BULDU (kodu yazan ajanın gözden kaçırdığı):\n" +
      v.failures.map((f) => `• ${f}`).join("\n") +
      "\nFaz 9 risk incelemesi + sen bunu ele alın — testler 'geçti' dese de bu durum kapsanmıyor.",
  );
  return { ran: true, broke: true, failures: v.failures, note: "AC ihlali bulundu" };
}
