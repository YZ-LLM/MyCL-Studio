[English](README.md) · **Türkçe** (bu sayfa)

<img width="976" height="1096" alt="610782287-2a471953-4ec7-48c7-9f87-1dc2b893c35b" src="https://github.com/user-attachments/assets/b09afda3-5f9b-47a7-ac73-4b88946e0af0" />

# MyCL Studio

**MyCL Studio ile yazılan kodu elle incelemeniz gerekmez; proje kalite kontrollerinden temiz geçer.**

Yapay zekâ modelleri kod yazabiliyor ama adım atlıyor, unutuyor, sınamadan "bitti" diyor. MyCL modeli kesin bir çerçeveye alır ve bu iki iddiayı şöyle karşılar:

- **Önce anlar, sonra yazar.** İsteği netleştirir, şartname yazar, onayınızı alır. İstemediğiniz şeyi ne sorar ne ekler.
- **Sıra bozulmaz.** İş 17 fazdan sırayla geçer. Bir faz bir şeyi ölçemezse (projede aracı yok, bir ayar kapatıyor ya da projeye uymuyor) bu sohbette söylenir ve doğrulama özeti onu doğrulanmadı, projeye uymuyorsa uygulanamaz diye gösterir. Kopya kod ve performans her zaman MyCL'in stack bağımsız kendi denetimleriyle de ölçülür; projenin kendi aracı yoksa da bu fazlar ölçer.
- **Söze değil ölçüme bakar.** Modelin "yaptım" dediği her şeyi MyCL kendisi ölçer: testler, güvenlik taraması, çalışan uygulama.
- **Yazan denetlemez.** Kodu bir model yazar, başka bir model hata arar; testlerin kendisi de sınanır.
- **Bırakmaz.** Bir ölçüm tutmazsa sebebini bulur, düzeltir, yeniden ölçer. Güvenlik bulgusu geçiştirilemez. Sınırı: bir faz süre bütçesini doldurursa yeni deneme başlamaz; iş durur ve bunu açıkça söyler.
- **Var olanı bozmaz.** Çalışan projeye yeni istek geldiğinde eski davranışlar korunur.

Ölçülen süreler (eski bir derlemeyle yapılan deneme koşularından; söz değil ölçüm): var olan projede istek başına yaklaşık 20–30 dakika, yeni projede yaklaşık 55 dakika.

Üç parçadan oluşur: Tauri masaüstü kabuğu ([src-tauri/](src-tauri/)), React arayüzü ([src/](src/)) ve fazları yöneten Node orkestratörü ([orchestrator/](orchestrator/)). Modellere Claude Code aboneliğiyle (`claude` komutu) ya da Anthropic API ile ulaşır.

## Fazlar

