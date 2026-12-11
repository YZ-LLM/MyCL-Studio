// Prompt 224 (Ümit, 2026-12-11): "ben bulguyu cevaplamak istiyorum. cevabımı koşuma dahil etmelisin." Ekransız sürücüye
// `--human-dir` verilince betiğin cevaplamadığı soru insana taşınır: soru dosyası yazılır, yanıt dosyası beklenir, uymayan yanıt
// gönderilmez. Ortak işlevler geçici klasörde gerçek dosyalarla sınanır; sürücünün bayraksız yolu kaynak metniyle.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkHumanAnswer,
  createHumanWaitClock,
  HUMAN_WAIT_BANNER,
  humanDirInsideProject,
  humanFileStem,
  pickHarnessAnswer,
  waitHumanAnswer,
} from "../harness-answer.mjs";
import { codeText, oneLine } from "./helpers/source-text.js";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "mycl-insan-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const SCOPE_Q = {
  id: "phase9_scope_1f2e",
  question: "Şartname bu korumayı kapsam dışı bırakmış: Transferde bakiye denetimi yok\nEklenmezse: Bakiye eksiye düşebilir.",
  options: ["Ekle", "Ekleme"],
  allow_other: true,
  protected: true,
};
const STRICT_Q = { id: "behavior_consent_9", question: "Değişsin mi?", options: ["Evet, değiştir", "Hayır, dokunma"] };

describe("insan yanıtı klasörü proje içinde olamaz", () => {
  it("proje klasörünün kendisi ya da altı reddedilir; kardeş ve üst klasör kabul", () => {
    expect(humanDirInsideProject("/a/proje", "/a/proje")).toBe(true);
    expect(humanDirInsideProject("/a/proje/.insan", "/a/proje")).toBe(true);
    expect(humanDirInsideProject("/a/proje/..insan", "/a/proje")).toBe(true);
    expect(humanDirInsideProject("/a/insan", "/a/proje")).toBe(false);
    expect(humanDirInsideProject("/a/proje..insan", "/a/proje")).toBe(false);
    expect(humanDirInsideProject("/a", "/a/proje")).toBe(false);
  });
  it("kimlik dosya adında güvenli biçimde", () => {
    expect(humanFileStem("phase9_scope_ab-12")).toBe("phase9_scope_ab-12");
    expect(humanFileStem("a/b c")).toBe("a_b_c");
  });
});

describe("yanıt denetimi (checkHumanAnswer)", () => {
  it("seçenekle birebir aynı yanıt; `echo` satır sonu atılır", () => {
    expect(checkHumanAnswer(STRICT_Q, "Hayır, dokunma\n")).toEqual({ ok: true, answer: "Hayır, dokunma" });
  });
  it("serbest yanıta kapalı soruda seçenek dışı yanıt gönderilmez; neden seçenekleri sayar", () => {
    const c = checkHumanAnswer(STRICT_Q, "hayır");
    expect(c.ok).toBe(false);
    expect(c.ok === false && c.why).toContain('"Evet, değiştir" / "Hayır, dokunma"');
  });
  it("serbest yanıta açık soruda metin aynen gider; boş yanıt gitmez", () => {
    expect(checkHumanAnswer(SCOPE_Q, "Yetersiz bakiyede 400 dön")).toEqual({ ok: true, answer: "Yetersiz bakiyede 400 dön" });
    expect(checkHumanAnswer(SCOPE_Q, "  \n").ok).toBe(false);
  });
  it("nesne seçenekte etiket ya da değer kabul, gönderilen değer (kart da değeri gönderir)", () => {
    const q = { id: "x", options: [{ label: "Devam", value: "continue" }] };
    expect(checkHumanAnswer(q, "Devam")).toEqual({ ok: true, answer: "continue" });
    expect(checkHumanAnswer(q, "continue")).toEqual({ ok: true, answer: "continue" });
  });
});

