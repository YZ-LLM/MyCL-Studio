<img width="976" height="1096" alt="610782287-2a471953-4ec7-48c7-9f87-1dc2b893c35b" src="https://github.com/user-attachments/assets/b09afda3-5f9b-47a7-ac73-4b88946e0af0" />

# MyCL Studio

MyCL Studio, bir yazılım projesini Claude modelleriyle baştan kuran ya da var olan bir projeyi değiştiren masaüstü uygulamasıdır. Ne istediğini Türkçe yazarsın; MyCL isteği netleştirir, spec yazar, kodu ve testleri yazdırır, ardından kalite kapılarını kendisi koşturur. Sonucu üç değerden biriyle bildirir: tamamlandı, kısmî ya da başarısız.

Üç parçadan oluşur: Tauri masaüstü kabuğu ([src-tauri/](src-tauri/)), React arayüzü ([src/](src/)) ve fazları yöneten Node orkestratörü ([orchestrator/](orchestrator/)). Modellere Claude Code aboneliğiyle (`claude` komutu) ya da Anthropic API ile ulaşır.

## Ne yapar

- İsteğini iş listesine alır; birden çok iş varsa ayırır ve sırayla işler.
- Ayarlar'daki "⚡ İş parçaları ve paralel iş kümeleme" ayarı açıksa bir mesajdan çıkan ayrı işleri ve Faz 2'nin sonucundaki her ayrı işi iş parçası olarak kuyruğa ekler. Parçalar Faz 7'ye kadar sırayla koşar (mesajın parçaları Faz 1'den, Faz 2'nin parçaları Faz 3'ten); kapsamı ayrık parçaların kodu izole git worktree'lerinde paralel yazılıp birleştirilir, küme kurulamazsa nedeni sohbete ve denetim kaydına yazılır. Birleşik sonuçta tam test takımı ve kabul ölçütlerinin testleri bir kez koşar, sonra kalite fazları; düşüş tek bir parçaya bağlanırsa o parça Faz 0 ile ayıklanır. Bölünen iş bütün parçaları bitince tamamlanır.
- Faz 3'te her iş ve iş parçası için ayrı süre tahmini verir, kayıt yetersizse bunu söyler. Her işin ve her faz geçişinin tahmini, süresi ve sonucu `.mycl/is-parcalari.csv` ve `.mycl/is-parcasi-fazlari.csv` dosyalarına yazılır.
- Her işi 17 fazlık bir akıştan geçirir: niyet, brif, spec, arayüz, veritabanı, kod, risk incelemesi ve kalite kapıları.
- Lint, test, güvenlik ve performans kapılarını dil modeli kullanmadan, gerçek komutlarla koşturur; düşen kapıyı bir kez kendisi düzeltmeyi dener.
- Kodu yazan ajanı bir kum havuzunda çalıştırır ve test düzeneğini gevşeten düzeltmeleri reddeder. Var olan bir testin beklentisi değiştirilerek, bir kural kod içi işaretle susturularak ya da ölçü ayarı gevşetilerek kapı geçilemez; davranış değişecekse ya da güvenlik bulgusu yanlış alarmsa sorulur. Onaylanan spec sonradan değiştirilemez; değişirse onaylı hâli geri yazılır.
- Arayüz kurduğunda uygulamayı açar ve Faz 6'da senin incelemeni bekler.
- Her işin başında süre tahmini verir; iş bitince tahmini gerçekle karşılaştırır. Planlayan ve denetleyen işler güçlü, kodu yazan ve düzelten işler dengeli modelle koşar; kodu yazan model kendi işini denetlemez.
- Ayarlar'da güçlü ve dengeli sınıfın her birine ayrı efor ve ayrı ultracode kutusu verilebilir. Ultracode yalnız abonelikte geçerlidir ve bugün yalnız Faz 3, 4 ve 7 ajanına verilir; öteki çağrılara neden verilmediğini MyCL sohbete bir kez yazar ([modeller ve süre](docs/modeller-ve-sure.md)).
- Spec onaylanınca kod yazılmadan önce dosya planı çıkarılır ve iş sonunda plana uyum ölçülür.
- Risk incelemesini (Faz 9) kodu yazan modelden farklı bir modele yaptırır; inceleme bu değişikliğin eski davranışı bozup bozmadığına da bakar. Faz 9'dan sonra yapılan düzeltmelerin farkı akış sonunda, sonuçtan önce yeniden bu incelemeden geçer; geçemezse sonuç "Tamamlandı" olmaz. Şartnamenin kapsam dışı bıraktığı bir korumayı bulunca sana şimdi sorup sormayacağına o anki duruma bakarak kendisi karar verir ve kararın gerekçesini yazar (gerekçesiz karar bozuk sayılır: soru sorulmaz, koruma eklenmez, görünür uyarı çıkar); sorarsa yanıtını («Ekle» ya da «Ekleme») bekler ve aynı akışta işler. Şartnamede adı geçmeyen bir korumayı "kapsam dışı" sayan bulguyu yakalar: şartnamenin dışlamadığı koruma düzeltilir, dışlanan şey eklenmez; doğrulama hükmü okunamayan bulgular ayrı sayılır ve görünür ([Faz 9](docs/fazlar.md)).
- Ne yaptığını `.mycl/audit.log` denetim kaydına yazar; sonuç bu kayıttan hesaplanır.
- Her model çağrısının girdisini ve modelin düşüncelerini `.mycl/trace.log` günlüğüne yazar. Sağdaki **📜 Kayıtlar** düğmesi bütün kayıtları zaman sırasıyla gösterir ve içlerinde arar; seçtiğin metne sağ tıklayıp yazdığın fikir Enter ile sohbete gider, koşan işi durdurmaz.
- Ayarlar → Özellikler → "🖥️ Faz 8 kod yazarı" ayarında bilgisayarındaki Ollama modellerini listeleyip birini seçebilirsin; model adı Ollama'nın kendi listesinden gelir, MyCL'de sabit yazılı değildir. Seçersen Faz 8'de testleri uzak model, planın üretim dosyalarını o yerel model yazar; yazamadığı dosya ya da geçemediği test görünür iletiyle uzak modele geçer. macOS'ta ısı bekçisi betiği MyCL ile gelir: sen terminalde başlatırsın, ısı ağır düzeye çıkınca Düşük Güç Modu'nu açar; Faz 8 yerel modelle başlarken bekçi çalışmıyorsa MyCL uyarır ([modeller ve süre](docs/modeller-ve-sure.md#faz-8-kod-yazarı)).
- Varsayılan olarak modellerle doğrudan Türkçe konuşur; arada çevirmen yoktur (Ayarlar → Özellikler → "Türkçe" kapatılırsa modeller İngilizce çalışır ve çevirmen devreye girer).

