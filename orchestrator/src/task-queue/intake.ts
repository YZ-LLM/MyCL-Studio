// task-queue/intake — kullanıcının çok-problemli mesajını AYRI, bağımsız işlere
// böler + öneme göre önceliklendirir (YZLLM 2026-06-14: "birden fazla sorun
// yazıldığında sorunları anla + öneme göre sırala + iş kuyruğuna ekle; tek bir
// iş ise bile kuyruğa").
//
// Salt SINIFLANDIRMA (kod araştırması YOK) → araçsız tek-atış; hem CLI/abonelik
// hem API modunda çalışır (feedback_api_support). LLM karar verir — regex YOK:
// "X'i düzelt, bir de Y bozuk" düz-metinden ayrıştırılamaz (anlama gerekir).
// Fail-soft: bölme başarısızsa ham metin TEK iş olarak eklenir (iş asla kaybolmaz).

import Anthropic from "@anthropic-ai/sdk";
import { randomUUID } from "node:crypto";
import { appendAudit } from "../audit.js";
import { resolveLlmClient } from "../claude-api.js";
import { extractKindBlock } from "../cli-json.js";
import { runClaudeCli } from "../cli-run.js";
import { backendForRole, effortBaseForModel, type MyclConfig } from "../config.js";
import { emitChatMessage, emitClaudeStream, withClaudeStreamBanner } from "../ipc.js";
import { log } from "../logger.js";
import { selectEffortForTask, selectModelForTask } from "../model-catalog.js";
import { READ_ONLY_DISALLOWED_TOOLS } from "../tool-policy.js";
import { appendMessagePieces, appendTask, patchTask, readTasks, splitPieceIntent, taskStatus } from "./store.js";
import { MAX_TASK_AUTO_RETRIES, type TaskQueueItem } from "./types.js";

export interface SplitTask {
  /** İşin net, kendi başına anlaşılır Türkçe ifadesi (Faz 1'e tek başına girer). */
  text: string;
  /** Öncelik: 1=en yüksek (en önemli/bloklayıcı). */
  priority: number;
  /**
   * YZLLM 2026-06-15: bu iş kuyrukta ZATEN BEKLEYEN bir işle anlamca AYNIYSA true (LLM semantik
   * dedup — kelime-örtüşme parafrazı kaçırıyordu). intakeAndEnqueue true olanları EKLEMEZ.
   */
  already_queued?: boolean;
}

