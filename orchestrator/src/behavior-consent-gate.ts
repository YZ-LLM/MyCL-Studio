// behavior-consent-gate — Faz 8 KURULMADAN ÖNCE çalışan orkestratör kapısı. YZLLM 2026-07-03.
//
// Sözleşme: MyCL var olan bir davranışı DEĞİŞTİRMEDEN ÖNCE kullanıcıya kısa/net, TEK TEK (sıralı)
// sorar. EVET → değişiklik + `.feature`+test+kod BİRLİKTE güncellenir (bayat artefakt yok). HAYIR →
// o davranışın dosyalarına dokunulmaz, davranış olduğu gibi kalır, iterasyonun gerisi sürer.
//
// Tasarım (correct-by-construction): kapı değişiklik kümesini Faz 8 başında TAZE hesaplar
// (behavior-consent.ts, deterministik spec farkı) → soru her Write'tan önce sorulur. Kararlar diske
// yazılır (.mycl/behavior-consent.jsonl); kapı her Faz 8 kuruluşunda notu bu kayıtlardan yeniden üretir
// → retry / sidebar yeniden-koş onay bağlamını KAYBETMEZ (mahkeme bulgusu #5). İmza içerikten türediğinden
// spec değişince imza değişir → recall eşleşmez → taze sorar (bulgu #7 doğal çözüm).
//
// Kuplaj: index.ts/handleAskqAnswer bir `behavior_consent_*` cevabını resolveConsentAnswer'a yollar
// (2 satır); kapının kendi bellekteki çözücü haritası sıralı bekleme sağlar (kalıcı kaynak consent.jsonl).

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import type { MyclConfig } from "./config.js";
import type { State } from "./types.js";
import { requestIdentityOf } from "./resume-decision.js";
import { emitAskq, emitChatMessage } from "./ipc.js";
import { translate } from "./translator.js";
import { save as saveState } from "./state.js";
import { currentSpecPath } from "./devs-paths.js";
import { readAuditLogTail } from "./audit.js";
import {
  computeBehaviorChangeSet,
  appendBehaviorConsent,
  impactConsentSig,
  readBehaviorConsent,
  latestConsentFor,
  MAX_CONSENT_ASKS,
  type BehaviorChange,
  type BehaviorConsentRecord,
  type ConsentDecision,
} from "./behavior-consent.js";

// Sabit askq etiketleri (handleAskqAnswer id-öneki ile eşler, etiketle DEĞİL → yeniden-ifade güvenli).
const CHANGE_YES = "Evet, değiştir";
const CONSENT_NO = "Hayır, dokunma";
const REUSE_YES = "Evet, aynısı";
const REUSE_NO = "Hayır, yeniden karar ver";
const CB_ALL = "Hepsini onayla, devam et";
const CB_STOP = "Dur, spec'i gözden geçireceğim";

const CONSENT_ID_PREFIX = "behavior_consent_";

// Kapı Faz 8 dağıtım akışından cevabı BEKLER (await). handleAskqAnswer id ile bu haritadaki çözücüyü
// tetikler → sıralı tek-tek döngü ilerler. Bellekte (persist YOK; kalıcı karar kaynağı consent.jsonl).
const pendingConsent = new Map<string, (sel: string) => void>();

function emitConsentAskq(question: string, options: string[]): Promise<string> {
  const id = `${CONSENT_ID_PREFIX}${randomUUID()}`;
  return new Promise<string>((resolve) => {
    pendingConsent.set(id, resolve);
    // sensitive: oto-cevap YOK — davranış değişikliği HER ZAMAN kullanıcıya sorulur (Faz 6 gibi).
    // Bu yüzden autoAnswerPick'e uğramaz; doğrudan emitAskq.
    emitAskq({ id, question, options });
  });
}

/**
 * Prompt 233: proje kuralları dosyasının iki sorusu (ilk yazımın kaydı, plandaki yeni kütüphanenin kurallara eklenmesi) bu
 * kapının var olan soru yolundan sorulur: oto-cevap yok, cevap aynı `behavior_consent_*` yönlendirmesiyle gelir. Yeni soru türü
 * yok.
 */
export function askConsentChoice(question: string, options: string[]): Promise<string> {
  return emitConsentAskq(question, options);
}

/** index.ts/handleAskqAnswer bir behavior_consent_* cevabını buraya yollar. İşlendiyse true. */
export function resolveConsentAnswer(id: string, selected: string): boolean {
  const resolve = pendingConsent.get(id);
  if (!resolve) return false;
  pendingConsent.delete(id);
  resolve(selected);
  return true;
}

export function isConsentAskqId(id: string): boolean {
  return id.startsWith(CONSENT_ID_PREFIX);
}

