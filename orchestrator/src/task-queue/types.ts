// task-queue/types — kullanıcı talep kuyruğu için tipler.
//
// Kullanıcı talebi (v15.7, 2026-05-24): "çalışırken müşteriden yeni talepler
// geliyor. o talepleri iş kuyruğuna atabilmek için..."
//
// Proje-spesifik kuyruk (`<project>/.mycl/task-queue.jsonl`). NDJSON append-
// only; silme tombstone ile (`_deleted: id`). v15.6 record-context metadata
// (`_schema_v`, `_session`, `_iter`, `_phase`, `_record_ts`) otomatik eklenir.

import type { PhaseEstimate } from "../cost-forecast.js";
import type { RequestedLanguage } from "../types.js";

/**
 * İş yaşam döngüsü (YZLLM 2026-06-14 "her iş Faz 1'den başlar + sıralı kuyruk"):
 *  - pending : kuyrukta, henüz işlenmedi.
 *  - running : şu an Faz 1'den itibaren işleniyor.
 *  - done    : tamamlandı (Faz 4 sonrasına geçip pipeline'ı bitirdi) → KİLİTLİ, tekrar uygulanamaz.
 *  - dropped : YALNIZ kullanıcı iptali (YZLLM 2026-07-18: "kuyrukta 'düştü' işaretleme seçeneğini kaldır —
 *              sorunları çözmeye çalışsın; çözemiyorsa bakış açısını değiştirsin"). MyCL kendi başarısızlığında
 *              işi ASLA düşürmez: iş `pending`'e döner (attempts+1, last_fail dolar) ve FARKLI yaklaşımla
 *              yeniden denenir; MAX_TASK_AUTO_RETRIES aşılırsa otomatik seçilmez ama kuyrukta GÖRÜNÜR bekler
 *              (kaybolmaz; kullanıcı yeni talimatla sürdürür). Eski kayıtlardaki dropped değerleri geçerli kalır.
 *  - split   : Prompt 194 — iş Faz 2'den sonra iş parçalarına bölündü. Kendisi koşmaz (otomatik seçilmez); parçaları koşar.
 *              Bütün parçaları bitince "done", parçası kalmadan biri iptal edildiyse "dropped" olur (settleSplitParents).
 */
export type TaskStatus = "pending" | "running" | "done" | "dropped" | "split";

/** İş kaynağı — kim/ne ekledi. Yeni kaynak eklerken TASK_SOURCES setine de ekle
 *  (store.ts okuma doğrulaması oradan yürür; unutulursa kaynak sessizce düşerdi).
 *  verify-gap (2026-07-24): doğrulama özetinde "araç yok/stub" nedeniyle atlanan gate boyutu →
 *  aracı kurup gate'i gerçekten koşturma işi (YZLLM: "aracı eklemeye karar vermesi ve çalıştırması gerekiyordu"). */
export type TaskSource = "manual" | "auto" | "security" | "full-test" | "maintenance" | "plan" | "verify-gap";