export const SPLIT_PROMPT = `Sen MyCL'in iş-ayrıştırma yardımcısısın. Kullanıcı tek mesajda BİR ya da BİRDEN FAZLA sorun/talep yazmış olabilir. Görevin:

1. Mesajı AYRI AYRI ele alınabilecek, BAĞIMSIZ işlere böl. İki şey ancak gerçekten bağımsız ele alınabiliyorsa ayrı iştir; aynı sorunun parçaları (örn. "kayıt olunca hem e-posta gitmiyor hem de yönlendirme yanlış" gibi tek kök-nedene bağlı olabilenler) TEK iştir. TEK bir şey İNŞA ETME talebi de TEK iştir — bir uygulamanın/projenin MODÜLLERİ, KATMANLARI, SAYFALARI ayrı iş DEĞİL: "admin panel: yönetici girişi (auth) + ürün CRUD" → TEK iş; "login + dashboard + ayarlar" → TEK iş; "frontend + backend" → TEK iş (birlikte tek ürün; biri diğerini kapsar/korur). Bölme YALNIZCA gerçekten ayrı, bağımsız talepler için (örn. "şu bug'ı düzelt VE ayrıca yeni bir X özelliği ekle"). CANLI BUG 2026-06-17: "auth + ürün CRUD tek MVP" 2 işe bölündü → ürün modülü düştü, sadece auth kaldı.
   KISIT İŞ DEĞİLDİR: yalnız kısıt, koşul ya da tercih bildiren cümle (teknoloji, çerçeve, veritabanı, kapı/port numarası, yasak, platform, biçim, dil) tek başına iş OLAMAZ; uygulandığı işin metnine eklenir. GERÇEK HATA (deneme 286): "Küçük bir ekip görev takip uygulaması yap: kullanıcı e-posta ve parola ile kayıt olup giriş yapar. Her kullanıcı yalnız kendi görevlerini ekler, düzenler ve tamamlandı işaretler; başkasının görevini göremez, değiştiremez. "yönetici" rolündeki kullanıcı tüm görevleri listeleyebilir ama düzenleyemez. Tarayıcıdan kullanılan arayüz ve sunucuda SQLite olsun. Uygulama 3210 portunda çalışsın, 3001 kullanılmasın." iki işe bölündü; ikinci "iş" yalnız "Tarayıcıdan kullanılan arayüz olsun, sunucuda SQLite kullanılsın. Uygulama 3210 portunda çalışsın, 3001 kullanılmasın." idi → ilk iş bu kısıtları görmeden bitti. DOĞRUSU: TEK iş, kısıtlar onun metninde ("…; tarayıcı arayüzü, sunucuda SQLite; uygulama 3210 portunda, 3001 kullanılmaz").
2. Her işe ÖNEM sırasına göre öncelik ata: 1 = en yüksek (bloklayıcı/kritik/veri-kaybı), sonra 2, 3, … Eşit önemde olanları mesajdaki sıraya göre numaralandır.
3. Her işi KISA ve ÖZ yaz — YZLLM kuralı: EN FAZLA 2 KISA cümle. Uzun paragraf, gereksiz tekrar, "beklenen vs gözlenen" açıklaması YASAK. Yalnız hangi iş + nerede; tek başına anlaşılır olsun yeter. Kullanıcının açıkça belirttiği kısıtları AYNEN koru: programlama dili, çerçeve, veritabanı, platform ve 'arayüz yok', 'giriş yok' gibi sınırlar; kısaltma bunları düşürmesin.
4. Tek bir iş varsa TEK elemanlı dizi döndür (bölme uğruna bölme yok).
5. MÜKERRER ÖNLEME (YZLLM): "Kuyrukta zaten bekleyen işler" sana aşağıda verilecek. Çıkardığın bir iş, bekleyen işlerden biriyle ANLAMCA AYNIYSA (FARKLI kelimelerle yazılmış olsa bile — örn. "kullanıcılar sayfasında sadece kendi hesabım görünüyor" ≈ "kullanıcı listesinde diğer kullanıcılar görünmüyor") o işe \`"already_queued":true\` koy. Gerçekten YENİ/farklı işlere \`"already_queued":false\`. (Sil-me, sadece işaretle.) Bekleyen iş yoksa hepsi false.
6. Mesaj salt onay/teşekkür/gözlem ise (örn. "tamam", "çözülmüş görünüyor", "teşekkürler") ve içinde yeni bir iş YOKSA → boş tasks dizisi döndür (\`"tasks":[]\`). Onay metnini iş YAPMA.

ÇIKTI — yalnızca TEK bir JSON bloğu, etrafında başka metin YOK:
\`\`\`json
{"kind":"task_split","tasks":[{"text":"<işin en fazla 2 cümlelik özü>","priority":1,"already_queued":false}]}
\`\`\`

Kurallar: Geçerli JSON (çift tırnak, trailing comma YOK). Açıklama/yorum yazma. Yeni iş yoksa \`"tasks":[]\` geçerlidir.`;

const SPLIT_USER = (rawText: string, pendingTexts: string[]): string => {
  const pendingBlock =
    pendingTexts.length > 0
      ? `Kuyrukta ZATEN BEKLEYEN işler (anlamca aynısını already_queued:true yap):\n` +
        pendingTexts.map((t, i) => `${i + 1}. ${t}`).join("\n")
      : `(Kuyrukta bekleyen iş yok.)`;
  return `Kullanıcı mesajı:\n"""\n${rawText}\n"""\n\n${pendingBlock}\n\nİşleri ayrıştırıp task_split JSON bloğunu şimdi üret.`;
};

/** Prompt 270: bölünen iletide işin Faz 1 girdisi; tanım `store.ts`'te (`taskOwnIntentText` aynı eki tanır). */
export { splitPieceIntent };