export async function trText(config: MyclConfig, en: string): Promise<string> {
  if (!en.trim()) return en;
  try {
    return (await translate(config, en, "en-to-tr")).text;
  } catch {
    return en; // çeviri başarısızsa İngilizce göster: soru yine GÖRÜNÜR (KATI#4 — sessiz kayıp değil)
  }
}

async function askOneBehavior(
  state: State,
  config: MyclConfig,
  ch: BehaviorChange,
): Promise<ConsentDecision> {
  const iter = state.iteration_count ?? 1;
  const recall = latestConsentFor(await readBehaviorConsent(state.project_root), ch.sig);
  // Aynı iterasyonda zaten karar verildiyse (Faz 8 yeniden koşuldu) → sessiz yeniden-kullan (idempotent). Prompt 232: kuyruğa
  // dönüp yeniden başlayan aynı işin önceki denemesinde verilen karar da bu isteğindir.
  if (recall && sameRequestRecord(recall, iter, requestIdentityOf(state).taskId)) return recall.decision;

  const priorTr = await trText(config, ch.priorStatement);


  // Kademe 2: aynı davranış değişikliği FARKLI bir iterasyonda daha önce de sorulmuş → hafif onay.
  // (Nadir — imza değiştikçe eşleşmez; ama birebir tekrarda kullanıcıyı yormamak için.) Asla sessiz-oto değil.
  if (recall) {
    const label = recall.decision === "yes" ? "değiştir" : "dokunma";
    emitChatMessage(
      "assistant",
      `Bu davranış daha önce de değişmişti — geçen sefer **${label}** demiştin: ${priorTr}`,
    );
    const sel = await emitConsentAskq("Aynı kararı kullanayım mı?", [REUSE_YES, REUSE_NO]);
    if (sel === REUSE_YES) return recall.decision;
    // Hayır → taze karara düş.
  }

  // Kademe 1: taze soru.
  const newTr = await trText(config, ch.newStatement ?? "");
  const q =
    "Var olan bir davranışı **değiştirmek** üzereyim:\n\n" +
    `• Şu an: ${priorTr}\n• Olacak: ${newTr}\n\nBu değişikliği yapayım mı?`;
  return (await emitConsentAskq(q, [CHANGE_YES, CONSENT_NO])) === CHANGE_YES ? "yes" : "no";
}

// ── Prompt 174 B: eski test beklentisi değişikliği sorusu ──
const OLD_TEST_YES = "Evet, davranış değişsin";
const OLD_TEST_NO = "Hayır, eski davranış kalsın";

/** Eski test beklentisi değişikliği sorusunun bir dosyası. */
export interface OldTestChangeQuestion {
  file: string;
  oldExpectation: string;
  newBehavior: string;
  approvedLoss: readonly string[];
}

/**
 * Kapı düzelticisi "eski beklenti bu isteğin değişikliğiyle geçersiz" dediğinde (yapılandırılmış bildirim) sorulur: eski beklenti,
 * yeni davranış, iki seçenek. Karar `behavior-consent.jsonl`'e `old-test-change` kapsamıyla yazılır (akış sonu emniyeti okur).
 * Tek dosyalık biçim; `askOldTestChangesConsent` ile aynı yoldur.
 */
export async function askOldTestChangeConsent(state: State, config: MyclConfig, q: OldTestChangeQuestion): Promise<ConsentDecision> {
  return (await askOldTestChangesConsent(state, config, [q])).get(q.file) ?? "no";
}

/**
 * Prompt 286 (deneme 308: aynı karar için dört ayrı soru): aynı anda değişen bütün eski test dosyaları için TEK soru (etkilenen
 * dosyalar ve her birinin eski beklentisi listelenir); karar her dosyaya ayrı kayıt olarak yazılır. Bu istekte aynı dosya
 * zaten sorulduysa (prompt 281: aynı eski beklenti; prompt 287: ya da kayıpları önceki sorunun kayıplarıyla kesişiyor) o dosya
 * sorulmaz, önceki karar yeni kayıplar için de kayda yazılır.
 */