Baştan bilinmesi gerekenler: macOS ve Linux'ta çalışır, Windows desteklenmez. 19 stack profili vardır ama destek en derin Node ailesindedir. MyCL'in kendi koşturduğu test, lint ve derleme komutları kum havuzu dışında, senin kullanıcı yetkilerinle çalışır ([güvenlik sınırları](docs/guvenlik.md)). MyCL'in ajanları kişisel `~/.claude/CLAUDE.md` kurallarını okumaz; proje içindeki `CLAUDE.md` okunur. Kendi MCP sunucuların ve claude.ai bağlayıcıların da MyCL'in ajanlarına yüklenmez; her ajan yalnız rolünün gerektirdiği yerleşik araçları görür.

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

İlk açılışta Ayarlar penceresi açılır ve "Modeller" sekmesinde ana modeli seçmeni ister. API anahtarı girmek isteğe bağlıdır; boş bırakırsan MyCL yalnız abonelikle çalışır. Sonra bir proje klasörü seçip sohbet kutusuna ne istediğini yazarsın. Paket üretme, masaüstü kısayolu ve öteki komutlar [kurulum ve geliştirme](docs/kurulum-ve-gelistirme.md) belgesindedir.

## Fazlar

| # | Faz | Ne yapar |
|---|---|---|
| 0 | Hata Ayıklama | Bildirdiğin hatanın kök nedenini bulur ve çözüm önerir. |
| 1 | Niyet Toplama | Ne istediğini netleştirir. |
| 2 | Hassasiyet Denetimi | Niyeti sekiz boyutta zenginleştirir, proje türünü belirler. Sonuçta birden çok ayrı iş varsa, paralel çalışma ayarı açıkken onları iş parçalarına böler. |
| 3 | Mühendislik Brifingi | Brif yazar, çalışacak fazları ve süre tahminini önerir. İsteğin var olan neleri bozacağını önceden gösterir; bozulacak bir şey varsa kod yazılmadan sana sorar. |
| 4 | Spec Yazımı | Kabul ölçütleriyle mühendislik spec'ini yazar. |
| 5 | UI Yapımı | Arayüzü yazar, uygulamayı başlatır ve tarayıcıda açar. |
| 6 | UI İnceleme | Arayüzü senin incelemene sunar ve kararını bekler; arayüz onayından sonra değişirse inceleme bir kez daha istenir. |
| 7 | Veritabanı Tasarımı | Veritabanı şemasını tasarlar. |
| 8 | BDD + TDD Uygulama | Önce testleri, sonra kodu yazar; yapı planı varsa kabul ölçütü başına ayrı oturumlarda, her dilimin testini MyCL koşar. |
| 9 | Risk İncelemesi | Riskleri inceler, düzeltilmesi gerekenleri hemen düzeltir. |
| 10 | Lint | Projenin lint aracını ve MyCL'in kod kalitesi denetimlerini koşturur. |
| 11 | Sadeleştirme | Ürün kodundaki kopyayı ölçer (proje 6 aylık olunca devreye girer). |
| 12 | Performans | Projeyi derler, performansı ölçer. |
| 13 | Güvenlik | Güvenlik taramalarını koşturur. |
| 14 | Birim Testler | Birim testlerini koşturur. |
| 15 | Entegrasyon Testleri | Entegrasyon testlerini koşturur. |
| 16 | E2E Testler | Tarayıcıda uçtan uca testleri koşturur. |
| 17 | Sızma Testi | Çalışan uygulamada hızlı sızma taraması yapar (proje 6 aylık olunca devreye girer). |

