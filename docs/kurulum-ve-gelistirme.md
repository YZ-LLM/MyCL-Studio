# Kurulum, çalıştırma ve geliştirme

[← README](../README.md)

## Kurulum

Gerekenler: macOS ya da Linux, Node 22 veya üstü, Rust (`cargo`) ve Tauri'nin sistem kütüphaneleri. Windows desteklenmez; CI da yalnız macOS ve Ubuntu üzerinde derler.

```bash
bash setup.sh          # veya: npm run setup
```

[setup.sh](../setup.sh) kurulu olanı atlar, eksik olanı kurmayı dener:

| Adım | Ne kurar |
|---|---|
| Paket yöneticisi | macOS'ta Homebrew yoksa Homebrew. Linux'ta apt ya da dnf kullanılır. |
| Node | Node 22 veya üstü (brew, NodeSource üzerinden apt, ya da dnf). Kurulamazsa betik durur. |
| Rust | `rustup` ile Rust. `cargo` yoksa betik durur. |
| Tauri bağımlılıkları | macOS'ta Xcode Command Line Tools. Linux'ta yalnız apt ile webkit2gtk-4.1, gtk3, librsvg2, appindicator3 ve derleme araçları. |
| Node paketleri | Kökte ve `orchestrator/` içinde `npm install`. |
| Güvenlik araçları | `nuclei`, `katana`, `gitleaks`, `osv-scanner` (macOS'ta brew; brew yoksa ya da başarısız olursa, `go` kuruluysa `go install`), `semgrep` (macOS'ta brew, yoksa pipx ya da pip). |
| Tarayıcı | Playwright Chromium. |
| nuclei şablonları | `nuclei -update-templates`. |