export async function askOldTestChangesConsent(
  state: State,
  config: MyclConfig,
  qs: readonly OldTestChangeQuestion[],
): Promise<Map<string, ConsentDecision>> {
  const taskId = requestIdentityOf(state).taskId; // prompt 232: aynı işin sonraki denemesi bu kararı kullanır
  const records = await readBehaviorConsent(state.project_root).catch(() => [] as BehaviorConsentRecord[]);
  const out = new Map<string, ConsentDecision>();
  const ask: OldTestChangeQuestion[] = [];
  for (const q of qs) {
    // Prompt 281 (deneme 300) + 287 (deneme 309: aynı dosya bir dakika arayla iki kez soruldu, ajan beklentiyi başka sözcüklerle
    // anlattı): aynı dosyanın AYNI değişikliği bu istekte zaten sorulduysa soru yinelenmez; önceki karar yeni kayıplara da yazılır.
    // Aynı değişiklik: eski beklenti metni aynı YA DA kayıpların en az biri önceki sorunun kayıplarındandır (aynı taban satırı). İnceleme
    // bulgusu: yalnız dosyaya bakmak, bir beklentiye verilen "evet"i aynı dosyadaki ilgisiz başka bir beklentiye sorusuz taşıyordu.
    // Kesişim yalnız beklenti taşıyan satırlarla sayılır (`expect`/`assert`); `});` ya da `page.goto` gibi ortak satırlar ilgisiz
    // bir beklentiyi aynı değişiklik yapmaz (inceleme bulgusu).
    const ids = new Set(q.approvedLoss.map(oldTestLossId).filter(isExpectationLossId));
    const prior = records
      .filter(
        (r) =>
          r.sig === `old-test:${q.file}` &&
          sameRequestRecord(r, state.iteration_count ?? 1, taskId) &&
          (r.priorStatement === q.oldExpectation.slice(0, 500) || (r.approvedLoss ?? []).some((u) => ids.has(oldTestLossId(u)))),
      )
      .pop();
    if (!prior) {
      ask.push(q);
      continue;
    }
    out.set(q.file, prior.decision);
    emitChatMessage("system", `ℹ️ ${q.file}: bu dosyanın aynı eski test değişikliği bu istekte zaten soruldu ("${prior.decision === "yes" ? OLD_TEST_YES : OLD_TEST_NO}"); karar yinelendi, yeniden sorulmadı.`);
  }
  if (ask.length > 0) {
    const tr = await Promise.all(ask.map((q) => Promise.all([trText(config, q.oldExpectation), trText(config, q.newBehavior)])));
    const question =
      ask.length === 1
        ? `Bu istekten önce var olan bir testin beklentisi değişmek üzere (\`${ask[0]!.file}\`):\n\n` +
          `• Eski beklenti: ${tr[0]![0]}\n• Yeni davranış: ${tr[0]![1]}\n\nVar olan davranış değişsin mi?`
        : `Bu istekten önce var olan ${ask.length} testin beklentisi değişmek üzere:\n\n` +
          ask.map((q, i) => `• \`${q.file}\`\n  Eski beklenti: ${tr[i]![0]}\n  Yeni davranış: ${tr[i]![1]}`).join("\n") +
          "\n\nVar olan davranış bu testlerin hepsinde değişsin mi?";
    const d: ConsentDecision = (await emitConsentAskq(question, [OLD_TEST_YES, OLD_TEST_NO])) === OLD_TEST_YES ? "yes" : "no";
    for (const q of ask) out.set(q.file, d);
  }
  for (const q of qs) {
    await appendBehaviorConsent(state.project_root, {
      ts: Date.now(),
      iteration: state.iteration_count ?? 1,
      sig: `old-test:${q.file}`,
      decision: out.get(q.file)!,
      scope: "old-test-change",
      priorStatement: q.oldExpectation.slice(0, 500),
      featureFiles: [],
      testFiles: [q.file],
      approvedLoss: [...q.approvedLoss],
      ...(taskId ? { taskId } : {}),
    });
  }
  return out;
}

/**
 * Prompt 174 B: bu yinelemede onaylı eski test beklenti kayıpları, dosya başına (yalnız `old-test-change` kayıtları: eski test
 * sorusunun kararları ve Faz 9 gerileme merceğinin "şartname istiyor" hükmü). Faz 4 davranış onayı kayıtları sayılmaz: onların
 * `testFiles` alanı doldurulmaz, bir dosyaya bağlanamazlar. "Hayır" yalnız sorulduğu kayıpları geri çeker (o kayıplarda son karar
 * geçerli).
 * Okuma düşerse boş (onaysız sayılır: güvenli taraf).
 */
/**
 * Prompt 209: eski biçimli onay kaydı (`silinen parça ⟵ taban satırı`) taban satırı kimliğine çevrilir; yeni biçimde işaret yok.
 * Eski biçimde bir satır birkaç kayıt taşıyabildiği için o satır geçiş anında süren istekte birden çok kez onaylı sayılabilir.
 */
function oldTestLossId(u: string): string {
  const k = u.indexOf(" ⟵ ");
  return k >= 0 ? u.slice(k + 3) : u;
}

