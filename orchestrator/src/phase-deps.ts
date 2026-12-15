// phase-deps — Phase controller bağımlılık enjeksiyon paketi (v15.1.2).
//
// Eskiden Phase controller'lar 3 ayrı argüman alıyordu:
//   constructor(state: State, config: MyclConfig, spec: PhaseSpec)
//
// v15.1.2'de tek bir `PhaseDeps` objesinde gruplandı:
//   constructor(deps: PhaseDeps)
//
// Faydaları:
//   - Test mock'lanması kolay (tek obj literal vs. 3 arg)
//   - Gelecekte bağımlılık eklemek non-breaking (yeni field eklenir)
//   - v15.2.2 multi-session'da controller-per-window instantiation hazır
//
// `types.ts`'ye konmadı çünkü `MyclConfig` import'u types.ts'ye circular
// risk ekler (config.ts → types.ts). Ayrı modül daha temiz.

import type { MyclConfig } from "./config.js";
import type { PhaseSpec, State } from "./types.js";

export interface PhaseDeps {
  state: State;
  config: MyclConfig;
  spec: PhaseSpec;
  /**
   * YZLLM 2026-06-15 (izolasyon): iş-listesinden gelen TEK iş işlenirken true.
   * Phase 1 bunu görünce KONUŞMA GEÇMİŞİNİ bağlama KATMAZ — yoksa geçmişteki
   * birleşik mesajdan öteki işleri çekip iki işi tek niyette birleştiriyor.
   * Yalnız Phase1Controller okur; diğer controller'lar yok sayar.
   */
  isolatedIntent?: boolean;
  /**
   * Prompt 268: Phase4Controller da okur (istekteki sayısal değerlerden şartnamede geçmeyenler onay sorusunda görünür).
   * Prompt 98: yinelemenin Faz 1 girdisi (kuyruk işinin `taskIntentText`'i — kullanıcının kendi metni). Yalnız
   * Phase2Controller okur: proje tipi sınıflandırıcısına özetin YANINDA verilir (istenen dil özette düşse bile kaynakta).
   * Yoksa (kuyruk işi bulunamadı) yalnız özet — bugünkü girdi.
   */
  userRequestText?: string;
  /**
   * Prompt 233: bu koşu bir iş parçasının (kuyruk kaydında üst iş var). Yalnız Phase8Controller okur: iş parçalarının kodunu
   * bugünkü uzak yazar yazar (yerel yazar seçili olsa da). Verilmezse parça değil sayılır.
   */
  isPiece?: boolean;
}