export interface TaskQueueItem {
  /** UUID v4 — silme tombstone bağlamak için. */
  id: string;
  /** Eklenme zamanı (ms epoch). */
  ts: number;
  /**
   * Görünen kısa iş metni. Çok-problem ayrıştırmasından geliyorsa modelin kısaltmasıdır (ham metin DEĞİL); ayrıştırma
   * başarısızsa ham metin. Mükerrer denetimi bunun üzerinde çalışır.
   */
  text: string;
  /**
   * Prompt 97 (koşu 75): kullanıcının mesajı, AYNEN (baştaki/sondaki boşluklar dışında) — yalnız mesajdan TEK iş çıktıysa.
   * Faz 1 bunu görür: kısaltma "Python ile …" gibi açık kısıtları düşürebiliyordu (koşu 75'te ürün Node ile teslim edildi).
   * Çok işli mesajda yok (ham mesaj öteki işleri de içerir, Faz 1'in tek iş yalıtımı bozulurdu). Eski kayıtlarda yok → `text`.
   */
  source_text?: string;
  /**
   * Öncelik: 1=en yüksek. Çok-problem önceliklendirmesinden gelir; alan yoksa
   * sıralamada en sona düşer (eski kayıtlar + öncelendirilmemiş işler).
   */
  priority?: number;
  /** Yaşam döngüsü. Alan yoksa "pending" sayılır (eski kayıtlarla geriye-uyumlu). */
  status?: TaskStatus;
  /** status="running" olunca damgalanan başlangıç zamanı (ms epoch). Süre = completed_at - started_at (YZLLM 2026-07-13). */
  started_at?: number;
  /** status="done" olunca damgalanan tamamlanma zamanı (ms epoch). */
  completed_at?: number;
  /** Kaynak: kullanıcı manuel mi ekledi (manual), çok-problem/Faz-4-sonrası otomatik mi (auto),
   *  güvenlik/sızma-testi bulgusu mu (security = "sistem işi", YZLLM 2026-06-19),
   *  Full Test bulgusu mu (full-test), bakım turu bulgusu mu (maintenance),
   *  yoksa plan modu adımı mı (plan) — 2026-07-16. */
  source?: TaskSource;
  /** YZLLM 2026-06-19: güvenlik/pentest sistem-işi bu fazdan BAŞLAR (niyet bulgudan türetildiği için
   *  Faz 1/2 atlanır → genelde 3=Mühendislik Brifingi). Yoksa normal akış (Faz 1). */
  from_phase?: number;
  /** Tamamlanamayan otomatik deneme sayısı (YZLLM 2026-07-18 "düşürme, çöz"): her pending'e dönüşte +1.
   *  MAX_TASK_AUTO_RETRIES'e ulaşınca otomatik seçim durur (iş kuyrukta görünür bekler, kaybolmaz). */
  attempts?: number;
  /** Son tamamlanamama nedeni (kısa) — yeniden denemede ajana "farklı yaklaşım" bağlamı olarak verilir. */
  last_fail?: string;
  /** SİSTEM işlerinin kanonik tekrar anahtarı (2026-07-30) — `kaynak:tür:konu`. Metinden BAĞIMSIZ:
   *  şablon cümlesi değişse de aynı bulgu aynı anahtarı alır → aynı iş ikinci kez açılmaz.
   *  Kullanıcının kendi yazdığı işlerde yoktur (onlar intake'in semantik ayıklamasından geçer). */
  dedup_key?: string;
  /** Aynı bulgunun kaç kez yeniden tespit edildiği (tekrar açmak yerine sayaç artar) — görünürlük. */
  seen_count?: number;
  /** KESİNTİDEN DÖNÜŞ (2026-07-30): iş sağlayıcı kesintisinde bu fazda duraklamıştı → erişim dönünce
   *  Faz 1'den DEĞİL buradan sürer (canlı cave: 23 kez baştan başlayıp spec/niyeti yeniden üretti).
   *  from_phase'ten AYRI alan: from_phase "bu iş şu fazdan BAŞLAR" (güvenlik işleri), bu ise
   *  "bu iş şu fazda KALDI". Karıştırılırsa full-test/bakım işleri sessizce Faz 3'e kayardı. */
  resume_phase?: number;
  /** resume_phase'in ait olduğu iterasyon damgası — state ile eşleşmezse resume YAPILMAZ (bayat koruma). */
  resume_iter_ts?: number;
  /**
   * Prompt 232: işin isteğinin damgası (ilk denemenin `iteration_started_at`'i). İş kuyruğa dönerken yazılır, iş başlarken
   * tüketilmez: sonraki deneme bu damgayı ve (`refs/mycl/iteration-base` hâlâ bu isteğin kaydıysa) ilk denemenin istek tabanını
   * kullanır. `resume_iter_ts` taşıyamaz: o sürdürme anahtarıdır, denemenin kendi damgasına eşit olmak zorundadır, kesintide o
   * damgayla yeniden yazılır ve iş başlarken sıfırlanır.
   */
  request_ts?: number;
  /**
   * Prompt 194 (iş parçası): parçanın üst işi — Faz 2 sonucu birden çok ayrı iş çıkan iş. Yalnız parçalarda. Parça
   * `from_phase` 3'ten başlar (niyet ve hassasiyet üst işte yapıldı) ve yeniden bölünmez.
   */
  parent_id?: string;
  /** Prompt 194: parçanın üst işteki sırası (1'den). Yalnız parçalarda. */
  piece_index?: number;
  /**
   * Prompt 194: bölme kararının kaydı. Üst işte ve parçalarında parça sayısı (N ≥ 2); bölünmeyen işte 1. Alan yoksa bu iş
   * için bölme kararı henüz verilmedi (eski kayıtlar, Faz 2'yi atlayan sistem işleri).
   */
  piece_count?: number;
  /**
   * Prompt 194: parçanın istenen dili (üst işin Faz 2 sonucu). Parça Faz 2'yi atladığı için yeni yineleme sıfırlamasından
   * sonra duruma geri yazılır (yoksa Faz 8'in dil kısıtı parçada düşerdi).
   */
  requested_language?: RequestedLanguage;
  /** Prompt 194: Faz 3'te verilen toplam süre tahmini (ms; atlanacak fazlar 0). */
  estimate_ms?: number;
  /** Prompt 194: Faz 3'te verilen faz başına süre tahmini (kayıt kaynağıyla). */
  estimate_phases?: PhaseEstimate[];
  /**
   * Prompt 195: parçanın paralel kümeye üyeliği — hakemin öngördüğü ayrık yazma kapsamı (kod ve test yolları). Yalnız parçalarda
   * ve paralel çalışma ayarı açıkken; küme kodu yazmaya başlayınca ya da üyelik düşünce silinir.
   */
  batch_scope?: string[];
  /**
   * Prompt 195: Faz 3–7'sini bitirmiş küme üyesinin Faz 8 girdisi — kodu kümenin öteki parçalarıyla birlikte yazılmayı bekler.
   * Doluyken parça "pending" görünür ama sıradaki iş olarak seçilmez (`isStagedPiece`).
   */
  code_input?: PieceCodeInput;
}