export async function approvedOldTestLosses(
  state: Pick<State, "project_root" | "iteration_count" | "iteration_started_at" | "request_identity">,
  scope: "old-test-change" | "rule-suppression" = "old-test-change",
): Promise<Map<string, string[]>> {
  const iter = state.iteration_count ?? 1;
  const taskId = requestIdentityOf(state).taskId; // prompt 232: aynı işin önceki denemelerinin onayları da bu isteğindir
  const records = await readBehaviorConsent(state.project_root).catch(() => [] as BehaviorConsentRecord[]);
  // Çoklu küme: aynı kayıp iki kez onaylanabilir (aynı satırın iki kopyası); "hayır" her biri için bir kopya geri çeker.
  // Prompt 175: aynı kurallarla kural susturma onayları (`rule-suppression` kapsamı, onaylı işaret kimlikleri).
  const out = new Map<string, string[]>();
  const id = (u: string): string => (scope === "old-test-change" ? oldTestLossId(u) : u);
  for (const r of records) {
    if (!sameRequestRecord(r, iter, taskId) || r.scope !== scope) continue;
    for (const f of r.testFiles) {
      const list = out.get(f) ?? [];
      // "hayır" yalnız sorulduğu kayıpları geri çeker (aynı dosyadaki önceki başka onaylar kalır); kayıpsız eski kayıt dosyanın
      // bütün onayını kaldırır (güvenli taraf).
      if (r.decision !== "yes") {
        if (!r.approvedLoss) list.length = 0;
        else
          for (const u of r.approvedLoss.map(id)) {
            const k = list.indexOf(u);
            if (k >= 0) list.splice(k, 1);
          }
      } else list.push(...(r.approvedLoss ?? []).map(id));
      out.set(f, list);
    }
  }
  return out;
}

const SUPPRESSION_YES = "Evet, yanlış alarm say";
const SUPPRESSION_NO = "Hayır, düzelt";

/**
 * Prompt 175: kapı düzelticisi bir güvenlik bulgusunun yanlış alarm olduğunu yapılandırılmış bildirimle söyleyip susturma işareti
 * bıraktığında sorulur: kural, dosya ve satır, gerekçe. Karar `behavior-consent.jsonl`'e `rule-suppression` kapsamıyla yazılır
 * ("evet" → işaret onaylı, akış sonu emniyeti saymaz). Lint ve
 * tip işaretleri için çağrılmaz (onay yolu yok).
 */
export async function askRuleSuppressionConsent(
  config: MyclConfig,
  q: { file: string; rule: string; markers: readonly { line: number; text: string }[]; reason: string },
): Promise<ConsentDecision> {
  const reasonTr = await trText(config, q.reason);
  const where = q.markers.map((m) => `satır ${m.line}: \`${m.text}\``).join("\n• ");
  const question =
    `Kapı düzeltmesi bir güvenlik bulgusunu yanlış alarm sayıp susturmak istiyor (\`${q.file}\`).\n\nKural: \`${q.rule}\`\n• ${where}\n\n` +
    `Düzelticinin gerekçesi: ${reasonTr}\n\nBu bulgu yanlış alarm sayılsın mı?`;
  return (await emitConsentAskq(question, [SUPPRESSION_YES, SUPPRESSION_NO])) === SUPPRESSION_YES ? "yes" : "no";
}

/**
 * Prompt 175: güvenlik işaretinin "evet" onayını `rule-suppression` kapsamıyla yazar. Yalnız değişiklik KALDIĞINDA çağrılır
 * (bütün sorular "evet"); "hayır" için kayıt yok — yoksa aynı kimlikli eski bir "evet"i geri çekerdi, geri alınan
 * değişikliğin "evet"i de sonraki denemede işaretin kendiliğinden onaylı sayılmasına yol açardı.
 */
export async function recordRuleSuppressionApproval(state: State, a: { file: string; reason: string; keys: readonly string[] }): Promise<void> {
  const taskId = requestIdentityOf(state).taskId; // prompt 232
  await appendBehaviorConsent(state.project_root, {
    ts: Date.now(),
    iteration: state.iteration_count ?? 1,
    sig: `rule-suppression:${a.file}`,
    decision: "yes",
    scope: "rule-suppression",
    priorStatement: a.reason.slice(0, 500),
    featureFiles: [],
    testFiles: [a.file],
    approvedLoss: [...a.keys],
    ...(taskId ? { taskId } : {}),
  });
}

// ── Prompt 178 (Ümit'in isteği): Faz 3 etki sorusu ──
export const IMPACT_CONTINUE = "Devam et, bu değişiklikleri kabul ediyorum";
export const IMPACT_REVISE = "İsteği değiştireceğim";
export const IMPACT_CANCEL = "Vazgeç";
export type ImpactDecision = "continue" | "revise" | "cancel";