| # | Faz | Ne yapar |
|---|---|---|
| 0 | Hata Ayıklama | Bildirdiğin hatanın kök nedenini bulur ve çözüm önerir. |
| 1 | Niyet Toplama | Ne istediğini netleştirir; yalnız istediğin şeyi yapmak için gereken belirsizliği sorar, istemediğin özelliği sormaz ve eklemez. |
| 2 | Hassasiyet Denetimi | Niyeti sekiz boyutta zenginleştirir, proje türünü belirler. Sonuçta birden çok ayrı iş varsa, paralel çalışma ayarı açıkken onları iş parçalarına böler. |
| 3 | Mühendislik Brifingi | Brif yazar, çalışacak fazları ve süre tahminini önerir. İsteğin var olan neleri bozacağını önceden gösterir; istemediğin bir şey bozulacak ya da değişecekse kod yazılmadan sana sorar (isteğin kendisinin istediği değişiklik ya da kaldırma yeniden sorulmaz). |
| 4 | Spec Yazımı | Kabul ölçütleriyle mühendislik spec'ini yazar. İstek bir özelliği kaldırıyor ya da değiştiriyorsa onu anlatan yardım ve kılavuz metinleri, eski testler ve doğrulama dosyaları aynı işin kapsamındadır; bunlar için soru sorulmaz, "bilinen çelişkiyle bırakılır" denmez. Kaldırılan özellik ya da sonraki bir istekte değeri değişen ölçüt (ör. 10 gün → 7 gün) sonraki isteklerin var olan davranış listesinde yer almaz. |
| 5 | UI Yapımı | Arayüzü yazar, uygulamayı başlatır ve tarayıcıda açar. |
| 6 | UI İnceleme | Arayüzü senin incelemene sunar ve kararını bekler; arayüz onayından sonra değişirse inceleme bir kez daha istenir. |
| 7 | Veritabanı Tasarımı | Veritabanı şemasını tasarlar. |
| 8 | BDD + TDD Uygulama | Önce testleri, sonra kodu yazar; yapı planı varsa kabul ölçütü başına ayrı oturumlarda, her dilimin testini ve eski testlerin korunduğunu MyCL ölçer. Planın silinecek dediği dosyaları kod yazılmadan önce MyCL kendisi yedekli siler (ajanlar dosya silemez). Onaylı şartname bir değeri açıkça değiştiriyorsa (ör. 14 gün yerine 21 gün) yalnız o değerle değişen eski test satırları soru sorulmadan geçer; soru gerekirse etkilenen bütün eski testler için tek soru sorulur ve aynı işte aynı dosyanın aynı değişikliği ikinci kez sorulmaz. MyCL'in yazdığı her yeni test dosyası (düşman testi dahil) Faz 8'de güvenlik taramasından ve Faz 10'un kod kalitesi kuralından geçer, Faz 10 ve 13'ten önce orada onarılır. Onaylı şartnamenin kaldırdığı ya da değiştirdiği ölçütün önceki doğrulama testleri yazara adıyla verilir; Faz 16'da düşmeden bu istekte güncellenir (yine de kaçan olursa Faz 16'da düşer ve MyCL onu orada onarır; eski test değişikliği soru gerektirmez, onarımın sorulmadan seçilmesi aşağıdaki kapı düşmesi kuralına göredir). Kaldırılan özelliğin yardımcısı ve kalan testlerdeki salt çağrıları gidince eski test sorusu sorulmaz. |
| 9 | Risk İncelemesi | Riskleri inceler, düzeltilmesi gerekenleri hemen düzeltir. Onaylı şartname bir özelliği kaldırıyor ya da değiştiriyorsa MyCL'in o özelliğe ait kendi doğrulama testlerini silmek ya da güncellemek şartname onaylı sayılır; ilgisiz eski testi silmek ya da zayıflatmak yine reddedilir. Faz 8'in bıraktığı eski test güncellemelerinin kararı burada kayda geçer; gerileme incelemesi onlar için okunabilir hüküm vermezse Faz 9 geçmez, böylece akış sonu emniyeti şartnamenin istediği güncellemeyi geri yüklemez. Faz 9'dan sonra MyCL yaşayan belgeleri (uygulama içi yardım, kullanım kılavuzu, özellik listesi) projedeki güncel kopyalardan tazeler ve onaylı şartnamelerin değiştirdiği değerleri (ör. 10 gün → 7 gün) listeler, eski metin yeniden yazılır; Faz 10–17 o adımın yazdıklarını da sınar, PASS biten iş belgeleri de yeşil bırakır. |
| 10 | Lint | Projenin lint aracını ve MyCL'in kod kalitesi denetimlerini koşturur. |
| 11 | Sadeleştirme | Ürün kodundaki kopya kodu MyCL'in stack bağımsız kendi denetimiyle ölçer (TypeScript projesinde dilin aracıyla kullanılmayan dışa aktarımları da). Ölçülen değer sohbete ve denetim kaydına yazılır. |
| 12 | Performans | Projeyi derler; ardından paket boyutunu, yabancı anahtarlarda eksik veritabanı indekslerini ve sayfa performans skorunu MyCL'in stack bağımsız kendi denetimleriyle ölçer (projenin kendi ölçüm komutu varsa onu da koşar). Sayfa skoru, bu fazda yapılan ve MyCL'in kendisinin açtığı üretim derlemesinde ölçülür (veri istekleri çalışan uygulamaya gider): skor 90'ın (Lighthouse'un "iyi" bandı) altındaysa faz düşer (bütçe dosyası yalnız rapor kipine alınmadıysa) ve MyCL ürünü hızlandırarak onarır (onarımın seçimi aşağıdaki kapı düşmesi kuralına göredir); ölçüm gevşetilmez. Sayfa olarak açılacak böyle bir derleme yoksa geliştirme sunucusu eskisi gibi ölçülür (temele göre gerileme ve eski düşük alt sınır 25); bu düşürmezse sayfa skoru geçti değil ölçülemedi diye bildirilir. Eksik indeks de hemen düşürür (bütçe dosyası paket boyutuna tavan koyduysa onu aşan paket de); skor ve paket boyutunda kayıtlı temele göre belirgin gerileme de düşürür. Ölçülen değerler sohbete ve denetim kaydına yazılır. |
| 13 | Güvenlik | Güvenlik taramalarını koşturur; güvenlik bulgusu kabul edilerek geçilmez, çözülür. |
| 14 | Birim Testler | Birim testlerini koşturur. |
| 15 | Entegrasyon Testleri | Entegrasyon testlerini koşturur. |
| 16 | E2E Testler | Tarayıcıda uçtan uca testleri koşturur. Düşünce kayıt düşen testlerin adlarını taşır, hata analizine geçen testler değil düşen testlerin adları ve hata iletileri gider; genel bir kalite denetimi (ör. erişilebilirlik) gerçek bir kusurda düşerse test gevşetilmez, ürün düzeltilir. |
| 17 | Sızma Testi | Çalışan uygulamada hızlı sızma taraması yapar (proje 6 aylık olunca devreye girer). Tarama MyCL dışından kesilirse önce aynı ayarla, sonra düşük yükle yeniden denenir; hiçbir zaman geçti sayılmaz. |