/** {kind:task_split} bloğunu parse + doğrula. Geçersiz/boşsa null (fail-soft caller). */
export function parseSplitBlock(raw: string): SplitTask[] | null {
  const block = extractKindBlock(raw, ["task_split"]) as
    | { tasks?: unknown }
    | null;
  if (!block || !Array.isArray(block.tasks)) return null;
  // LLM KASTEN boş döndürdü (salt onay/gözlem mesajı ya da hepsi zaten kuyrukta) → geçerli [].
  // Bunu "parse hatası"ndan (null) ayır ki caller ham-metni tek-iş yapıp duplicate üretmesin.
  if (block.tasks.length === 0) return [];
  const out: SplitTask[] = [];
  for (const t of block.tasks) {
    const rec = t as { text?: unknown; priority?: unknown; already_queued?: unknown };
    if (typeof rec.text === "string" && rec.text.trim()) {
      const priority =
        typeof rec.priority === "number" && rec.priority >= 1
          ? Math.floor(rec.priority)
          : out.length + 1;
      out.push({ text: rec.text.trim(), priority, already_queued: rec.already_queued === true });
    }
  }
  // Girdi boş-değildi ama hiç geçerli iş çıkmadı → malformed (null = fail-soft fallback).
  return out.length > 0 ? out : null;
}

/** Backend'e göre (cli/api) bölme ajanını çalıştır; çıktıyı parse et. Hata → null. */
async function splitTasks(
  config: MyclConfig,
  projectRoot: string,
  rawText: string,
  pendingTexts: string[],
): Promise<SplitTask[] | null> {
  const text = await runSplitModel(config, projectRoot, {
    systemPrompt: SPLIT_PROMPT,
    userMessage: SPLIT_USER(rawText, pendingTexts),
    bannerText: "cli-task-split",
    cliFailLog: "iş-bölme (CLI) başarısız — tek-iş'e düşülebilir",
  });
  return text === null ? null : parseSplitBlock(text);
}

/**
 * Araçsız tek atış bölme çağrısı (CLI ya da API; orchestrator rolünün arka ucu). İleti girişi iş bölmesi ve prompt 194'ün
 * Faz 2 sonucu iş parçası bölmesi aynı yolu kullanır (ikinci kopya yok). CLI başarısızsa `cliFailLog` ile log.error + null;
 * API hatası fırlatılır (çağıranın fail-soft'u yakalar).
 */
export async function runSplitModel(
  config: MyclConfig,
  projectRoot: string,
  call: { systemPrompt: string; userMessage: string; bannerText: string; cliFailLog: string },
): Promise<string | null> {
  // Salt sınıflandırma (kodun kendi yorumu: "pure classification") → orchestratorModelId (Opus) gereksiz. İş-tipine
  // göre balanced tier. Backend seçimi (cli/api) ayrı — orchestrator rolü.
  const model = selectModelForTask("classification", config.selected_models.model_tiers).modelId;
  const useCli = backendForRole(config, "orchestrator") === "cli";
  if (useCli) {
    // Banner sızıntısı fix (2026-07-13): init→stop tek primitifte → iş-bölme bittiğinde/patladığında banner temizlenir.
    const res = await withClaudeStreamBanner(
      { text: call.bannerText, model, cwd: projectRoot },
      () => runClaudeCli({
      systemPrompt: call.systemPrompt,
      userMessage: call.userMessage,
      modelId: model,
      cwd: projectRoot,
      // Salt sınıflandırma — yazma/alt-ajan yasak (kod okumaya da gerek yok).
      disallowedTools: READ_ONLY_DISALLOWED_TOOLS,
      effort: selectEffortForTask("verification", effortBaseForModel(config, model)),
      onText: (t) => emitClaudeStream({ sub: "text", text: t }),
      timeoutMs: 120_000,
      }),
    );
    if (!res.ok) {
      // CLI iş-bölme başarısız (sessiz-fallback denetimi): sessiz null → caller tek-iş'e düşer ama NEDEN
      // (rate-limit/transient?) kaybolur. log.error ile izlenebilir kıl.
      log.error("task-intake", call.cliFailLog, { error: res.error });
      return null;
    }
    return res.text;
  }
  const { client, model: apiModel } = resolveLlmClient(
    config,
    "orchestrator",
    config.api_keys.orchestrator ?? config.api_keys.main,
    model,
    { timeoutMs: 60_000 },
  );
  const response = await client.messages.create({
    model: apiModel,
    max_tokens: 2048,
    system: call.systemPrompt,
    messages: [{ role: "user", content: call.userMessage }],
  });
  return response.content
    .filter((c): c is Anthropic.TextBlock => c.type === "text")
    .map((c) => c.text)
    .join("\n");
}