describe("insana taşıma ve bekleme (waitHumanAnswer)", () => {
  it("soru dosyası yazılır, uymayan yanıt gönderilmez ve görünür hata, doğru yanıt döner, dosyalar answered/ altına", async () => {
    const dir = tmp();
    const logs: string[] = [];
    const p = waitHumanAnswer({ dir, data: STRICT_Q, log: (s: string) => logs.push(s), pollMs: 5 });
    const qPath = join(dir, "behavior_consent_9.question.json");
    const aPath = join(dir, "behavior_consent_9.answer.txt");
    await expect.poll(() => existsSync(qPath)).toBe(true);
    expect(JSON.parse(readFileSync(qPath, "utf-8"))).toEqual({
      id: "behavior_consent_9",
      question: "Değişsin mi?",
      options: ["Evet, değiştir", "Hayır, dokunma"],
      allow_other: false,
      multi_select: false,
      answer_file: aPath,
    });
    expect(logs[0]).toContain(`[insan] ${HUMAN_WAIT_BANNER} id=behavior_consent_9`);
    writeFileSync(aPath, "hayır\n");
    await expect.poll(() => existsSync(join(dir, "behavior_consent_9.answer.rejected.txt"))).toBe(true);
    expect(logs.join("\n")).toContain("[insan] HATA: yanıt GÖNDERİLMEDİ");
    let settled = false;
    void p.then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 30));
    expect(settled).toBe(false); // uymayan yanıttan sonra bekleme sürer
    writeFileSync(aPath, "Hayır, dokunma\n");
    expect(await p).toBe("Hayır, dokunma");
    expect(existsSync(qPath)).toBe(false);
    expect(existsSync(join(dir, "answered", "behavior_consent_9.question.json"))).toBe(true);
    expect(readFileSync(join(dir, "answered", "behavior_consent_9.answer.txt"), "utf-8")).toBe("Hayır, dokunma\n");
  });
  it("serbest yanıt kapsam dışı soruda talimat olarak döner", async () => {
    const dir = tmp();
    const p = waitHumanAnswer({ dir, data: SCOPE_Q, log: () => {}, pollMs: 5 });
    await expect.poll(() => existsSync(join(dir, "phase9_scope_1f2e.question.json"))).toBe(true);
    writeFileSync(join(dir, "phase9_scope_1f2e.answer.txt"), "Ekle ama yalnız transfer ekranında\n");
    expect(await p).toBe("Ekle ama yalnız transfer ekranında");
  });
  it("MyCL soruyu kapatırsa bekleme biter, yanıt yok, soru closed/ altına", async () => {
    const dir = tmp();
    const ac = new AbortController();
    const logs: string[] = [];
    const p = waitHumanAnswer({ dir, data: SCOPE_Q, log: (s: string) => logs.push(s), pollMs: 5, signal: ac.signal });
    await expect.poll(() => existsSync(join(dir, "phase9_scope_1f2e.question.json"))).toBe(true);
    ac.abort("MyCL soruyu kendisi kapattı");
    expect(await p).toBeNull();
    expect(existsSync(join(dir, "closed", "phase9_scope_1f2e.question.json"))).toBe(true);
    expect(logs.join("\n")).toContain("soru kapandı (MyCL soruyu kendisi kapattı)");
  });
});

describe("bekleme saati: insan beklemesi süre sınırından düşülür", () => {
  it("üst üste binen beklemeler bir kez sayılır; açıkken süre akar; hiç başlamazsa 0", () => {
    let t = 0;
    const c = createHumanWaitClock(() => t);
    expect(c.pausedMs()).toBe(0);
    t = 100;
    c.start("a");
    t = 150;
    c.start("b");
    t = 300;
    expect(c.pausedMs()).toBe(200);
    c.end("a");
    t = 400;
    c.end("b");
    expect(c.pending()).toBe(0);
    t = 900;
    expect(c.pausedMs()).toBe(300);
    c.end("yok");
    expect(c.pausedMs()).toBe(300);
  });
});

describe("harness.mjs: bayraklı yol insana taşır, bayraksız yol aynen", () => {
  const h = oneLine(codeText(readFileSync(new URL("../harness.mjs", import.meta.url), "utf-8")));
  it("bayraksız: önerisiz soru bugünkü gibi cevaplanmamışlara ve CEVAPLANMADI satırına; çıktıya yeni alan eklenmez", () => {
    expect(h).toContain('const humanDir = arg("human-dir", "") ? resolve(arg("human-dir", "")) : null;');
    expect(h).toContain(
      "if (pick.answer === null && humanDir) { askHuman(ev.data, q, pick.why); } else if (pick.answer === null) { " +
        "unanswered.push({ id: ev.data.id, question: q, why: pick.why }); " +
        'console.error(`[harness] askq CEVAPLANMADI → "${q}" — ${pick.why}`); }',
    );
    expect(h).toContain("unansweredQuestions: unanswered, ...(humanDir ? { humanAnswers } : {}),");
    // süre sınırı: bayraksız saat hiç başlamaz → pausedMs() 0, koşul bugünküyle aynı
    expect(h).toContain("Date.now() < deadline + humanClock.pausedMs() &&");
    // MyCL'in kapattığı soru yalnız bekleyen insan sorusunu etkiler
    expect(h).toContain('if (ev.kind === "askq_resolved" && humanWaits.has(ev.data?.id)) {');
  });
  it("bayraklı: klasör proje içindeyse koşu başlamaz; yanıt gönderilir ve yazılır", () => {
    expect(h).toContain("if (humanDir && humanDirInsideProject(humanDir, projectDir)) {");
    expect(h).toContain('send("askq_answer", { id: data.id, selected: answer });');
    expect(h).toContain('console.error(`[insan] [harness] askq → "${q}" → "${answer}" (insan yanıtı)`);');
  });
  it("korumalı ve önerisiz soru betikçe cevaplanmaz (insana taşınan budur)", () => {
    expect(pickHarnessAnswer(SCOPE_Q).answer).toBeNull();
    expect(pickHarnessAnswer(STRICT_Q).answer).toBeNull();
  });
});