Fazlar sırayla yürür: bir faz ancak öncekiler kapandıysa başlar. Sırası gelmemiş ileri bir faz istenirse (kenar çubuğu, model kararı, düzeltme) akış kapanmamış ilk fazdan sürer ve nedeni sohbete yazılır; istek saklanır ve faz sırası gelince koşar. Kapanmış bir faza geri dönmek serbesttir. Faz 1 her zaman tek yoldan başlar; akış sonu (hüküm, özet) yalnız Faz 17 kapanınca koşar ([ayrıntı](docs/fazlar.md#nasıl-çalışır)).

Bir kapı düşerse MyCL kendi projesindeki onarımı sana sormadan seçer (Oto-cevap kapalı olsa da): bütün meşru yaklaşımları olasılık sırasıyla dener, her denemeden sonra kapıyı yeniden ölçer, tutmayanı o sorun için bir daha denemez. Onarım istediğin şeyi geri almaz: onayladığın şartname eski testten üstündür; eski davranışı doğrulayan test güncellenir. Onaylı şartnamenin açıkça kapsadığı şu eski test değişiklikleri soru sorulmadan geçer: yalnız şartnamenin değiştirdiği değerle değişen eski test satırları (ör. 14 gün yerine 21 gün), şartnamenin kaldırdığı ya da değiştirdiği ölçütün MyCL doğrulama testleri, planın sildiği modülün testleri ve MyCL'in daha önce yazdığı doğrulama testinde beklentiler aynı kalan yalnız güvenlik düzeltmesi. Bunların dışındaki eski test değişikliği sorulur (ör. şartnamenin kaldırdığı özellik için senin yazdığın test); bütün böyle testler için tek soru sorulur ve aynı işte aynı değişiklik ikinci kez sorulmaz. Uygulama kodu eski hâline döndürülmez. Eski test yine de onaysız değiştiyse MyCL onu hükümden önce eski hâline getirir ve testleri yeniden koşar; testler kırılırsa bu gerilemedir ve uygulama onarılır. Seçim ve sonucu sohbete değil denetim kaydına yazılır. Ayrıntı: [Kapılar ve hüküm](docs/kapilar-ve-hukum.md).

Onay sorusunda "Revize" seçilince belgenin tamamı açılır: istediğin yerleri alıntılayıp altına fikrini yazarsın, alıntılar birikir ve "Gönder" hepsini tek seferde MyCL'e yollar. Revizeden sonra belge hiç değişmediyse bu sohbete yazılır ([ayrıntı](docs/arayuz.md)).

İlk onay sorusu Faz 4 şartnamesidir: Faz 1, 2 ve 3 sonunda onay sorulmaz, üretilen özetler sohbete bilgi olarak yazılır ve akış sürer; koşacak fazlar da sorulmadan bir satırla söylenir. Düzeltmek istediğin bir şey varsa Faz 4 onayında "Revize" ile söylersin. Netleştirme sorusu onay sorusu değildir ve daha önce gelebilir: Faz 1 istek belirsizse sorar, Faz 3 istek istemediğin bir şeyi bozacak ya da değiştirecekse kod yazılmadan sorar.

## Kurulum ve ilk çalıştırma

Gerekenler: macOS ya da Linux, Node 22 veya üstü, Rust (`cargo`) ve Tauri'nin sistem kütüphaneleri.

```bash
bash setup.sh
```

[setup.sh](setup.sh) eksik olanı kurmayı dener: Node paketleri, Rust, Tauri bağımlılıkları, güvenlik araçları (`nuclei`, `katana`, `gitleaks`, `osv-scanner`, `semgrep`) ve Playwright tarayıcısı. Abonelikle çalışmak istersen Claude Code aracını ayrıca kurup oturum aç:

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

```bash
claude auth login
```

Uygulamayı başlat:

```bash
npm run tauri dev
```

İlk açılışta Ayarlar penceresi açılır ve "Modeller" sekmesinde ana modeli seçmeni ister. API anahtarı girmek isteğe bağlıdır; boş bırakırsan MyCL yalnız abonelikle çalışır. Sonra bir proje klasörü seçip sohbet kutusuna ne istediğini yazarsın. Arayüz metinleri ve MyCL'in yanıtları bugün Türkçedir. Paket üretme, masaüstü kısayolu ve öteki komutlar [kurulum ve geliştirme](docs/kurulum-ve-gelistirme.md) belgesindedir.

## Lisans ve katkı

Depoda lisans dosyası yoktur; `package.json` ve `src-tauri/Cargo.toml` da lisans alanı taşımaz.

Katkıda bulunmadan önce [geliştirme](docs/kurulum-ve-gelistirme.md#geliştirme) bölümünü oku: her değişiklikten sonra `npm run check` koşar (derleme, testler, arayüz tip kontrolü, sızıntı ve eski iddia taraması); aynı denetim her push'ta CI'da da koşar.