/**
 * Ham kullanıcı talebini işlere böl + önceliklendir + kuyruğa ekle (source=auto,
 * status=pending). HER ZAMAN ≥1 iş ekler (tek iş bile kuyruğa). Eklenen task'ları
 * öncelik-bağımsız ekleme sırasında döndürür (drain öncelik sırasıyla işler).
 */
export async function intakeAndEnqueue(
  config: MyclConfig,
  projectRoot: string,
  rawText: string,
  // prompt 97: Faz 6 bileşik mesajda (onay + yeni iş) mesajın kendisi yalnız yeni işi anlatmaz → source_text yazılmaz.
  opts: { keepSourceText?: boolean } = {},
): Promise<TaskQueueItem[]> {
  return (await intakeTasks(config, projectRoot, rawText, opts)).enqueued;
}

/** Prompt 188: iletinin kuyruğa etkisi. `matchedExisting`: kuyrukta zaten olan bir işle eşleştiği için eklenmeyen iş sayısı. */
export interface IntakeResult {
  enqueued: TaskQueueItem[];
  matchedExisting: number;
}

/**
 * `intakeAndEnqueue` ile aynı iş; ek olarak kuyrukta zaten olan işlerle eşleşen iş sayısını döndürür (prompt 188:
 * `driveWorkQueue` iletideki işlerin hepsi var olan işlerle eşleşince de kuyruğu sürer).
 */