/**
 * SAF (prompt 287, deneme 309: her satırda aynı altı sayfa etiketi): önceki ölçütün birimi, ölçütün kendisinin değil yazıldığı
 * isteğin bütün birimleridir; birden çok birim varsa ölçütün hangisine ait olduğu bilinmez ve etiket gösterilmez.
 */
export function singleUnitTag(unit: string | undefined): string {
  return unit && !unit.includes(",") ? ` [${unit}]` : "";
}

/** SAF (prompt 287): kayıp kimliği bir beklenti satırı mı (`expect`, `assert` sözcüğü; test kütüphanelerinin ortak adı). */
export function isExpectationLossId(id: string): boolean {
  return /(?<![\w$])(?:expect|assert\w*)(?![\w$])/i.test(id);
}

/**
 * Faz 3 ile Faz 4 arasında: bozulacak ve istenmeden değişecek var olan davranışlar metinleri, nedenleri ve dolaylı etkilenen
 * birimlerle gösterilir; üç sabit seçenek. Davranış onayı sorularının yolu (otomatik cevap YOK).
 */
export async function askImpactDecision(
  config: MyclConfig,
  q: {
    items: ReadonlyArray<{ effect: string; statement: string; why: string; unit?: string }>;
    indirectUnits: readonly string[] | null;
  },
): Promise<ImpactDecision> {
  const lines = await Promise.all(
    q.items.map(
      async (i) =>
        `• ${i.effect === "breaks" ? "Bozulacak" : "İstemediğin bir değişiklik"}${singleUnitTag(i.unit)}: ` +
        `${await trText(config, i.statement)}\n  Neden: ${await trText(config, i.why)}`,
    ),
  );
  const indirect =
    q.indirectUnits === null
      ? "\n\nDolaylı etkilenenler: bağımlılar hesaplanamadı."
      : q.indirectUnits.length > 0
        ? `\n\nDolaylı etkilenen birimler: ${q.indirectUnits.join(", ")}`
        : "";
  const question =
    "Bu istek projede **var olan** davranışları bozuyor ya da senin istemediğin biçimde değiştiriyor:\n\n" +
    lines.join("\n") +
    indirect +
    "\n\nKod yazılmadan önce soruyorum: bu istekle devam edeyim mi?";
  const sel = await emitConsentAskq(question, [IMPACT_CONTINUE, IMPACT_REVISE, IMPACT_CANCEL]);
  return sel === IMPACT_CONTINUE ? "continue" : sel === IMPACT_REVISE ? "revise" : "cancel";
}

/**
 * Prompt 178: "Devam et" kararı — her soru maddesi için `impact-analysis` kapsamıyla, önceki ölçütün imzası ve metniyle. Faz 8
 * öncesi kapı aynı yinelemede aynı önceki ölçütü yeniden sormaz; aynı iş (kuyruk) yeniden koşunca Faz 3 de sormaz.
 */
export async function recordImpactApprovals(
  state: Pick<State, "project_root" | "iteration_count">,
  items: ReadonlyArray<{ sig: string; statement: string }>,
  taskId: string | undefined,
): Promise<void> {
  for (const i of items) {
    await appendBehaviorConsent(state.project_root, {
      ts: Date.now(),
      iteration: state.iteration_count ?? 1,
      sig: impactConsentSig(i.sig),
      decision: "yes",
      scope: "impact-analysis",
      priorStatement: i.statement.slice(0, 500),
      featureFiles: [],
      testFiles: [],
      ...(taskId ? { taskId } : {}),
    });
  }
}

/**
 * SAF (prompt 178): soru maddelerinin hepsine daha önce "Devam et" denmiş mi — aynı yinelemede ya da aynı kuyruk işinin önceki
 * denemesinde (doğrulaması düşüp kuyruğa geri konan iş). Bir madde bile kararsızsa soru yeniden sorulur.
 */
export function impactAlreadyApproved(
  records: readonly BehaviorConsentRecord[],
  items: ReadonlyArray<{ sig: string }>,
  iteration: number,
  taskId: string | undefined,
): boolean {
  if (items.length === 0) return false;
  return items.every((i) => {
    const r = latestConsentFor([...records], impactConsentSig(i.sig));
    return r !== null && r.scope === "impact-analysis" && r.decision === "yes" && sameRequestRecord(r, iteration, taskId);
  });
}

/**
 * SAF (prompt 232): onay kaydı bu isteğin mi — aynı yineleme ya da aynı kuyruk işinin önceki denemesi. Kural prompt 178'in Faz 3
 * etki kararınınkidir; artık eski test, kural susturma ve davranış onayları da aynı kuralla okunur (kuyruğa dönüp yeniden başlayan
 * iş aynı istektir; yineleme sayısı denemede artar). `taskId` yoksa (kuyruk dışı akış) bugünkü gibi yalnız aynı yineleme.
 */
