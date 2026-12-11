#!/usr/bin/env node
// harness.mjs — headless e2e harness (saha kanıtı, BLOK 1).
//
// Orchestrator'ı (dist/index.js) ALT-PROCESS olarak başlatır, stdin/stdout NDJSON ile
// sürer (Tauri ile AYNI kanal = gerçek black-box), audit.log'dan DÜRÜST verdict üretir
// (PASS/PARTIAL/FAIL) + exit code (0/2/1). GUI gerekmez.
//
// GERÇEK claude kullanır (config + abonelik/API gerekir) → maliyetli/yavaş; periyodik
// KANIT koşusu için. `npm run check`'e KOYULMAZ (orada mock e2e + verdict birim testi var).
//
// Kullanım:
//   npm run build && node harness.mjs --project-dir /tmp/mycl-proof --intent "Basit bir TODO API'si"
//   (veya: npm run e2e -- --project-dir <dir> --intent "<metin>" [--timeout-ms N])
//   --human-dir <klasör> (prompt 224, isteğe bağlı): betiğin cevaplamadığı soru (önerisiz ya da yalnız kullanıcının cevaplayacağı)
//   insana taşınır: `<klasör>/<kimlik>.question.json` yazılır, `<kimlik>.answer.txt` beklenir, yanıt aynı koşuya gönderilir
//   (ayrıntı harness-answer.mjs). Klasör proje klasörünün içinde olamaz. Bekleme süresi süre sınırından düşülür. Bayrak yoksa
//   davranış ve çıktı aynen.

import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { computeVerdict, eventsSince, featureVerificationGaps } from "./dist/harness-verdict.js";
import { assessPhase16Verification } from "./dist/playwright-setup.js";
import { createHumanWaitClock, humanDirInsideProject, pickHarnessAnswer, waitHumanAnswer } from "./harness-answer.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
}

const projectDir = resolve(arg("project-dir", ""));
const intent = arg("intent", "");
const timeoutMs = Number(arg("timeout-ms", "1800000")); // 30 dk varsayılan
if (!arg("project-dir", "") || !intent) {
  console.error('Kullanım: node harness.mjs --project-dir <dir> --intent "<metin>" [--timeout-ms N]');
  process.exit(3);
}

// Prompt 224: insan yanıtı klasörü (verilmezse null; bütün yeni yollar kapalı).
const humanDir = arg("human-dir", "") ? resolve(arg("human-dir", "")) : null;
if (process.argv.includes("--human-dir") && !humanDir) {
  console.error("--human-dir bir klasör ister");
  process.exit(3);
}
if (humanDir && humanDirInsideProject(humanDir, projectDir)) {
  console.error(`--human-dir proje klasörünün içinde olamaz (MyCL projenin dosyalarını tarar): ${humanDir}`);
  process.exit(3);
}

const entry = join(HERE, "dist", "index.js");
if (!existsSync(entry)) {
  console.error(`dist/index.js yok — önce 'npm run build'. Aranan: ${entry}`);
  process.exit(3);
}

await mkdir(projectDir, { recursive: true });
const auditPath = join(projectDir, ".mycl", "audit.log");