export async function intakeTasks(
  config: MyclConfig,
  projectRoot: string,
  rawText: string,
  opts: { keepSourceText?: boolean } = {},
): Promise<IntakeResult> {
  const keepSourceText = opts.keepSourceText ?? true;
  const clean = rawText.trim();
  if (!clean) return { enqueued: [], matchedExisting: 0 }; // boş/yalnız-boşluk talep → iş yok (boş-text task üretme)
  // Bekleyen işleri ÖNCE oku — hem LLM'e semantik-dedup için ver (parafrazı yakalar; prompt 188: yalnız koşabilir
  // olanlar) hem aşağıdaki kelime-örtüşme backstop'una. (YZLLM 2026-06-15: "zaten listede varsa ekleme".)
  const pendingItems: TaskQueueItem[] = (
    await readTasks(projectRoot).catch((e) => {
      // readTasks ENOENT'i [] yapar → bu catch yalnız GERÇEK hatayı (bozuk kuyruk dosyası) maskeler.
      // Sessiz [] = yinelenen-iş kontrolü DEVRE DIŞI → aynı iş tekrar eklenebilir (sessiz-fallback denetimi).
      log.error("task-intake", "iş kuyruğu okunamadı — yinelenen-iş kontrolü bu turda devre dışı (gerçek hata)", { error: String(e) });
      emitChatMessage("system", "⚠️ İş kuyruğu okunamadı (dosya bozuk olabilir) — yinelenen-iş kontrolü bu sefer atlandı; aynı iş iki kez eklenebilir.");
      return [];
    })
  ).filter((it) => taskStatus(it) === "pending");
  const acceptedTexts: string[] = pendingItems.map((it) => it.text);
  // CANLANDIRMA (MAHKEME CRITICAL 2026-07-18): deneme tavanına ulaşıp bekleyen (donuk) bir işe benzeyen
  // YENİ talimat, dedup'ta sessizce yutuluyordu → "yeni talimat verirsen sürerim" vaadi karşılıksızdı.
  // Artık dedup bir donuk işle eşleşirse iş CANLANDIRILIR: attempts sıfırlanır + yeni talimat last_fail
  // notuna yazılır (bir sonraki koşumda ajana bağlam olarak gider) → kuyruk kendiliğinden sürer.
  const cappedPending = pendingItems.filter((it) => (it.attempts ?? 0) >= MAX_TASK_AUTO_RETRIES);
  const reviveIfCapped = async (text: string): Promise<boolean> => {
    let best: TaskQueueItem | null = null;
    let bestScore = 0;
    for (const it of cappedPending) {
      const sc = textSimilarity(it.text, text);
      if (sc > bestScore) {
        bestScore = sc;
        best = it;
      }
    }
    if (best && bestScore > 0.5) {
      await patchTask(projectRoot, best.id, {
        attempts: 0,
        last_fail: `iş beklemedeydi; kullanıcı yeni talimat verdi: ${text.slice(0, 120)}`,
      });
      emitChatMessage(
        "system",
        `🔄 Bekleyen iş yeni talimatınla CANLANDIRILDI (deneme sayacı sıfırlandı, farklı yaklaşımla sürecek): _"${best.text.slice(0, 80)}"_`,
      );
      return true;
    }
    return false;
  };
  // Prompt 188 (deneme 161): bölücü yalnız KOŞABİLİR bekleyen işleri görür. Tavandaki iş kendiliğinden hiç koşmaz; bölücü
  // yeni isteği ona "aynı" deyince istek hiç işlenmiyordu. Tavandaki işle eşleşme yalnız aşağıdaki kesin kelime benzerliği
  // denetimiyle olur (0,7: eklenmez, iş canlandırılır).
  const runnableTexts = pendingItems
    .filter((it) => (it.attempts ?? 0) < MAX_TASK_AUTO_RETRIES)
    .map((it) => it.text);
  const split = await splitTasks(config, projectRoot, clean, runnableTexts).catch((e: unknown) => {
    log.warn("task-intake", "bölme başarısız (fail-soft → tek iş)", e);
    return null;
  });
  const droppedTexts: string[] = [];
  // Prompt 97: mesajdan TEK iş çıktıysa (ayrıştırma başarısız da olsa) kullanıcının metni o işe aynen yazılır.
  const singleTaskMessage = keepSourceText && (split === null || split.length === 1);
  let tasks: SplitTask[];
  if (split === null) {
    // Bölme BAŞARISIZ (LLM/API hatası ya da parse). feedback_no_silent_fallback:
    // sessizce tek-işe düşme — GÖRÜNÜR not + ham talebi tek iş yap (iş kaybolmaz).
    emitChatMessage(
      "system",
      "⚠️ Çok-problem ayrıştırması yapılamadı — talebi TEK iş olarak işliyorum. Birden fazla sorun yazdıysan ayrı ayrı göndermen daha güvenli.",
    );
    tasks = [{ text: clean, priority: 1 }];
  } else {
    // split=[] → salt onay/gözlem mesajı ya da hepsi zaten kuyrukta (yeni iş yok).
    // LLM'in already_queued işaretlediklerini (semantik dedup) çıkar; düşenleri nota yaz.
    // Prompt 188: işaret yalnız bölücüye verilen koşabilir bekleyen işlere karşı anlamlıdır; böyle iş yokken yok sayılır.
    const honorQueued = runnableTexts.length > 0;
    if (!honorQueued && split.some((t) => t.already_queued)) {
      log.warn("task-intake", "koşabilir bekleyen iş yokken already_queued geldi — işaret yok sayıldı, iş eklenecek", {
        texts: split.filter((t) => t.already_queued).map((t) => t.text.slice(0, 120)),
      });
    }
    for (const t of split) if (honorQueued && t.already_queued) droppedTexts.push(t.text);
    tasks = split.filter((t) => !(honorQueued && t.already_queued));
  }
  for (const dt of droppedTexts) await reviveIfCapped(dt);
  const now = Date.now();
  const items: TaskQueueItem[] = [];
  let skipped = droppedTexts.length;
  // Prompt 198: paralel çalışma ayarı açıkken iletinin işleri önce toplanır, sonra birlikte yazılır (iki ya da daha çok iş bir üst
  // işin parçaları olur: `enqueueMessagePieces`). Ayar kapalıyken her iş bugünkü gibi bulunduğu anda eklenir.
  const asPieces = config.features?.parallel_task_batching === true;
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i]!;
    if (acceptedTexts.some((e) => textSimilarity(e, t.text) > 0.7)) {
      skipped++;
      droppedTexts.push(t.text);
      await reviveIfCapped(t.text);
      continue;
    }
    const item: TaskQueueItem = {
      id: randomUUID(),
      ts: now + i, // eşit öncelikte stabil FIFO için monoton ts
      text: t.text,
      priority: t.priority,
      status: "pending",
      source: "auto",
      // Prompt 270: bölünen iletide her iş iletinin tam metnini de taşır (kısıt öteki parçaya düşse de Faz 1 ve 268 denetimi görür).
      ...(singleTaskMessage ? { source_text: clean } : keepSourceText ? { source_text: splitPieceIntent(t.text, clean) } : {}),
    };
    if (!asPieces) await appendTask(projectRoot, item);
    items.push(item);
    acceptedTexts.push(t.text);
  }
  const enqueued = asPieces ? await enqueueMessagePieces(projectRoot, clean, items, now) : items;
  if (skipped > 0) {
    // Düşen işlerin metnini de göster (denetim bulgusu, YZLLM 2026-06-15): kullanıcı yanlış
    // eleme olduğunu fark edebilsin — sessiz iş kaybı olmasın.
    const list = droppedTexts.map((d) => `"${d}"`).join(", ");
    emitChatMessage(
      "system",
      `ℹ️ ${skipped} iş zaten kuyrukta vardı (aynı iş) — yeniden eklenmedi: ${list}`,
    );
  }
  return { enqueued, matchedExisting: skipped };
}