export function sameRequestRecord(
  r: Pick<BehaviorConsentRecord, "iteration" | "taskId">,
  iteration: number,
  taskId: string | undefined,
): boolean {
  return r.iteration === iteration || (taskId !== undefined && r.taskId === taskId);
}

/** Faz 8 codegen ajanına (İngilizce çalışır) enjekte edilecek onay talimatı bloğu. */
function buildConsentNote(yes: BehaviorChange[], no: BehaviorChange[]): string {
  let s = "";
  if (yes.length > 0) {
    s +=
      "\n\n---\n## APPROVED behavior changes (the user explicitly consented)\n" +
      "For EACH item below, update its `.feature` scenario, its test AND the code TOGETHER in this " +
      "iteration — leave NO stale artifact (no lying doc/test):\n";
    for (const c of yes) {
      s += `- CHANGE — from: ${c.priorStatement} — to: ${c.newStatement ?? "(see spec)"}\n`;
    }
  }
  if (no.length > 0) {
    s +=
      "\n\n---\n## REFUSED behavior changes (the user said NO)\n" +
      "Do NOT modify the behavior, code, test, or `.feature` of the following. Keep them EXACTLY as " +
      "they are RIGHT NOW, even if the spec seems to ask otherwise. Build the rest of the iteration " +
      "around them:\n";
    for (const c of no) s += `- KEEP AS-IS: ${c.priorStatement}\n`;
  }
  return s;
}

// ── Layer C: onaylı davranış değişikliği ama .feature güncellenmedi mi (bayat artefakt riski) ──

/**
 * SAF: bu iterasyonda EN AZ BİR davranış değişikliği ONAYLANDI ("yes") ama HİÇ `.feature` yazılmadı/güncellenmedi
 * (bddWriteCount===0) → onaylı davranışlar için yaşayan dokümantasyon koddan geri kalmış olabilir. Kaba ama
 * güvenli (yanlış-poz: yes-var/feature-yok nadir + zararsız görünür bayrak). Bloke DEĞİL — Faz 9 sinyali.
 */
export function detectStaleConsentedArtifacts(
  records: BehaviorConsentRecord[],
  iteration: number,
  bddWriteCount: number,
): string[] {
  if (bddWriteCount > 0) return [];
  // Prompt 174 B: eski test sorusunun ve gerileme merceğinin kayıtları (`old-test-change`) davranış onayı değildir; prompt 175'in
  // kural susturma onayları (`rule-suppression`) da.
  return records
    // Prompt 178: Faz 3 etki kararı (`impact-analysis`) da sayılmaz; o ölçütün Faz 8 kararı kendi `behavior-consent` kaydıyla gelir.
    .filter(
      (r) =>
        r.iteration === iteration &&
        r.decision === "yes" &&
        r.scope !== "old-test-change" &&
        r.scope !== "rule-suppression" &&
        r.scope !== "impact-analysis",
    )
    .map((r) => r.priorStatement);
}

/** I/O: consent.jsonl + bu iterasyonun audit'lerinden bayat-artefakt sinyalini hesapla (Faz 9 çağırır). */
export async function checkConsentStaleArtifacts(state: State): Promise<string[]> {
  const iter = state.iteration_count ?? 1;
  const iterStart = state.iteration_started_at ?? 0;
  const [records, audit] = await Promise.all([
    readBehaviorConsent(state.project_root).catch(() => [] as BehaviorConsentRecord[]),
    readAuditLogTail(state.project_root, 1500).catch(() => []),
  ]);
  const bddWriteCount = audit.filter((e) => e.event === "bdd-scenario-write" && e.ts >= iterStart).length;
  return detectStaleConsentedArtifacts(records, iter, bddWriteCount);
}

async function recordConsent(
  projectRoot: string,
  iteration: number,
  c: BehaviorChange,
  decision: ConsentDecision,
  taskId: string | undefined,
): Promise<void> {
  await appendBehaviorConsent(projectRoot, {
    ts: Date.now(),
    iteration,
    sig: c.sig,
    decision,
    scope: "behavior-consent",
    priorStatement: c.priorStatement,
    featureFiles: c.featureFiles,
    testFiles: c.testFiles,
    ...(taskId ? { taskId } : {}), // prompt 232: aynı işin sonraki denemesi bu kararı kullanır
  });
}

/**
 * Faz 8 KURULMADAN önce çalışır. Dönüş: DEVAM (true) / DUR (false — kullanıcı devre-kesicide
 * "spec'i gözden geçireceğim" dedi). Foreign kökende Layer B envanteri gelene dek MyCL spec geçmişi
 * olmadığından değişiklik kümesi boş kalır → sıfır soru (sessiz-atlama değil; genuinely korunacak yok).
 */