async function readAudit() {
  try {
    const raw = await readFile(auditPath, "utf-8");
    return raw
      .split("\n")
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

const child = spawn("node", [entry], { cwd: HERE, stdio: ["pipe", "pipe", "inherit"] });
const send = (kind, data) => child.stdin.write(`${JSON.stringify({ kind, data })}\n`);

const answered = new Set();
// Uygulamanın kendi akış sonu hükmü (prompt 48): özet ve `pipeline_end` aynı girdiden beslenir; harness da onu esas alır.
let pipelineEnd = null;
// Betiğin bilerek CEVAPLAMADIĞI sorular (insan kararı). Koşu sonunda raporlanır: takılmanın nedeni görünür olsun.
const unanswered = [];
// Prompt 224: insana taşınan sorular (yalnız --human-dir ile). Bekleme süresi süre sınırından düşülür (bayraksız 0).
const humanClock = createHumanWaitClock();
const humanWaits = new Map(); // kimlik → { ac, q }
const humanAnswers = [];
let humanRunEnded = false; // koşu biterken kapanan bekleme cevaplanmamışlara yazılır, burada ikinci kez sayılmaz
function askHuman(data, q, why) {
  const ac = new AbortController();
  humanWaits.set(data.id, { ac, q });
  humanClock.start(data.id);
  console.error(`[insan] [harness] askq insana taşındı (${why}) id=${data.id}`);
  waitHumanAnswer({ dir: humanDir, data, signal: ac.signal })
    .then((answer) => {
      if (answer === null) {
        if (!humanRunEnded) humanAnswers.push({ id: data.id, question: q, answer: null, why: String(ac.signal.reason) });
        return;
      }
      console.error(`[insan] [harness] askq → "${q}" → "${answer}" (insan yanıtı)`);
      send("askq_answer", { id: data.id, selected: answer });
      humanAnswers.push({ id: data.id, question: q, answer });
    })
    .catch((e) => {
      console.error(`[insan] [harness] HATA: insan yanıtı beklenemedi, soru cevaplanmadı: ${e?.message ?? e}`);
      unanswered.push({ id: data.id, question: q, why: `insan yanıtı beklenemedi: ${e?.message ?? e}` });
    })
    .finally(() => {
      humanWaits.delete(data.id);
      humanClock.end(data.id);
    });
}
// Çocuk süreç biterse bekleyen insan soruları kapanır (koşu sonsuza dek beklemesin).
child.on("exit", () => {
  for (const { ac } of humanWaits.values()) ac.abort("MyCL süreci bitti");
});
const rl = createInterface({ input: child.stdout });
rl.on("line", (line) => {
  const t = line.trim();
  if (!t) return;
  let ev;
  try {
    ev = JSON.parse(t);
  } catch {
    return;
  }
  if (ev.kind === "pipeline_end" && ev.data?.verdict) {
    pipelineEnd = ev.data;
    return;
  }
  // Prompt 224: MyCL soruyu kendisi kapattıysa (durdurma) insan beklemesi biter. Bekleyen insan sorusu yoksa hiçbir şey olmaz.
  if (ev.kind === "askq_resolved" && humanWaits.has(ev.data?.id)) {
    humanWaits.get(ev.data.id).ac.abort("MyCL soruyu kendisi kapattı");
    return;
  }
  if (ev.kind === "askq" && ev.data?.id && !answered.has(ev.data.id)) {
    answered.add(ev.data.id);
    const q = String(ev.data.question ?? "").slice(0, 110);
    const pick = pickHarnessAnswer(ev.data);
    if (pick.answer === null && humanDir) {
      askHuman(ev.data, q, pick.why);
    } else if (pick.answer === null) {
      unanswered.push({ id: ev.data.id, question: q, why: pick.why });
      console.error(`[harness] askq CEVAPLANMADI → "${q}" — ${pick.why}`);
    } else {
      console.error(`[harness] askq → "${q}" → "${pick.answer}"`);
      send("askq_answer", { id: ev.data.id, selected: pick.answer });
    }
  } else if (ev.kind === "chat_message" && ev.data?.role === "error") {
    console.error(`[harness] ERROR: ${String(ev.data.text ?? "").slice(0, 200)}`);
  }
});

// Boot bekle → oto-cevap aç → projeyi aç → intent gönder.
await new Promise((r) => setTimeout(r, 1000));
if (humanDir) console.error(`[insan] [harness] insan yanıtı klasörü: ${humanDir} — betiğin cevaplamadığı sorular buraya yazılır`);
send("set_auto_answer", { enabled: true });
send("open_project", { path: projectDir });
await new Promise((r) => setTimeout(r, 600));
send("user_message", { text: intent });

// Uygulamanın `pipeline_end` hükmüne (ya da deadline'a) kadar bekle. 2026-11-28 (prompt 48): eskiden phase-17-complete
// görülünce çıkılıyordu; akış sonundaki gerçek uygulama doğrulaması (özetten ve hükümden önce koşar) hiç bitmeyebiliyor
// ve harness o koşuya uygulamanın hükmünden farklı bir sonuç verebiliyordu.
const deadline = Date.now() + timeoutMs;
let completed = false;
let completedAt = 0;
let humanPausedAtCompleted = 0; // prompt 224: akış sonu payından da insan beklemesi düşülür
// Faz 17 bittikten sonra akış sonu işleri (gerçek uygulama doğrulaması ~1-3 dk) için pay; pipeline_end hiç gelmezse
// (özet üretimi patladı) sonsuz beklenmez.
const END_GRACE_MS = 10 * 60_000;
// Prompt 224: insan yanıtı beklenen süre iki sınırdan da düşülür (bayraksız humanClock.pausedMs() hep 0 → koşul aynen).
while (
  Date.now() < deadline + humanClock.pausedMs() &&
  !pipelineEnd &&
  !(completedAt && Date.now() - completedAt - (humanClock.pausedMs() - humanPausedAtCompleted) > END_GRACE_MS)
) {
  await new Promise((r) => setTimeout(r, 2000));
  completed = (await readAudit()).some(
    (e) => e.event === "phase-17-complete" || e.event === "phase-20-complete",
  );
  if (completed && !completedAt) {
    completedAt = Date.now();
    humanPausedAtCompleted = humanClock.pausedMs();
  }
}
// Prompt 224: koşu biterken hâlâ insan yanıtı bekleyen soru cevaplanmamış sayılır (görünür).
humanRunEnded = true;
for (const [id, { ac, q }] of humanWaits) {
  ac.abort("koşu bitti");
  unanswered.push({ id, question: q, why: "insan yanıtı gelmeden koşu bitti" });
  console.error(`[insan] [harness] insan yanıtı gelmeden koşu bitti: id=${id}`);
}

const events = await readAudit();
// Yedek hesap (pipeline_end gelmediyse): uygulamanın kullandığı AYNI boşluk kuralıyla (featureVerificationGaps).
const v16 = await assessPhase16Verification(projectDir).catch(() => undefined);
// Prompt 110: arayüzsüz türde eksik entegrasyon testi kuralı proje türünü ister (uygulamayla aynı girdi: durum dosyası).
// Prompt 220 E: hüküm ayrıntısı ürünle aynı pencereden — yalnız süren istek (`iteration_started_at`); sürdürülen projede
// önceki isteğin düşüşü bu isteğin hükmüne karışmasın. Başlangıç okunamazsa bütün kayıt (bugünkü yol, görünür satır).
let projectType;
let iterationStartedAt = 0;
try {
  const st = JSON.parse(await readFile(join(projectDir, ".mycl", "state.json"), "utf-8"));
  projectType = st.project_type;
  iterationStartedAt = Number(st.iteration_started_at ?? 0) || 0;
} catch (e) {
  console.error(`[harness] state.json okunamadı — proje türü yok, entegrasyon testi kuralı uygulanmadı: ${e?.message ?? e}`);
}
if (iterationStartedAt <= 0) console.error("[harness] istek başlangıcı (iteration_started_at) yok — hüküm bütün kayıttan hesaplandı");
const iterEvents = eventsSince(events, iterationStartedAt);
const local = computeVerdict(iterEvents, { verificationGaps: featureVerificationGaps(iterEvents, v16), projectType });
const EXIT = { PASS: 0, PARTIAL: 2, FAIL: 1 };
const verdict = pipelineEnd
  ? { ...local, verdict: pipelineEnd.verdict, exitCode: EXIT[pipelineEnd.verdict] ?? 1, source: "pipeline_end" }
  : { ...local, source: "harness" };
try {
  send("shutdown");
} catch {
  /* zaten kapandı */
}
try {
  child.kill("SIGTERM");
} catch {
  /* zaten bitti */
}

console.log(
  JSON.stringify(
    {
      ...verdict,
      timedOut: !pipelineEnd,
      completed,
      auditEvents: events.length,
      unansweredQuestions: unanswered,
      ...(humanDir ? { humanAnswers } : {}),
    },
    null,
    2,
  ),
);
process.exit(verdict.exitCode);