/**
 * SAF (prompt 198): paralel çalışma ayarı açıkken aynı iletiden çıkan işler bir üst işin parçalarıdır (Prompt 194'ün alanları:
 * ortak `parent_id`, `piece_index`, `piece_count`); Prompt 195'in paralel küme yolu yalnız parçaları kümeler. Parça sırası
 * bugünkü kuyruk sırasıdır (öncelik, sonra iletideki sıra) ve eklenme zamanı bu sırayla artar. Parçalar Faz 1'den koşar
 * (`from_phase` yok: niyet ve hassasiyet her parçada yapılır), her parça kendi metnini ve önceliğini korur. Üst iş hiç koşmaz
 * ("split"): metni iletinin kendisi, önceliği parçaların en yükseğidir.
 */
export function messagePieces(
  message: string,
  tasks: readonly TaskQueueItem[],
  opts: { now: number; newId: () => string },
): { parent: TaskQueueItem; pieces: TaskQueueItem[] } {
  const ordered = [...tasks].sort(
    (a, b) => (a.priority ?? Number.POSITIVE_INFINITY) - (b.priority ?? Number.POSITIVE_INFINITY) || a.ts - b.ts,
  );
  const top = ordered[0]?.priority;
  const parent: TaskQueueItem = {
    id: opts.newId(),
    ts: opts.now,
    text: message,
    status: "split",
    source: "auto",
    piece_count: ordered.length,
    ...(top !== undefined ? { priority: top } : {}),
  };
  const pieces = ordered.map((t, i) => ({
    ...t,
    ts: opts.now + 1 + i,
    parent_id: parent.id,
    piece_index: i + 1,
    piece_count: ordered.length,
  }));
  return { parent, pieces };
}

/** Prompt 198: ileti girişinin bölme kaydı — Faz 2'nin bölme kaydıyla aynı olay (`work-split`). Yazılamazsa yalnız log. */
async function auditMessageSplit(projectRoot: string, detail: string): Promise<void> {
  await appendAudit(projectRoot, {
    ts: Date.now(),
    phase: 1,
    event: "work-split",
    caller: "mycl-orchestrator",
    detail: detail.slice(0, 300),
  }).catch((e) => log.warn("task-intake", "work-split denetim kaydı yazılamadı", e));
}

/**
 * Prompt 198 (ayar açıkken): iletinin işlerini kuyruğa yazar. Tek iş bugünkü gibi tek kayıttır (bölme kararı Faz 2'de verilir).
 * İki ya da daha çok iş üst işiyle birlikte TEK yazımda parça olarak eklenir; bölme denetim kaydına (`work-split`) ve sohbete
 * yazılır. Yazım hata verirse: üst iş dosyaya girdiyse parçalar da girmiştir (önce parçalar yazılır); girmediyse işler bugünkü gibi
 * ayrı ayrı eklenir, küme kurulamayacağı nedeniyle birlikte söylenir ve kaydedilir (iş kaybolmaz).
 */
