// phase-17-decision — Faz 17 (sızma testi) koşsun mu, koşmayacaksa NEDEN? SAF karar.
//
// KÖK NEDEN (kanıt: index.ts eski runPhase17Pentest + emitVerificationSummary, cave koşusu):
// Faz 17 pentest 2026-06-22'de makine yükü nedeniyle pipeline'dan çıkarılmıştı; geriye yalnız bir bilgi
// mesajı basıp KOŞULSUZ `phase-17-complete` yazan bir kabuk kaldı. Doğrulama özeti "atlama olayı yok +
// tamamlandı olayı var → geçti" mantığıyla çalıştığı için, HİÇBİR tarama yapılmadığı hâlde ekranda
// "✅ Doğrulandı: … Sızma testi" görünüyordu. HTTP sunan her projede sahte yeşil.
//
// YZLLM kararı (2026-08-03, ürün amacı "hiçbir katmanda güvenlik açığı olmasın"): sızma testi OTOMATİK
// koşsun ama HIZLI profille (faz sonunda geliştirme sunucusu zaten ayakta; yalnız yüksek/kritik şablonlar).
// Tam kapsamlı tarama 🛡️ butonunda kalır. Koşamadığı durumda ARTIK "geçti" demez — görünür atlama yazar.

/** Kararın girdisi — hepsi çağıranda ölçülür, burada I/O yok. */
export interface Phase17Input {
  platform: NodeJS.Platform;
  /** Çalışan yerel sunucu bulundu mu (tarama hedefi). */
  devServerAlive: boolean;
  /** nuclei kurulu mu — ortak kurucunun kurulum denemesinden SONRA ölçülür (prompt 42; index.ts runPhase17Pentest). */
  nucleiInstalled: boolean;
  /** katana kurulu mu — yoksa yalnız kök sayfa taranır (kapsam dürüstçe bildirilir). */
  katanaInstalled: boolean;
  /** Kaynak son taramadan beri değişmedi mi (docs-stamp/kaynak özeti). Bilinmiyorsa false. */
  sourceUnchanged?: boolean;
  /**
   * 2026-11-28 (prompt 30): uygulamayı açma DENENDİ ve olmadı (arayüzü boru hattı kurmuş projede) → neden.
   * Bu atlama nötr değildir: MyCL'in kapatabileceği boşluk (hüküm sayar). Verilmezse eski `no_dev_server`.
   */
  devServerStartFailed?: string;
}

/**
 * Atlama sınıfı — doğrulama özetinin ve otomatik iş açmanın davranışını belirler:
 *  - not_applicable: gerçekten uygulanamaz/gereksiz → nötr (sarı uyarı YANLIŞ alarm olurdu)
 *  - installable_gap: araç kurulunca çözülür → mevcut "aracı kur + kapıyı koştur" işi otomatik açılır
 *  - gap: gerçek boşluk ama otomatik iş açmak gürültü olur → yalnız görünür sarı
 */
export type Phase17SkipClass = "not_applicable" | "installable_gap" | "gap";

export type Phase17Decision =
  | { run: true; crawl: boolean }
  | { run: false; auditDetail: string; userMsg: string; klass: Phase17SkipClass };

/**
 * SAF: deterministik sıra. Her "koşmuyor" dalı GÖRÜNÜR bir neden taşır — sessiz atlama yok, "geçti" yok.
 */
export function decidePhase17(inp: Phase17Input): Phase17Decision {
  if (inp.platform !== "darwin" && inp.platform !== "linux") {
    return {
      run: false,
      auditDetail: "unsupported_platform",
      userMsg:
        "⏭ Sızma testi atlandı — tarama araçları yalnız macOS ve Linux'ta destekleniyor. Bu boyut DOĞRULANMADI.",
      klass: "not_applicable",
    };
  }
  if (!inp.nucleiInstalled) {
    // `missing_command` biçimi bilinçli: mevcut isToolInstallableSkip bunu tanır → "aracı kur + kapıyı
    // gerçekten koştur" işi otomatik kuyruğa girer (kullanıcıya karar bırakılmaz).
    return {
      run: false,
      auditDetail: 'missing_command cmd="nuclei"',
      userMsg:
        "⏭ Sızma testi atlandı — `nuclei` kurulu değil. Bu boyut DOĞRULANMADI; aracı kurup taramayı koşturmak için iş açıyorum.",
      klass: "installable_gap",
    };
  }
  if (!inp.devServerAlive && inp.devServerStartFailed !== undefined) {
    return {
      run: false,
      auditDetail: `dev_server_start_failed ${inp.devServerStartFailed}`.trim().slice(0, 240),
      userMsg: `⏭ Sızma testi atlandı — uygulama açılamadı (${inp.devServerStartFailed.slice(0, 160)}). Bu boyut DOĞRULANMADI.`,
      klass: "gap",
    };
  }
  if (!inp.devServerAlive) {
    // Sunucu ayağa kalkmadıysa asıl sorun tarama değil, uygulamanın çalışmaması — onun kendi görünür yolu
    // ve kendi işi var. İkinci bir iş açmak aynı sorunu iki kez kuyruklar (gürültü).
    return {
      run: false,
      auditDetail: "no_dev_server",
      userMsg:
        "⏭ Sızma testi atlandı — tarama için çalışan bir uygulama bulunamadı. Bu boyut DOĞRULANMADI.",
      klass: "gap",
    };
  }
  if (inp.sourceUnchanged) {
    return {
      run: false,
      auditDetail: "unchanged_since_last_scan",
      userMsg: "➖ Sızma testi: kaynak son taramadan beri değişmedi — yeniden taranmadı.",
      klass: "not_applicable",
    };
  }
  return { run: true, crawl: inp.katanaInstalled };
}

/**
 * SAF: tarama koşamadığında (`runDast` `ok: false`) `phase-17-skipped` ayrıntısı. Prompt 109 (koşu 82): nuclei işletim
 * sistemince başlar başlamaz durdurulduysa ayrıntı `killed_at_start tool="nuclei"` ile başlar → hüküm onu
 * `blockedTools` ile bir kez sayar ("işletim sistemi engelledi: …, nuclei"). Öteki nedenler (`killed_by_signal`,
 * zaman aşımı, araç hatası…) bugünkü `scan_failed …` biçiminde kalır ve güvenlik atlaması sayılır; ikisi de PARTIAL.
 */
export function pentestFailureDetail(res: {
  error?: string;
  progress?: { percent: number; requests: number; total: number };
}): string {
  if (res.error === "killed_at_start") return 'killed_at_start tool="nuclei"';
  return (
    `scan_failed ${res.error ?? ""}` +
    (res.progress ? ` ${res.progress.percent}% (${res.progress.requests}/${res.progress.total} requests)` : "")
  ).trim();
}