## Ayrıntılı belgeler

- [Akış ve fazlar](docs/fazlar.md): bir işin nasıl ilerlediği, fazların ayrıntılı tablosu, ajan rolleri.
- [Arka uçlar, modeller ve süre](docs/modeller-ve-sure.md): abonelik ve API, iş türüne göre model seçimi, süre tahmini, faz süre bütçeleri.
- [Doğrulama kapıları ve hüküm](docs/kapilar-ve-hukum.md): kapı listeleri, ek taramalar, sonucun nasıl hesaplandığı.
- [Güvenlik sınırları](docs/guvenlik.md): kum havuzu, korunan dosyalar, bilinen sınırlar.
- [Hafıza, öğrenme ve diskteki dosyalar](docs/hafiza-ve-dosyalar.md): MyCL'in neyi nerede tuttuğu.
- [Arayüz ve elle başlatılan akışlar](docs/arayuz.md): ekranlar, düğmeler, güvenlik taraması ve bakım turu.
- [Kurulum, çalıştırma ve geliştirme](docs/kurulum-ve-gelistirme.md): kurulum adımları, komutlar, stack profilleri, geliştirme kapısı, proje düzeni.
- Değişiklik geçmişi: [CHANGELOG.md](CHANGELOG.md) ve git kaydı.

## Lisans ve katkı

Depoda lisans dosyası yoktur; `package.json` ve `src-tauri/Cargo.toml` da lisans alanı taşımaz.

Katkıda bulunmadan önce [geliştirme](docs/kurulum-ve-gelistirme.md#geliştirme) bölümünü oku: her değişiklikten sonra `npm run check` koşar (derleme, testler, arayüz tip kontrolü, sızıntı ve eski iddia taraması); aynı denetim her push'ta CI'da da koşar.