async function enqueueMessagePieces(
  projectRoot: string,
  message: string,
  items: TaskQueueItem[],
  now: number,
): Promise<TaskQueueItem[]> {
  if (items.length < 2) {
    for (const it of items) await appendTask(projectRoot, it);
    return items;
  }
  const { parent, pieces } = messagePieces(message, items, { now, newId: randomUUID });
  try {
    await appendMessagePieces(projectRoot, parent, pieces);
  } catch (e) {
    const after = await readTasks(projectRoot).catch(() => [] as TaskQueueItem[]);
    const written = after.some((t) => t.id === parent.id);
    log.warn("task-intake", "ileti parçaları kuyruğa yazılırken hata", { error: String(e), written });
    if (!written) {
      const present = new Set(after.map((t) => t.id));
      for (const it of items) if (!present.has(it.id)) await appendTask(projectRoot, it);
      await auditMessageSplit(
        projectRoot,
        `küme kurulamadı: ileti parçaları kuyruğa yazılamadı, işler ayrı eklendi (${String(e).slice(0, 120)})`,
      );
      emitChatMessage(
        "system",
        `⚠️ İletinin ${items.length} işi bir üst işin parçaları olarak yazılamadı (${String(e).slice(0, 120)}) — ayrı işler ` +
          "olarak eklendi; paralel küme kurulamayacak, işler sırayla koşacak.",
      );
      return items;
    }
  }
  await auditMessageSplit(
    projectRoot,
    `ileti bölündü: parent=${parent.id} parca=${pieces.length} ids=${pieces.map((p) => p.id.slice(0, 8)).join(",")}`,
  );
  emitChatMessage(
    "system",
    `🧩 İletiden ${pieces.length} ayrı iş çıktı — bir üst işin parçaları olarak kuyruğa eklendi; öneme göre sırayla, her biri ` +
      "Faz 1'den işlenecek. Kapsamı ayrık parçaların kodu, parçalar Faz 7'yi bitirince izole worktree'lerde paralel yazılır ve " +
      `birleşik sonuç bir kez sınanır:\n${pieces.map((p) => `${p.piece_index}. ${p.text}`).join("\n")}`,
  );
  return pieces;
}

/** Kelimeye böl (küçük harf, kısa/noktalama at) — benzerlik için. */
function textWords(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-zçğıöşü0-9 ]/gi, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
}
/**
 * Jaccard benzerliği (ortak kelime / BİRLEŞİM) — 0..1. Önceki örtüşme-katsayısı paydası
 * Math.min(küme) idi; o, kısa metin uzun metnin alt-kümesiyse ~1.0 verip GERÇEKTEN-AYRI
 * kısa işi yanlışlıkla siliyordu (denetim bulgusu, YZLLM 2026-06-15): örn. "Sipariş oluşturma
 * 500" vs "Sipariş güncelleme 500" → eski 0.80 (silinir), Jaccard 0.67 (eşik 0.7'nin altı →
 * korunur). Birleşim paydası bu alt-küme tuzağını kapatır; yalnız neredeyse-aynı metinler elenir.
 */
export function textSimilarity(a: string, b: string): number {
  const wa = textWords(a);
  const wb = textWords(b);
  if (wa.size === 0 || wb.size === 0) return 0;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  const union = wa.size + wb.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * SAF (prompt 283, deneme 302): ileti, işin metninin ya da kaynak iletisinin BİREBİR aynısı mı (yalnız boşluklar sadeleşir).
 * Çalışan işin metni yeniden gönderilince kuyruğa ikinci iş eklenmiyor; benzerlik eşiği yok (değiştirilmiş talimat yeni iştir).
 */
export function isResendOfTask(task: { text: string; source_text?: string } | undefined, message: string): boolean {
  if (!task) return false;
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const m = norm(message);
  return m !== "" && (norm(task.text) === m || (task.source_text !== undefined && norm(task.source_text) === m));
}