export async function runBehaviorConsentGate(state: State, config: MyclConfig): Promise<boolean> {
  // Her koşuda geçici alanları temizle → önceki iterasyonun notu/yasak-yolu sızmaz.
  state.pending_behavior_consent_note = undefined;
  state.behavior_consent_no_paths = undefined;

  // YABANCI proje: pre-change spec-diff sorusu YOK (kullanıcı kararı — Layer B). Yabancıda mevcut davranışın
  // kesin spec'i yoktur; test-adı eşleşmesi "test ekleme"yi "davranış değiştirme"den ayıramaz → yanlış sorular.
  // Bunun yerine deterministik BASELINE yüzeyi (behavior-baseline): entegrasyon öncesi geçen bir test iterasyon
  // sonrası düşerse Faz 8 GÖRÜNÜR bayrak verir (bloke etmez). Bkz snapshotBehaviorBaseline + phase-8 surface.
  if (state.origin === "foreign") return true;

  if (!state.iteration_started_at) return true; // iter-1 defansif (scope 0'dan başlar)
  let currentSpecMd: string;
  try {
    currentSpecMd = await fs.readFile(currentSpecPath(state), "utf-8");
  } catch {
    return true; // spec yoksa Faz 8 kendi spec-check'inde GÖRÜNÜR hata verir; kapı sessiz geçer (çift-hata yok)
  }

  const set = await computeBehaviorChangeSet({
    projectRoot: state.project_root,
    iteration: state.iteration_count ?? 1,
    iterationTs: state.iteration_started_at,
    requestTs: requestIdentityOf(state).ts, // prompt 232: yeniden denemede karşılaştırma isteğin başındaki spec'le
    currentSpecMd,
  });
  if (set.languageShift) {
    // Prompt 157: dil değişimi (Türkçe kipe geçiş) → ölçütler sözcük benzerliğiyle eşleşemez, değişen davranış bu yinelemede
    // sorulamaz. Sessiz kaçış yok: görünür not; var olan testler (Faz 8 son koşusu, Faz 13, Faz 14) korumaya devam eder.
    emitChatMessage(
      "system",
      "⚠️ Önceki spec ile bu spec farklı dilde (Türkçe kipe geçiş). Bu yinelemede var olan davranışlar yeni ölçütlerle " +
        "karşılaştırılamadı, değişen davranış için onay sorulmadı; var olan testler korumaya devam ediyor.",
    );
  }
  if (set.changes.length === 0) return true;

  const yes: BehaviorChange[] = [];
  const no: BehaviorChange[] = [];

  // Prompt 178: bu yinelemede Faz 3 etki sorusunda "Devam et" denen var olan ölçüt (önceki ölçütün imzası) ikinci kez sorulmaz;
  // onay sayılır ve aşağıda bu kapının kendi kaydı yazılır. Kalanlar bugünkü yoldan geçer (devre kesici de yalnız onları sayar).
  const iterNo = state.iteration_count ?? 1;
  const consentRecords = await readBehaviorConsent(state.project_root).catch(() => [] as BehaviorConsentRecord[]);
  const reqTaskId = requestIdentityOf(state).taskId; // prompt 232: aynı işin önceki denemesinin Faz 3 kararı da bu isteğindir
  // Prompt 287: Faz 3'ün bu yinelemedeki etki kaydında isteğin AÇIKÇA istediği (requested) bozma ya da değiştirme maddesi artık
  // sorulmaz (etki sorusu yalnız istenmeyeni sorar); burada da onay sayılır — kullanıcı isteğin kendisini ve şartnameyi onayladı.
  const imp0 = state.phase3_impact;
  const requestedSigs = new Set<string>(
    imp0 && imp0.map === "ok" && imp0.iteration_started_at === state.iteration_started_at
      ? imp0.affected.filter((a) => a.effect !== "at_risk" && a.requested).map((a) => a.sig)
      : [],
  );
  const fromPhase3 = set.changes.filter((c) => {
    if (!c.priorSig) return false;
    if (requestedSigs.has(c.priorSig)) return true;
    const r = latestConsentFor(consentRecords, impactConsentSig(c.priorSig));
    return r !== null && sameRequestRecord(r, iterNo, reqTaskId) && r.scope === "impact-analysis" && r.decision === "yes";
  });
  if (fromPhase3.length > 0) {
    yes.push(...fromPhase3);
    const linesTr = await Promise.all(fromPhase3.map((c) => trText(config, c.priorStatement)));
    emitChatMessage(
      "system",
      `ℹ️ İsteğin açıkça istediği ya da Faz 3'teki etki sorusunda onayladığın ${fromPhase3.length} davranış değişikliği yeniden sorulmadı:\n` +
        linesTr.map((t) => `• ${t}`).join("\n"),
    );
  }
  // Prompt 228 (deneme 244): bu yinelemenin haritalı etki analizi (`impactContextForAgent` ile aynı koşul) önceki ölçüt için
  // `at_risk` ("dayandığı koda dokunuluyor ama davranış tutmalı") dediyse çift değişiklik sayılmaz: sorulmaz, onay kaydı ve not
  // satırı yazılmaz, devre kesiciye girmez. Eşleme `fromPhase3` köprüsününkiyle aynı (`c.priorSig` =
  // etki maddesinin imzası). Etki kaydı yoksa, haritasızsa, başka yinelemeninse ya da ölçütü listelemediyse çift bugünkü gibi sorulur.
  const imp = state.phase3_impact;
  const atRiskSigs = new Set<string>(
    imp && imp.map === "ok" && imp.iteration_started_at === state.iteration_started_at
      ? imp.affected.filter((a) => a.effect === "at_risk").map((a) => a.sig)
      : [],
  );
  const keptByImpact = set.changes.filter((c) => !fromPhase3.includes(c) && c.priorSig !== undefined && atRiskSigs.has(c.priorSig));
  if (keptByImpact.length > 0) {
    const linesTr = await Promise.all(keptByImpact.map((c) => trText(config, c.priorStatement)));
    emitChatMessage(
      "system",
      `ℹ️ Bu istekteki ${keptByImpact.length} yeni ölçüt aşağıdaki var olan davranışlara benziyor; Faz 3'teki etki analizi bu ` +
        "davranışların korunduğunu söyledi, bu yüzden değişiklik sayılmadı ve sorulmadı:\n" +
        linesTr.map((t) => `• ${t}`).join("\n"),
    );
  }
  const toAsk = set.changes.filter((c) => !fromPhase3.includes(c) && !keptByImpact.includes(c));
  // Prompt 228: bütün çiftleri etki analizi korunuyor dediyse bugünkü "değişiklik yok" sonucu (not ve yasak yol alanları boş).
  if (fromPhase3.length === 0 && toAsk.length === 0) return true;
  if (toAsk.length === 0) {
    // kalanların hepsi Faz 3'te onaylandı (etki analizinin korunuyor dedikleri değişiklik sayılmadı) → soru yok (kayıt ve not aşağıda)
  } else if (toAsk.length > MAX_CONSENT_ASKS) {
    // Devre kesici (patoloji koruması, toplu-soru DEĞİL): tek iterasyonda çok fazla değişiklik →
    // neredeyse kesin bozuk-diff. 12 açılır pencere yerine tek bilinçli karar.
    emitChatMessage(
      "system",
      `⚠️ Bu iterasyon **${toAsk.length}** var olan davranışı birden değiştiriyor — bu genelde ` +
        "spec'in fazla değiştiğinin işaretidir. Tek tek yerine bir kez soruyorum.",
    );
    if ((await emitConsentAskq("Çok sayıda davranış değişiyor — nasıl devam edeyim?", [CB_ALL, CB_STOP])) === CB_STOP) {
      emitChatMessage("system", "⏸️ Durdum — spec'i gözden geçir, sonra Faz 8'i yeniden başlat.");
      return false;
    }
    yes.push(...toAsk); // "Hepsini onayla"
  } else {
    for (const ch of toAsk) {
      const decision = await askOneBehavior(state, config, ch);
      (decision === "yes" ? yes : no).push(ch);
    }
  }

  const iter = state.iteration_count ?? 1;
  const taskId = requestIdentityOf(state).taskId;
  for (const c of yes) await recordConsent(state.project_root, iter, c, "yes", taskId);
  for (const c of no) await recordConsent(state.project_root, iter, c, "no", taskId);

  state.pending_behavior_consent_note = buildConsentNote(yes, no);
  const noPaths = no.flatMap((c) => [...c.featureFiles, ...c.testFiles]);
  state.behavior_consent_no_paths = noPaths.length > 0 ? noPaths : undefined;
  // NOT: foreign köken bu noktaya ULAŞMAZ (yukarıda erken-return) → source_edit_approved burada set EDİLMEZ;
  // yabancı koruma baseline yüzeyiyle sağlanır, kaynak-edit hook'u rezerve kalır.

  // Persist best-effort: not her koşta yeniden üretilir → disk hatası kritik değil (KATI#4 dürüst: yutulmaz, loglanır).
  await saveState(state).catch((e) => {
    emitChatMessage("system", `⚠️ Onay durumu diske yazılamadı (kritik değil, yeniden üretilir): ${String(e)}`);
  });
  return true;
}