/** Prompt 195: bekleyen küme üyesinin Faz 8 girdisi (parçanın kendi akışında üretilir, kodu kümede yazılırken kullanılır). */
export interface PieceCodeInput {
  /** Parçanın onaylı spec metni (Faz 4 onayı). */
  spec: string;
  /** Kod yazan ajana giden ek notlar (davranış onayı, mevcut davranış haritası, dil kısıtı); yoksa boş. */
  note: string;
  /** Parçanın istek tabanı (`iteration_base_ref`) — birleşik koşunun "bu istekte değişenler" kapsamı ilk üyeninkinden başlar. */
  base_ref?: string;
  /** Davranış onayında "dokunma" denen kabul ölçütleri (parçanın kendi numarasıyla) — test beklenmez. */
  refused_acs?: string[];
}

/** Prompt 194: Faz 2 sonucunda bir işten çıkabilecek en çok iş parçası — üstü bölünmez (görünür not, tek iş). */
export const MAX_WORK_PIECES = 6;

/** Bir işin ard arda otomatik yeniden denenme tavanı — sonrası görünür bekleme (sonsuz döngü/token yakımı yok). */
export const MAX_TASK_AUTO_RETRIES = 3;

/** Tombstone: silinen task'ı işaretler. Read tarafı bunu filter eder. */
export interface TaskQueueTombstone {
  _deleted: string; // silinmiş task id
  ts: number;
}

/**
 * Patch: var olan bir task'ın alanlarını günceller (append-only → tombstone'un
 * ikizi). Read tarafı id başına en SON patch'i taban kayda merge eder. Yalnız
 * verilen alanlar değişir (kısmî güncelleme).
 */
export interface TaskQueuePatch {
  _patch: string; // güncellenecek task id
  ts: number;
  priority?: number;
  status?: TaskStatus;
  started_at?: number;
  completed_at?: number;
  attempts?: number;
  last_fail?: string;
  seen_count?: number;
  resume_phase?: number;
  resume_iter_ts?: number;
  /** Prompt 232: işin isteğinin damgası (ilk denemeninki). */
  request_ts?: number;
  piece_count?: number;
  estimate_ms?: number;
  estimate_phases?: PhaseEstimate[];
  /** Prompt 195: `null` üyeliği siler. */
  batch_scope?: string[] | null;
  /** Prompt 195: `null` bekleyen Faz 8 girdisini siler. */
  code_input?: PieceCodeInput | null;
}

/** Geçerli durum değerleri — patch/parse doğrulaması için. */
export const TASK_STATUSES: ReadonlySet<TaskStatus> = new Set<TaskStatus>([
  "pending",
  "running",
  "done",
  "dropped",
  "split",
]);

/** Geçerli kaynak değerleri — store.ts okuma doğrulaması buradan (tek kaynak). */
export const TASK_SOURCES: ReadonlySet<TaskSource> = new Set<TaskSource>([
  "manual",
  "auto",
  "security",
  "full-test",
  "maintenance",
  "plan",
  "verify-gap",
]);

export class TaskQueueError extends Error {
  override readonly name = "TaskQueueError";
}