Betiğin kendi başına bitiremediği işler: Homebrew kurulumu etkileşimsiz çalışır ve parola soramaz, yönetici parolası gerekiyorsa başarısız olur (o durumda Homebrew elle kurulmalıdır, yoksa macOS'ta dört güvenlik aracı da kurulmaz); Linux'ta bazı adımlar `sudo` şifresi ister; Xcode Command Line Tools kurulum penceresi açar ve betik onu beklemez; dnf kullanan Linux'ta Tauri kütüphaneleri kurulmaz, yalnız uyarı verilir; Linux'ta `go` yoksa dört güvenlik aracı kurulmaz. Kurulamayan bir araç için betik durmaz, elle kurma komutunu uyarı olarak yazar.

`setup.sh`, `claude` komut satırı aracını (Claude Code CLI) kurmaz. Abonelikle çalışmak için bu araç gerekir; yoksa Otomatik mod doğrudan Anthropic API'yi kullanır ([Arka uçlar ve modeller](modeller-ve-sure.md#arka-uçlar-ve-modeller)). Kurmak için Anthropic'in kurulum betiği kullanılır, ardından `claude auth login` ile oturum açılır:

```bash
curl -fsSL https://claude.ai/install.sh | bash
```
 MyCL aracı `~/.local/bin`, `~/.claude/local`, `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin` ve oturum kabuğunun PATH'inde arar.

## Çalıştırma

| Komut | Ne yapar |
|---|---|
| `npm run tauri dev` | Orchestrator'ı derler, Vite geliştirme sunucusunu açar, masaüstü penceresini başlatır. |
| `npm run dev:browser` | Arayüzü Tauri olmadan düz tarayıcıda açar (tarayıcı köprüsü ve Vite birlikte). Orchestrator'ı kendisi derlemez; önce `npm --prefix orchestrator run build` gerekir. |
| `npm run tauri build` | Paket üretir: macOS `.app`, Linux `.deb` ve AppImage. |
| `npm run desktop-icon` | Masaüstüne kısayol koyar (macOS `.app` bağlantısı, Linux `.desktop` dosyası). Önce `npm run tauri build` ile üretilmiş paket ister; paket yoksa hata verip durur. |
| `npm run deploy` | Orchestrator'ı derler, orchestrator testlerini çalıştırır, paketi üretir ve `/Applications` altına kopyalar; var olan sürümü `.prev` adıyla saklar (yalnız macOS). `deploy:fast` testleri atlar, `deploy:rollback` saklanan sürümü geri getirir. Kaynak dosyalar son kurulumdan beri değişmediyse derleme atlanır ve build numarası aynı kalır; değiştiyse numara 1 artar (uygulamanın CFBundleVersion alanı, `.deploy-state` dosyasında tutulur). `-- --force` değişiklik olmasa da yeniden derletir. |

İlk açılışta ana ajan modeli seçilmemişse Ayarlar penceresi proje seçme ekranının üstünde kendiliğinden açılır ve "Modeller" sekmesinde model seçimi istenir. "API Keys" sekmesi isteğe bağlıdır: boş bırakılırsa MyCL yalnız abonelikle çalışır. Anahtar girilecekse "Translator API Key" ve "Main API Key" birlikte girilmelidir; "Orkestrator Ajan API Key (opsiyonel)" boş kalırsa Main anahtarı kullanılır. Anahtarlar ortam değişkenlerinden de okunur: `MYCL_API_KEY_TRANSLATOR` ve `MYCL_API_KEY_MAIN` tanımlıysa `secrets.json` içindeki değerin önüne geçer; ikisi de bulunmazsa yedek olarak `ANTHROPIC_API_KEY` kullanılır. Sonra "Proje Klasörü Seç" ekranı gelir: yeni ya da boş bir proje için "📁 Yeni Klasör Seç", var olan bir proje için "📂 Proje Aç (Mevcut Projeyi Entegre Et)". Seçilen klasör açıldıktan sonra o pencerede değiştirilemez; başka bir proje için "➕ Yeni Pencere" kullanılır.

Anahtarlar depoya yazılmaz. `secrets.json` macOS'ta `~/.mycl/`, Linux'ta `~/.config/mycl/` altında durur ve izni `0600` olur; `~/.mycl` ve `MYCL_HOME` kuralları [Diskte ne nerede durur](hafiza-ve-dosyalar.md#diskte-ne-nerede-durur) bölümündedir.

## Stack profilleri

Stack, bir projenin dili ve paket yöneticisi demektir. MyCL bunu proje kökündeki dosyalardan bulur (`package.json` ve kilit dosyası, `pyproject.toml`, `Cargo.toml`, `go.mod`, `pubspec.yaml` ...). Profil, o stack için komut tablosudur: kurma, çalıştırma, derleme, test, lint, performans, güvenlik, güncelleme komutları, proje türüne göre E2E komutu, varsayılan port ve eksik bağımlılık hata imzaları. Profiller [assets/profiles/](../assets/profiles/) altında, yükleyici [orchestrator/src/profile-loader.ts](../orchestrator/src/profile-loader.ts) içindedir.

19 profil vardır: `node-npm`, `node-yarn`, `node-pnpm`, `node-bun`, `deno`, `python-pip`, `python-poetry`, `python-uv`, `rust`, `go`, `ruby`, `php`, `maven`, `gradle`, `elixir`, `dart`, `flutter`, `swift`, `dotnet`. Eşleşen dosya yoksa stack `unknown` olur.

Destek her stack'te aynı derinlikte değildir:

- En dolu profil Node ailesidir. Dilin kendi aracıyla sadeleştirme komutu (`ts-prune`) yalnız dört Node profilinde tanımlıdır. Yalnız değişen dosyalara lint komutu (`lint_scoped`) Node ve Python (`python-pip`, `python-poetry`, `python-uv`) profillerinde tanımlıdır, ama bu daraltma şu an kullanılmaz ([Doğrulama kapıları](kapilar-ve-hukum.md#doğrulama-kapıları)). Kurulum klasörü (`deps_dir`) Node profillerinde `node_modules`, `dart` ve `flutter` profillerinde `.dart_tool`, `elixir` profilinde `deps`, `php` profilinde `vendor`, `python-pip` profilinde `.venv` olarak tanımlıdır.
- Node dışı projelerde başlatma komutu kökteki `Procfile`'ın `web:` satırından gelir (varsa profilin tahmininden önce denenir); MyCL onu proje kökünden, bağımlılık klasörünün `bin`'i PATH'teyken koşar ve portu `PORT` değişkeninde verir, uygulama `PORT`'u dinler. Node projelerinde `Procfile` yok sayılır (betik tespiti aynen).
- `python-pip` projenin sanal ortamında (`.venv`) koşar: her kapı komutu önce ortamı kurar (yoksa `python3 -m venv .venv`), pytest, ruff ve pip-audit'i eksikse oraya kurar, `requirements.txt` varsa onu da kurar; testler, lint ve güvenlik taraması `.venv/bin/` üzerinden koşar. Bunun için venv modülü olan bir `python3` gerekir; yoksa kurulum görünür biçimde düşer, kapı komutlarında ise hazırlık düşüşü kod bulgusu sayılmaz, kapı görünür biçimde atlanır (çıkış 127). `.venv` değişen dosya sayılmaz, geri almada silinmez ve yedeğe kopyalanmaz; MyCL'in açtığı git deposunda `.gitignore`'a yazılır. `tests/integration` klasörü yoksa ya da boşsa (pytest "hiç test toplanmadı", çıkış 5) Faz 15 görünür biçimde atlanır (çıkış 127, nedeni iletide); kırık entegrasyon testi kapıyı düşürür. Semgrep ve MyCL'in kendi taramaları `.venv`, `venv`, `site-packages` ve `__pycache__` klasörlerine girmez.
- Prototip, aynı stack'te yeni ve boş bir proje başlarken kopyalanan hazır başlangıç dosyalarıdır. Depoda hazır gelen iki prototip de `node-npm` içindir: `node-npm_react_next` tam çalışan bir projedir; `node-npm_typescript_react_next` yalnız yapılandırma dosyalarından oluşan bir iskelettir.
- Diğer stack'lerde MyCL büyük ölçüde profildeki komutları çalıştırır. Profilde komutu olmayan boyut o stack'te dilin kendi aracıyla ölçülmez: `dart`, `deno`, `flutter` ve `swift` profillerinde güvenlik komutu yoktur; 13 profilde performans komutu, Node dışındaki 15 profilde sadeleştirme komutu yoktur.
- Bu boşluklar için Faz 11 (Sadeleştirme), Faz 12 (Performans) ve Faz 13 (Güvenlik), profil komutu olmasa da dilden bağımsız taramalar çalıştırır. Ölçecek bir şey yoksa tarama "temiz" sayılmaz, görünür biçimde atlanır. Tarama listesi [Doğrulama kapıları](kapilar-ve-hukum.md#doğrulama-kapıları) bölümündedir.

## Geliştirme

Her değişiklikten sonra çalıştırılacak tek komut `npm run check`'tir ([scripts/check.sh](../scripts/check.sh)). Bir adım düşerse betik 1 ile çıkar. Atlanan bir adım varsa özet satırı bunu ayrıca söyler.

| Adım | Ne denetler |
|---|---|
| 1 | Orchestrator derlemesi (`tsc`) |
| 2 | Orchestrator testleri (`vitest`) |
| 3 | Arayüz tip denetimi (`tsc --noEmit`) |
| 4 | Git'in izlediği dosyalar arasında `secrets.json`, `auth.json`, `.env`, `.key`, `.pem` adlı dosya ya da `sk-ant-` ile başlayan anahtar var mı |
| 5 | Eskimiş ifadeler taraması |
| 6 | MyCL'in kendi semgrep kurallarının geçerliliği; ayrıca Faz 10'un hata yutma kuralları örnek dosyalarda (`scripts/semgrep-fixtures/swallowed-error.js` ve `swallowed-error.py`) tam olarak işaretli satırları raporluyor mu (Python: yalnız gövdesi tek bir `pass` ya da `...` olan except bulgu; yeniden fırlatma, değer döndürme, günlüğe yazma bulgu değil; `else`/`finally` kuyrukları da kapsanır) (gerekçesi işleyicinin gövdesine yorum olarak yazılmış `catch` ve `.catch(...)` serbest, boş `catch` ve boş `.catch(...)` bulgu). `semgrep` yoksa yerelde atlanır, CI'da düşer; CI semgrep'i sabit sürümle (`semgrep==1.187.0`) kurduğu için orada adım hep çalışır. |
| 7 | Kodun kullandığı her dış aracı `setup.sh` kuruyor mu |
| 8 | Her ölçüm boyutu ya tüm profillerde tanımlı ya da dilden bağımsız bir taramaya sahip mi |
| 9 | İzlenen kaynak ve şablon dosyalarında (`orchestrator/src`, `orchestrator/*.mjs`, `orchestrator/test`, `assets/templates`) ham denetim karakteri (sekme, satır sonu ve satır başı dışında 0x00-0x1F) var mı; varsa dosya ve satırıyla düşer. Bilinçli kullanım kaçış dizisiyle yazılır (`"\0"`, `"\x1f"`) |
| 10 | Fonksiyon boyu ([scripts/function-size.mjs](../scripts/function-size.mjs)): MyCL'in kendi kaynağında hiçbir fonksiyon 200 kod satırını geçemez. Git'in izlediği `.ts .tsx .mts .cts .js .jsx .mjs .cjs` dosyaları ölçülür; `prototypes/` altı ve `.d.ts` hariç. Hedef projelerin kapılarına bu sınır eklenmez. Boy, işlevin ilk simgesinden (JSDoc ve baştaki yorum hariç) son satırına kadar üzerinde en az bir simge bulunan satırların sayısıdır: yalnız yorum ya da boşluk olan satır sayılmaz, çok satırlı metin sabitinin her satırı sayılır, iç içe işlevin satırları dıştakine de sayılır. Tek muafiyet: test dosyasında doğrudan `describe` ya da `suite` çağrısına verilen geri çağrı ölçülmez (`it`, `test` ve kanca geri çağrıları ölçülür). Bugün sınırı geçen 30 işlev betiğin içindeki listede bugünkü boyunda dondurulur: listeye giriş eklenmez, tavan yükseltilmez; boy küçülünce tavan aynı değişiklikte indirilir, 200'e inen giriş silinir; taşınan ya da adı değişen işlevin yolu ve adı güncellenir. Liste gerçekle uyuşmazsa (tavanı aşan, tavanın altına inen, 200'e inen ya da artık olmayan giriş) adım düşer. İkinci kural: 80 kod satırını geçen fonksiyon kendi dosyasında durur. Birim, dosyanın en üst düzeyindeki her deyimdir (fonksiyon, sınıf, değişken bildirimi, dışa aktarım ifadesi; sınıf ve nesne tek birimdir). İçinde, iç içe olanlar dahil, boyu 80'i geçen en az bir işlev bulunan birim büyüktür. Bir dosyada en çok bir büyük birim bulunur; aynı dosyadaki küçük yardımcılar serbesttir. Boy ve `describe` muafiyeti aynıdır. Bugün birden çok büyük birim taşıyan 13 dosya ikinci listede bugünkü sayılarıyla dondurulur; kuralları birinci listeninkiyle aynıdır (sayı 1'e ya da 0'a inince giriş silinir). Betik her koşuda önce iki kuralın kendi sınamasını yapar; ölçülecek dosya yoksa ya da bir dosya çözümlenemezse "temiz" demez. Rust kabuğu (`src-tauri/src`) bu adımla ölçülmez; betik bunu her koşuda yazar. |

CI ([.github/workflows/check.yml](../.github/workflows/check.yml)) `main`'e her push'ta ve her pull request'te Ubuntu üzerinde `npm run check` çalıştırır; ayrıca macOS ve Ubuntu üzerinde Tauri kabuğunu `cargo check` ile derler.

Testler `orchestrator/` altındaki `*.test.ts` dosyalarıdır, çoğu [orchestrator/test/](../orchestrator/test/) içindedir. Tek başına: `npm --prefix orchestrator test`. [e2e/](../e2e/) betikleri (`npm run e2e:smoke`, `e2e:tour`, `e2e:faz11`) arayüzü `orchestrator/node_modules` içindeki Playwright ve Chromium ile tarayıcıda sürer; CI'da çalışmaz, elle çalıştırılır. `smoke` hiçbir faz çalıştırmaz ve model ücreti doğurmaz; `tour` ve `faz11` küçük bir model ücreti doğurabilir. `e2e:faz11` prompt 256'dan beri çalışmıyor: boş projede Faz 11'e çift tıklayıp onay sorusunu bekler, ama fazlar sırayla yürüdüğü için bu soru artık açılmaz (istek saklanır, akış Faz 1'den başlar) ve betik 60 saniye sonra düşer ([ayrıntı](../browser-bridge/README.md)).

**Deneme anahtarı `MYCL_TRIAL_SKIP_PHASE_9`.** Yalnız deneme içindir, inceleme yapılmaz. MyCL süreci bu ortam değişkeni `1` iken başlatılırsa Faz 9 (risk incelemesi) o süreçte koşmaz: akış Faz 9'a gelince denetim kaydına `phase-9-skipped` (neden `trial_switch MYCL_TRIAL_SKIP_PHASE_9=1`) ve sohbete bir ileti yazar, Faz 10'dan sürer. Risk kararları, düzeltme dağıtımı ve Faz 9'dan sonraki odaklı inceleme de koşmaz; Faz 3'ün süre tahmini Faz 9'u atlanacak sayar. Akış sonu hükmü KISMİ olur ve nedeni hükümde ve akış özetinde yazar, incelemesiz geçiş tam geçiş sayılmaz. Değişken yoksa ya da `1` dışında bir değerdeyse davranış aynıdır; Ayarlar'da ve arayüzde karşılığı yoktur.

**Deneme anahtarı `MYCL_TRIAL_RUN_AGE_GATED`.** Yalnız deneme içindir. MyCL süreci bu ortam değişkeni `1` iken başlatılırsa Faz 11 ve Faz 17 proje yaşına bakmadan koşar (genç projede bile); her biri için denetim kaydına `age-gate-trial-bypass` ve sohbete bir kez "deneme anahtarı: yaş kuralı uygulanmıyor" satırı yazılır, Faz 3 süre tahmini de bu iki fazı koşacak sayar. Değişken yoksa ya da `1` dışında bir değerdeyse yaş kuralı aynen geçerlidir; Ayarlar'da ve arayüzde karşılığı yoktur.

**Ekransız koşu betiğinde insan yanıtı (`--human-dir`).** `orchestrator/harness.mjs` (`npm run e2e -- …`) önerisiz soruyu, yalnız kullanıcının cevaplayacağı soruyu ve serbest metne açık soruyu (MyCL'in insana bıraktığı tercih ya da alan bilgisi sorusu; öneri taşısa da) cevaplamaz ve çıktıdaki `unansweredQuestions` listesine yazar. `--human-dir <klasör>` verilirse bu soru insana taşınır: betik `<klasör>/<kimlik>.question.json` dosyasını (kimlik, tam metin, seçenekler, serbest yanıt açık mı) yazar, `İNSAN YANITI BEKLENİYOR` satırını basar ve `<kimlik>.answer.txt` dosyasını bekler. Yanıt seçeneklerden biriyle birebir aynıysa (soru serbest yanıta açıksa her metin) aynı koşuya gönderilir; değilse gönderilmez, dosya `.answer.rejected.txt` adını alır, neden görünür yazılır ve bekleme sürer. Yanıtlanan sorunun dosyaları `answered/`, MyCL'in kendisi kapattığı sorununki `closed/` altına taşınır. Klasör proje klasörünün içinde olamaz; bekleme süresi betiğin süre sınırından düşülür. Bayrak yoksa betiğin davranışı ve çıktısı aynıdır.

Bu depoda çalışan yapay zeka ajanlarının uyduğu kurallar [CLAUDE.md](../CLAUDE.md) dosyasındadır.

## Proje düzeni

```
src/              React arayüzü
src-tauri/        Rust ile yazılmış Tauri masaüstü kabuğu
orchestrator/     Node orchestrator: src/ kaynak, test/ testler, kökte .mjs denetim betikleri
assets/           stack profilleri, ajan istemleri, şablonlar, semgrep kuralları, çeviriler
prototypes/       golden prototipler: yeni projeye kopyalanan başlangıç dosyaları
browser-bridge/   arayüzü Tauri olmadan tarayıcıda çalıştıran köprü
e2e/              tarayıcıda uçtan uca betikler
scripts/          check.sh, function-size.mjs, deploy.sh, desktop-icon.sh
```
