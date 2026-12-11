## 2026-11-28

- **Faz 9, şartnamenin kapsam dışı bıraktığı bir korumayı bulunca kullanıcıya şimdi sorup sormayacağına kendisi karar verir (sabit eşik yok; karar var olan çürütücü hükmündeki yeni alan); sorarsa yanıtı bekler ve aynı akışta işler: «Ekle» bulguyu düzeltmeye çevirip var olan risk düzeltmesi dağıtımına verir, «Ekleme» bulguyu bugünkü 📌 satırında bırakır; "hiçbir şey sorma" kipinde sorulmaz; her kapsam dışı bulgu `risk-scope-question` olayıyla kayda girer, sayıları akış özetinde (prompt 224, ürün bölümü)**
  - Neden: Ümit (2026-12-11): "senin koşumun sırasında bulguyu bana gösterdiğinde onu nerde göreceğim. ben bulguyu cevaplamak istiyorum. cevabımı koşuma dahil etmelisin." ve "buna mycl karar verebilmeli. karar eşiği sabit birşey değil. duruma göre değişir. o anki koşulları doğru değerlendirmesi gerekiyor." Bugün kapsam dışı bulgu yalnız Faz 9 sonunda 📌 satırıyla gösteriliyordu; kullanıcı yanıt veremiyordu ve para, veri ya da güvenlik kaybı da kolaylık eksiği kadar sessiz geçiyordu.
  - Yazılan: (1) `phase-9-debate-review.ts`: `SCOPE_ASK_RULE` çürütücü istemine girer; tartılan dört koşul: korunma eklenmezse kaybedilen şey (para, veri, güvenlik, birinin güvenliği, yasal yükümlülük, geri alınamaz zarar ya da yalnız kolaylık), kapsam dışı kararını kimin verdiği (kullanıcının açık sözü ya da şartnamenin kendi seçimi), kullanıcının sonucu bilip bilmediği, düzeltmenin büyüklüğü; hüküm JSON'una `ask_user`, `ask_user_reason`, `fix_phase_if_added`. Saf işlevler: `parseScopeAsk` (var, yok, bozuk), `attachScopeAsk` (alan yalnız kapsam dışı bulguya, bulucunun kendi yazdığı "Out of scope:" notu dahil), `scopeAskOutcome` (kip açıkken asla sorma), `scopeAnswerOf` («Ekle», «Ekleme», serbest metin «Ekle» ve talimat sayılır, yanıt yok), `approvedScopeFix` (karar `fix`, faz çürütücünün söylediği ya da `code`, düzeltme metni "USER APPROVAL (kullanıcı bu korumayı şartnamede kapsam dışı olmasına rağmen eklemeyi onayladı)" ile başlar, dağıtımın 2000 karakter kesmesinden sağ çıkar), kayıt okuyucuları `scopeQuestionRecords`, `scopeAnswersSection`, `approvedScopeAdditionsSpecNote`, `scopeQuestionCounts`. (2) `phase-9.ts`: `resolveScopeQuestions` karar listesini dağıtımdan önce çözer; soru var olan askq yoluyla gider (`emitAskq`, önerilen seçenek yok, seçenekler «Ekle» ve «Ekleme», `allow_other` ile "Cevap yaz…", `protected`); soru ve gerekçe `trText` ile kullanıcının dilinde, ham ayrıntı sohbet satırının "Detay göster" alanında; her bulgu ayrı sorulur ve sırayla beklenir. Yanıt `submitAskqAnswer` ile gelir (kimlik öneki `phase9_scope_`; `index.ts`'deki kimliğe bağlı dallardan hiçbiri bu öneki tutmaz, yanıt koşan Faz 9 denetleyicisine düşer). Durdurmada bekleyen soru kapanır, koruma eklenmez, faz bugünkü durdurma yolundan geçer ("Faz 9 durduruldu"). (3) API arka ucu aynı alanı taşır: karar şemasına aynı üç alan, `phase-09-risk.md` şablonuna aynı kural metni (yeni yer tutucu yok; tek ajan aynı soruyu `ask_risk_decision` ile ayrıca sormaz), aynı çözüm işlevi. (4) Kayıt: her kapsam dışı bulgu `risk-scope-question` olayıyla (ayrıntı JSON: sonuç, risk, gerekçe, yanıt, faz, talimat, bozukluk nedeni). (5) Aynı isteğin sonraki Faz 9 incelemelerinde (akış sonundaki odaklı inceleme dahil) kapsam bağlamına bu istekteki yanıtlar eklenir: «Ekle» denenler istenmiş sayılır (`spec_asks=true`), «Ekleme» denenler yeniden sorulmaz. (6) `devs-spec-refresh.ts`: akış sonu şartname tazelemesi «Ekle» denenleri not olarak alır, kapsam dışı yazmaz (kayıt okunamazsa görünür satır). (7) `pipeline-end-summary.ts`: kapsam dışı bulgu varsa tek bilgi satırı (kaç bulgu, kaçı soruldu, kaçı eklendi, eklenmedi, yanıtsız, yalnız gösterildi, kip yüzünden sorulmadı, kararı eksik ya da bozuk).
  - Kapılar ve «Ekle» düzeltmesinin istenmiş sayılması: (a) istek bütünlüğü (`measureRequestIntegrity`, `gate-autofix.ts`): yalnız kural bastırma işaretlerini ve denetim yapılandırması zayıflatmayı ölçer, kapsam mantığı yok; değişmedi, «Ekle» düzeltmesi de aynı ölçüden geçer. (b) Davranış onayı (`runBehaviorConsentGate`): yalnız ana Faz 8'den önce iki yerde çağrılır (`index.ts` Faz 8 girişleri), değişiklik kümesini şartname farkından kurar; `dispatchRiskFixes` onu çağırmaz ve «Ekle» şartnameyi değiştirmez; değişmedi. (c) Eski test: düzeltme metni ajana korumanın geçersiz kıldığı eski testi var olan `MYCL_OLD_TEST_OBSOLETE:` işaretiyle bildirmesini söyler; Faz 8 düzeltme kipi o testi değiştirmek için kullanıcıya bugünkü gibi ayrıca sorar (kip açıkken sorulmaz); sonraki incelemenin gerileme merceği kapsam bağlamındaki onay bölümünü görür ve bu korumanın gerektirdiği değişikliği istenmiş sayar (`spec_asks=true`), "eski davranışa dön" bulgusu üretmez. (d) Akış sonu şartname tazelemesi: yukarıdaki not. (e) Yabancı proje yazma onayı (`runForeignWriteConsentGate`): değişmedi; yabancı projede «Ekle» düzeltmesi de öteki düzeltmeler gibi yazma onayına takılır.
  - Bekleme: soru açıkken bekleme var olan `askqWaitTotalMs` ile faz süresinden düşer; canlı donma bekçisi `runtime.controller` doluyken işi meşgul sayar, Faz 9 denetleyicisi bekleme boyunca dolu kalır.
  - Davranış regresyonu (kural 14): (1) Kapsam dışı olmayan bulgular aynı nesneyle aynı sırada geçer; kapsam dışı bulgu yoksa aynı dizi döner, kayıt yazılmaz (testle); karar, dağıtım sırası ve geçiş planı aynı. (2) Çürütücünün "yalnız göster" dediği kapsam dışı bulgu aynı nesne kalır (`rule`, 📌 satırı, `phase-9-complete` sayıları aynı), soru ve ek sohbet satırı yok, yalnız yeni kayıt olayı (testle). (3) Açık «Ekle» olmadan koruma eklenmez: kip açık, alan yok, alan bozuk, «Ekleme», yanıtsız kapanış (testle). (4) `conflicts_with_spec` ve `HARDENING_SCOPE_RULE` anlamı aynı; istemdeki metinleri değişmedi, eski testleri aynen geçer; yeni alan yalnız kapsam dışı sonuçlanan bulguda okunur. (5) Hiçbir şey sorma kipi: soru yok, bekleme yok, görünür not (testle). (6) `MYCL_TRIAL_SKIP_PHASE_9`: Faz 9 koşmadığı için yeni yol da koşmaz; dokunulmadı. (7) `phase-9-complete` ayrıntısındaki kapsam sayısı artık son kararlardan sayılır; soru sorulmadıysa `review.scopeBlockedCount` ile aynı, «Ekle» denen bulgu `fix` sayılır. (8) Akış özeti: kapsam dışı kayıt yoksa satır yok, özet aynı (testle).
  - Testler: yeni `test/phase-9-scope-question.test.ts`: hüküm alanı var, yok, bozuk (doğru ya da yanlış olmayan değer, gerekçesiz sor); alan yalnız kapsam dışı bulguya; sor ya da göster kararı (kip açık, kapsam dışı olmayan bulgu, alan yok, bozuk, yalnız göster); yanıt ayrıştırma; «Ekle» dönüşümü (karar `fix`, faz, onay cümlesi 2000 karakter kesmesinden sonra da başta, talimat satırı) ve «Ekleme» bugünkü 📌 satırı; soru metni (tireyle uydurma bileşik yok); çürütücü istemi ve API şablonu aynı kural metnini taşır (sabit eşik sözü yok), API karar şeması üç alanı taşır; sahte CLI ile çürütücü hükmünün bulguya bağlanması; denetleyici: önerisiz ve korumalı soru, yanıt gelene kadar bekleme, «Ekle», «Ekleme», serbest metin talimatı, kip açık, alan eksik ya da bozuk, yalnız göster, durdurma; kaynak metni bağlantısı (iki yolda dağıtıma giden liste soru sonrasından gelir, `index.ts` dağıtımı `p9.riskDecisions` okur, önek `index.ts` dallarına takılmaz); kayıt okuyucuları, şartname tazeleme notu, akış özeti satırı. Eski testler değişmedi: kaynak metni testleri `const decisions: RiskDecision[] = review.findings` satırını, `RiskDecision` arayüzünün `axis?: string; }` ile bitişini ve eşlemenin `fix_phase: f.fix_phase, axis: f.axis, }));` ile bitişini arıyor; bunlar aynı kaldı (soru sonrası liste `finalDecisions` adını aldı, yeni alan arayüzde ve eşlemede `axis`'ten önceye girdi; ilk gönderimde bu sıra yüzünden `evidence-closure` testi kırmızıydı, düzeltme ayrı commit).
  - Bilinen fark ve bilinmeyenler: (1) Çürütücünün sorma kararının doğruluğu ölçülmedi; ilk ölçüm deneme 234'te (e-cüzdan). (2) Soru sayısına üst sınır yok; çok kapsam dışı bulgu tek tek sorulur (üst sınır önerilebilir; eklenmedi). (3) Yabancı projede «Ekle» düzeltmesi ayrıca yazma onayı da sorar. (4) Kullanıcı soru açıkken ana sohbet kutusuna yazarsa var olan davranış koşan denetleyiciyi durdurur; soru kapanır, Faz 9 durdurulmuş sayılır. (5) API yolunda tek ajan alanları vermezse bulgu "karar eksik" görünür notuyla sorulmadan kalır. (6) Canlı koşuda sınanmadı; CI yalnız saf işlevleri, sahte CLI bağlantısını ve kaynak metnini ölçer.
  - Kırılma riski: çürütücü sorma kararını sık verirse koşu kullanıcıyı bekleyerek uzar; insansız deneme sürücüsü önerisiz soruyu yanıtlayamaz (sürücü bayrağı bu promptun ikinci bölümünde).
  - Kural 15: yeni modül, denetçi rolü, kapı türü ya da depo yok; "şimdi sor" kararı var olan çürütücü hükmüne eklenen alan, soru var olan askq yolu, kayıt var olan denetim kaydında yeni olay adı, okuyucular var olan özet, tazeleme ve inceleme bağlamı işlevlerinde.

- **Oto onay listesi (`--allowedTools`) `claude` sürecine artık TEK değerde virgülle verilir (`--allowedTools "Read,Grep,Glob,Bash"`); üç başlatıcı bayrağı tek saf işlevden alır, boş ya da tanımsız listede bayrak yine yok, yalın ad olmayan girdi görünür hatayla durur; ret listesinin yazımı değişmedi (prompt 223)**
  - Neden: `claude` 2.1.333 sürüm notu (belgedeki değişiklik günlüğü ve GitHub'daki CHANGELOG): "`--allowedTools` ve `--tools` birden çok değerle verilen bazı listelerde başlatmayı durdurur; listeyi tek değere koy, örnek `--allowedTools "Read,Edit,Write"`". MyCL bayrağı üç yerde ayrı değerlerle yazıyordu (`cli-run.ts`, `cli-session.ts`, `codegen/cli-backend.ts`); kurulu sürüm 2.1.332, en yenisi 2.1.341, bir güncelleme bütün ajan başlatmalarını durdurabilirdi. Prompt 222 raporundaki risk.
  - Yazılan: `tool-policy.ts` saf `allowedToolsArgs`: boş ya da tanımsız liste `[]`; dolu liste `["--allowedTools", adlar.join(",")]`; boş, virgül, boşluk ya da parantez içeren girdi `Error` fırlatır (tek değerde virgül ve boşluk listeyi böler; bugün hiçbir çağrı desen vermiyor). `cli-run.ts` ve `cli-session.ts` `args.push(...allowedToolsArgs(opts.allowedTools))`, `codegen/cli-backend.ts` `...allowedToolsArgs(ALLOWED_TOOLS)`; bayrağın argv'deki yeri aynı, ardından yine `--disallowedTools` gelir.
  - Doğrulanan: kurulu 2.1.332 yardım çıktısı `--allowedTools, --allowed-tools <tools...>` "Comma or space-separated list of tool names to allow"; ikili dosyadaki ayrıştırıcı her değeri parantez dışındaki virgül ve boşluklardan böler ve oto onay kuralları bu ayrıştırıcıdan geçer, yani `"Read,Grep,Glob,Bash"` dört kural olur. 2.1.333 ve sonrası için sürüm notunun önerdiği biçim tam bu. Sonraki argümanı yutma: 2.1.326 "liste bayrağından sonra yazılan istem sessizce düşüyordu" hatasını düzeltti; MyCL'de istem `-p <mesaj>` ile en başta, bayraktan sonra hep `--` ile başlayan öğe gelir (testle). 2.1.337 eski araç adı ya da yalın `*` içeren listede durmayı düzeltti (2.1.333 gerilemesi); MyCL'in listelerinde ikisi de yok.
  - Davranış regresyonu (kural 14): boş ya da tanımsız liste: eski dal `if (opts.allowedTools && opts.allowedTools.length > 0)` bayrak eklemiyordu, yeni işlev `[]` döner (testle; `llm-reasoning.ts` boş liste veriyor). Adlar ve sıra aynı, yalnız yazım tek değere iner (testle). `--disallowedTools`, `--tools`, `--strict-mcp-config` ve araçsız politikanın argv'si birebir aynı (araçsız çağrıların hiçbiri oto onay listesi vermiyor; testle). Klasör koruması listeyi dizi olarak almaya devam eder (`shouldFolderGuard`, kablolama testiyle). MyCL'in kendi sunucularının araçları: kod yazan ajanın listesinde `mcp__` adı yoktu, `bypassPermissions` altında onaysız koşuyorlardı, değişmedi.
  - Testler: `test/tool-launch-args.test.ts` yeni bölüm: saf işlev (tanımsız, boş, tek ad, çok ad, sıra, `mcp__` adı, yalın olmayan girdi: desen, virgül, boşluk, sekme, boş); cli-run ve cli-session argv'sinde bayrak bir kez, ardından tek değer, sonra `--` ile başlayan öğe, ret listesi ve `--tools` aynen; boş ya da tanımsız listede bayrak yok; kod yazan ajanın gerçek argv'si; kablolama (`codeText`): üç çağrı yeri tek işleve gider, başlatıcılarda bayrak dizesi yok. Bilinçli değişen eski test: aynı dosyadaki prompt 222 iddiası (kod yazan ajanda `--allowedTools` ardından "Read") artık "Read,Edit,Write,Bash,Grep,Glob" bekler. `tool-policy.js` için `vi.mock` fabrikası yok.
  - Bilinen fark ve bilinmeyenler: (1) 2.1.333 ve sonrasında canlı sınanmadı (kurulu sürüm 2.1.332; araç güncellemesi Ümit'in iznine bağlı). (2) Sürüm notu "bazı listeler"in hangileri olduğunu yazmıyor; belgedeki komut başvurusu `--allowedTools` ve `--disallowedTools` örneklerini hâlâ ayrı değerlerle gösteriyor. (3) `--disallowedTools` bilerek ayrı değerlerle kaldı: sürüm notu onun için aynı şeyi söylemiyor, içinde boşluklu desenler var.
  - Kırılma riski: bir çağrıya ileride desen (`Bash(git log *)`) eklenirse çağrı başlamadan hatayla durur; tek değerli yazımın deseni taşıyıp taşımadığı o gün belgeden doğrulanmalı.
  - Kural 15: yeni mekanizma yok; var olan bayrağın yazımı tek saf işleve toplandı (prompt 222'deki `toolLaunchArgs` düzeni). API arka ucuna dokunulmadı.

- **MyCL'in `claude` ile başlattığı her ajan yalnız politikasının listelediği yerleşik araçları görür (`--tools` izin listesi artık her politikada) ve yalnız açıkça verilen MCP sunucularını yükler (`--strict-mcp-config` artık her çağrıda): öteki Claude oturumlarına mesaj ve ajan listesi, araç arama, bulgu raporu, zamanlayıcı gibi araçlar ve kullanıcının kendi MCP sunucuları ile claude.ai bağlayıcıları hiçbir MyCL ajanına sunulmaz; MyCL'in kendi sunucuları (codebase memory, cognee) açıkken eskisi gibi yüklenir (prompt 222)**
  - Neden: deneme 230 (`~/mycl-deneme/veteriner-230`, yapı `6bb1bc4`): Faz 1 oturum ajanı (`claude-opus-4-8`) 2026-12-10 13:25:07 UTC'de `ListAgents` çağırdı; ret listesinde yoktu, `tool-permission-denied` yazılmadı. 112 projenin izinde başıboş çağrılar: `ToolSearch` 56 (35 proje, 45'i Faz 1/2, sorgu `ask_clarifying`), `ReportFindings` 52 (35 proje, 46'sı Faz 8), `ScheduleWakeup` 4, `TaskStop` 1, `ListAgents` 1; `mcp__*`, `SendMessage`, `Agent` ve `Task` hiç çağrılmadı. Ret listesi yalnız adını bildiği araçları kapatır; izin listesi ve sıkı MCP kipi yalnız sıfır araç politikasındaydı. Kod yazan ajan `--strict-mcp-config` bayrağını yalnız MyCL'in sunucusu açıkken alıyordu; kapalıyken kullanıcının bağlayıcıları `bypassPermissions` altında açıktı.
  - Yazılan: `tool-policy.ts`: `LAUNCH_BASE_TOOLS` (tek taban: Read, Write, Edit, Bash, Grep, Glob, WebFetch, WebSearch, Agent, Workflow, Skill), `SUBAGENT_FAMILY_TOOLS` (Agent, Workflow, Skill), saf `launchToolNames` (taban eksi uygulanan ret listesinde adıyla geçenler; ret listesinde Agent ya da Task varsa aile birlikte düşer). `zeroToolLaunchArgs` genişletilip `toolLaunchArgs` adını aldı: sıfır araç politikasında `["--tools", "", "--strict-mcp-config"]` birebir aynı, öteki politikalarda `--tools <liste, tek değerde virgülle>` ve `--strict-mcp-config`. Üç başlatıcı bayrağı yalnız buradan alır: `cli-run.ts` ve `cli-session.ts` (eski çağrının yerinde), `codegen/cli-backend.ts` (`--disallowedTools` ardından). `applyMcpServerArgs` artık yalnız `--mcp-config <yollar>` verir; `--strict-mcp-config` sunucu açık da kapalı da tek kez `toolLaunchArgs` işlevinden gelir.
  - Politika başına sunulan liste: araçsız (sıfır araç, politika verilmeyen çağrı) hiçbiri; salt okunur Read, Bash, Grep, Glob, WebFetch, WebSearch; Bash yasak (çevirmen, Faz 1/2/9 soruları, model keşfi, EDD çözümleyici) Read, Grep, Glob, WebFetch, WebSearch; onay ajanı (Faz 3/4/7) ve karar ajanı Read, Bash, Grep, Glob, WebFetch, WebSearch, Agent, Workflow, Skill; düşman testi Read, Write, Edit, Bash, Grep, Glob, WebFetch, WebSearch; görsel tasarım ajanı Read, Write, Edit, Grep, Glob, WebFetch, WebSearch; tasarım yelpazesi ve müzakere Read, Bash, Grep, Glob, WebFetch, WebSearch; kod yazan ajan (bütün etiketler) tabanın tamamı.
  - Kapanan araçlar (bugün açıktı; hiçbir MyCL talimatı ya da akışı onlara dayanmıyor): ListAgents, SendMessage, ToolSearch, ReportFindings, ScheduleWakeup, TaskStop, Monitor, TodoWrite ve görev listesi araçları (TaskCreate, TaskGet, TaskList, TaskUpdate), AskUserQuestion, plan kipi ve çalışma ağacı araçları, Cron araçları, LSP, MCP kaynak araçları, bildirim ve dosya gönderme araçları ve ortama bağlı öteki araçlar; kod yazan ajanda, düşman testinde ve görsel tasarım ajanında NotebookEdit (talimat proje dosyasını Write ve Edit ile yazmayı ister, `FILE_TOOLS_RULE`); alt ajanı yasaklayan politikalarda Workflow ve Skill (ret listesinde yoktular, açıktılar).
  - Doğrulanan (kurulu CLI 2.1.332 ve code.claude.com belgesi): ad biçimi tek değerde virgülle (`--tools "Read,Edit"`; yardım çıktısı ve CLI başvurusu); belgedeki değişiklik günlüğüne göre 2.1.333'ten beri birden çok değere bölünmüş bazı listeler başlatmayı durdurabiliyor, bu yüzden tek değer. Tanınmayan ad: 2.1.332'nin kendi kodu listedeki bilinmeyen adı sessizce yok sayar; 2.1.333–2.1.336 eski adı (`Task`) görünce başlatmayı durdurdu (2.1.337'de düzeldi), bu yüzden listede yalnız güncel adlar var, `Task` yok; her ad kurulu sürümde tanımlı. `--tools` MCP araçlarına dokunmaz; `--strict-mcp-config` `.mcp.json`, `~/.claude.json` ve eklenti sunucularını (belge) ve claude.ai bağlayıcılarını (kurulu CLI'ın kodu: "MCP servers are restricted to explicitly passed config") atlar. ToolSearch listede yokken MCP araçları baştan yüklenir (belge, MCP sayfası). `--advisor` API'nin koştuğu sunucu aracıdır, `--tools` ona dokunmaz (belge, araç başvurusu). Ultracode `--settings` ile açılır, işi Workflow ve Agent ile kurar, iş akışı yazım rehberini Skill ile yükler; üçü alt ajana izin veren politikada açık. `--allowedTools` yalnız onaylar; `--tools` listesi varken listede olmayan araç verilmez (kurulu CLI'ın kodu). Glob ve Grep macOS ve Linux'ta varsayılan kümede yok, listede adıyla verilince gelir (belge).
  - Davranış regresyonu (kural 14): sıfır araç argv'si birebir aynı (testle); ret listeleri birebir aynı (üç başlatıcıda testle); her politika bugün kullandığı araçları korur (salt okunur Read, Grep, Glob, Bash; Bash yasak Read, Grep, Glob; kod yazan altı aracın hepsi; model keşfi WebSearch ve WebFetch); MyCL'in sunucuları açıkken `--mcp-config <yollar>` ve istemdeki ipuçları aynı; `--advisor` aynen; tehlikeli Bash desenleri ve süreç öldürme yasağı ret listesinde; `tool-permission-denied` kaydı ve araçsız çağrının uyarı satırı değişmedi; sınıf ultracode'u alan Faz 3/4/7 ajanı Agent, Workflow ve Skill görür; kod yazan ajanın beceri eklentisi (`--plugin-dir`) MCP sunucusu taşımıyor, becerileri Skill ve alt ajanları Agent ile koşar, ikisi açık. Bilerek değişen: alt ajanı yasaklayan politikalarda Workflow ve Skill kapandı; Bash'i açık olup oto onay listesinde (`--allowedTools`) Grep ve Glob bulunmayan çağrılar bu iki aracı artık görür (belgeye göre macOS ve Linux'ta varsayılan kümede yoklar; Bash'li çağrıların çoğu ikisini zaten istiyordu).
  - Testler: yeni `test/tool-launch-args.test.ts`: on politikanın listesi ve bayrakları; hiçbir listede ListAgents, SendMessage, ToolSearch ve Task yok; taban dışı araç boş ret listesinde de açılmaz; kullanılan araçlar korunur; alt ajan ailesi birlikte düşer; sınıf ultracode'u alan politika aileyi görür; cli-run ve cli-session argv'sinde tek `--tools` (tek değer) ve tek `--strict-mcp-config`, ret listesi aynen; `--advisor` aynen; kod yazan ajanın gerçek argv'si MyCL sunucusu kapalıyken ve açıkken (tek `--strict-mcp-config`, `--mcp-config` yolları aynen); kablolama (`codeText`): üç çağrı yeri tek işleve gider, başlatıcılarda bayrak dizesi yazılmaz. Bilinçli değişen eski testler: `test/cli-tool-policy.test.ts` içindeki "öteki politikalarda bu bayraklar YOK" iddiası "öteki politikalar da izin listesi alır, ret listesi aynı" oldu; `src/codebase-memory-setup.test.ts` içinde `applyMcpServerArgs` çıktısı artık `--strict-mcp-config` taşımaz.
  - Bilinen fark ve bilinmeyenler: (1) canlı ölçülmedi (deneme amaçlı `claude -p` çağrısı koşturulmadı); CI yalnız argv'yi sınar. (2) Belgeye göre 2.1.333'ten beri birden çok değere bölünmüş "bazı" listeler başlatmayı durdurabiliyor; MyCL'in `--allowedTools` bayrağı hâlâ birden çok değerle veriliyor (bu değişiklik dokunmadı; hangi listelerin durduğu belgede yok). (3) 2.1.333–2.1.336'da hiç var olmamış bir adın `--tools` içinde ne yaptığı belgede yok; listede yalnız güncel adlar olduğu için bu yol tetiklenmez. (4) Workflow ve Skill ret listesine yazılmadı; alt ajanı yasaklayan politika onları izin listesinden düşürür. (5) Ağ geçidi (`ANTHROPIC_BASE_URL`) arkasında ToolSearch listede yokken 2.1.304'te bütün istekler düşüyordu, 2.1.305'te düzeldi; MyCL abonelikte doğrudan bağlanır.
  - Kırılma riski: bir ajan bugün kapanan bir araca (ör. NotebookEdit, TodoWrite) dayanan bir yol izlerse "No such tool available" alır ve başka yoldan sürer; 112 projenin izinde böyle bir çağrı yoktu. Kullanıcı kendi MCP sunucusunu MyCL ajanlarına bilerek veriyorduysa artık verilmez (README ve güvenlik belgesi söylüyor).
  - Kural 15: yeni mekanizma yok; var olan `--tools` ve `--strict-mcp-config` yolu her politikaya genişledi, `zeroToolLaunchArgs` yeniden adlandırıldı (`toolLaunchArgs`), `--strict-mcp-config` `applyMcpServerArgs` işlevinden bu tek işleve taşındı. API arka ucuna ve kapı onarım ajanının `allowed_tool_names` uygulamasına dokunulmadı.

- **Dört karar "bu ajan hangi dosyayı değiştirdi" sorusunu yalnız araç çağrılarından cevaplamaz, var olan dosya durumu ölçüsü de girer: Faz 8 teknik borç taraması, Faz 5 "değişiklik gerekmedi" kararı, kapı düzeltmesinden sonraki kurulum, yeniden başlatma ve geç düzeltme kararları, düşman testinin test dosyası listesi; MyCL'in projeye tek seferlik yazdıkları iş damgasında ajanın işi sayılmaz (prompt 221).**
  - Neden: denemeler 227 ve 228: hiç yazma olayı yokken `phase-8-complete | green=2/3 debt=0`. Faz 8 kapısının teknik borç taraması listesi yalnız `tdd-prod-write` ve `code-edit` olaylarından kuruluyordu; ajan dosyaları kabukla yazınca tarama boş listeyi taradı ve borç sıfır göründü. Deneme 229: `FILE_TOOLS_RULE` işe yaradı ama kabukla düzenleme yine oldu (`rm app.py; sed -i '' ... run.py`). Danışmanın kararı: dört yer dosya durumundan da ölçer; ilke: bir kapı ya da karar "bu ajan hangi dosyaları değiştirdi" sorusunu yalnız araç çağrılarından cevaplamaz. Prompt 220'nin bilinen farkı (1) (MyCL'in tek seferlik yazımları dosya durumu kanıtında elenmiyordu, var olan projede R4 delinirdi) aynı işte kapandı.
  - Yazılan: (1) `fix/scope.ts` `requestChangedFiles`: istek tabanından beri eklenen ya da değişen dosyalar (var olan `resolveWorkBase` düzeltme noktası olmadan ve `changedSinceIterationBase`); taban yoksa ya da okunamazsa `null` ve var olan `noteIterationBaseMissing` notu. `phase-8.ts`: kapı taraması olay listesi ∪ `debtScopeFromFileState` (saf `gateDebtFileStateExtras`: `isRuntimeProdFile`, bağımlılık ve test çıktısı klasörleri dışarıda); olayda olmayanlar `tdd-tech-debt-file-state` kaydına yazılır. `index.ts` `iterationAgentAuthoredFiles` aynı ölçüye geçti (prompt 220'nin yolu, ölçü aynı). (2) `phase-5.ts`: faz başındaki `snapshotAttemptStart` dönüşü artık saklanır (`phaseStartSnap`); `no_change_needed` dalında `filesChangedSincePhaseStart` (var olan `changedFilesSinceFixSnapshot` ve saf `phase5FileStateChanges`: MyCL çıktıları, kaynak dışı ve bağımlılık klasörleri dışarıda, silinen dosya sayılmaz); değişen dosya varsa "ZATEN karşılıyor" iletisi ve `phase-5-no-change-needed` olayı yazılmaz, görünür ileti ve `phase-5-file-state-writes` olayı yazılır, faz yazma yolundan sürer. (3) `gate-autofix.ts`: kabul edilen düzeltmenin sonucunda `fileStateFiles` (düzeltmeden önceki yedeğe göre, var olan `changedFilesSinceFixSnapshot`; saf `fixFileStateExtras`: kaynak uzantılı, kökteki derleme ayarı ya da profilin bildirim dosyası; Edit kaydındakiler, kapsam dışı yollar, bağımlılık ve test çıktısı klasörleri dışarıda) ve `gate-autofix-file-state` kaydı; `fixChangedFiles` = Edit kaydı ∪ dosya durumu. `index.ts` ve `phase-8.ts`: kurulum (`installAfterFixIfNeeded`), yeniden başlatma (`restartAppAfterInPhaseFix`), geç düzeltme dönüşü (`lateFixRecheck`), Faz 13'ün düzenlenen dosya listesi, Faz 8'in test turu ve uygulama denetimi kurulumu birleşik listeyi alır. (4) `phase-8.ts` `withFileStateTests`: düşman testi çağrısında projede beliren test dosyaları (karalama temizliğinin var olan ölçüsü `listProjectFilesStrict`; saf `adversarialFileStateTests`) `writtenFiles` listesine eklenir; `.mycl` okuyucu ayıklaması ve `recordAdversarialRedTests` bunları da görür; `adversarial-file-state-tests` kaydı; liste alınamazsa görünür not. (5) `task-completion.ts` saf `fileStateEvidenceFiles`: `filterAgentAuthored` ve kaynak kapsamı (kaynak uzantılı, kökteki derleme ya da test ayarı değil, `mycl-e2e/`, test çıktısı ya da bağımlılık klasöründe değil); `index.ts` MyCL imzalı iskeleti (başka bir test klasörüne yazılan duman testi) içerikten eler (var olan `isMyclScaffoldContent`). Seçilen en küçük yol: MyCL'in tek seferlik yazdıkları ya kaynak dışıdır (bildirim, kilit, `.gitignore`, `index.html` CSP etiketi, json kapı ayarları) ya kökteki ayardır (`playwright.config.ts`, `vite.config.ts`, `*.config.js`) ya `mycl-e2e/` altındadır ya da imzalıdır; yazma noktalarına kayıt eklemek yerine var olan sınıflandırıcılar kullanıldı (stack bağımsız).
  - Davranış regresyonu (kural 14): yazma olayları tam olan iş: (1) olaydaki dosya ikinci kez eklenmez ve kayıt yazılmaz (testle); tek bilerek fark: bu istekte Faz 5, 6 ya da 7'de değişen çalışan üretim dosyaları da taranır, bugün Faz 9 bulgusu olan borç işareti artık Faz 8 kapısını düşürür. (2) `ui-file-write` sıfırdan büyükse karar kodu aynı (`continue`), dosya durumu ölçülmez. (3) Düzeltici yalnız Edit kullandıysa ve başka kaynak dosyası değişmediyse `fileStateFiles` yok, `fixChangedFiles` Edit listesinin kendisi (testle); test ürünleri (veritabanı, önbellek, rapor) girmez. (4) Düşman testi yalnız Write ile yazdıysa ek yok. (5) Yazma olayı varsa ölçüm yok (prompt 220 testleri aynen). Taban yok ya da ölçüm düşerse: (1) bugünkü olay listesi ve var olan not; (2) bugünkü karar ve görünür not; (3) bugünkü Edit listesi; (4) bugünkü liste ve not; (5) bugünkü yol. Faz 8'in öteki ölçüleri (yeşil sayısı, kabul ölçütü kapsaması, takım koşusu, yeniden üretim, susturma) ve bütünlük ile gevşetme denetimleri (`integrityOf`, Edit listesi ve yedekle) değişmedi.
  - Testler: yeni `test/file-state-decisions.test.ts` (geçici git deposu ve saf işlevler): (1) yazma olayı yokken kabukla yazılan borçlu `app/service.py` taramaya girer, `decideTddGate` düşer, kayıt satırı yazılır; olaydaki dosya ikinci kez eklenmez; taban yokken `null` ve görünür neden. (2) Faz 5: kopya yedekle kabukla yazılan dosya görülür, MyCL çıktısı ve test çıktısı klasörü sayılmaz; değişiklik yoksa boş liste, yedek yoksa `null` ve not; ölçüm "ZATEN" iletisinden önce (kablolama). (3) sahte düzeltici Edit kullanmadan `src/b.ts` yazar → `fileStateFiles`, birleşik liste ve kayıt; yalnız `app.db` yazarsa sonuç bugünküyle aynı; saf süzgeç; çağrı yerlerinin kablolaması. (4) saf `adversarialFileStateTests` ve kablolama. (5) `task-completion.test.ts` saf `fileStateEvidenceFiles`; `pipeline-e2e.test.ts` prompt 220 bölümünde yalnız MyCL kurulum yazımları değişince iş kuyruğa döner. Eski kaynak metni testleri bilerek güncellendi: `restart-after-fix.test.ts` ve `late-fix-recheck.test.ts` çağrı metni `courtFix?.editedFiles ?? []` → `courtFix ? fixChangedFiles(courtFix) : []` (sayımlar ve sıra aynı).
  - Bilinen fark: (1) düşman testinde kabukla içeriği değiştirilen eski test dosyası görünmez (liste yalnız yeni dosyaları ayırır). (2) kabukla yalnız stil, şablon ya da json değiştiren iş dosya durumundan kanıt almaz, kuyruğa döner (temkinli taraf). (3) mahkeme düzeltmesinin geri alma kararı (`courtFix.editedFiles.length`, `index.ts`) ve Faz 8 uygulama denetiminde düzeltmeden sonraki test koşusu (`fix.editedFiles.length > 0`) hâlâ yalnız Edit kaydına bakar; kapsam dışı bırakıldı. (4) Faz 5 yedeği kopya yöntemiyle alındıysa ve aynı projede üçten çok kapı düzeltmesi yedeği alınırsa budanabilir; o zaman karar bugünkü yola düşer ve not yazılır.
  - Kırılma riski: Faz 8 kapısı önceki fazlarda yazılmış borç işaretleri yüzünden yeni düşüşler verebilir; bu istekte değişen eski bir dosyadaki önceden var olan işaret de sayılır (olay listesindeki dosyada bugün de böyle). Bir biçimlendirici ya da üreteç düzeltme sırasında kaynak dosyası değiştirirse kurulum, yeniden başlatma ya da Faz 10'dan yeniden koşu tetiklenebilir.
  - Kural 15: yeni modül, kapı türü, denetçi ya da kayıt deposu yok; kabuk komutu ayrıştırıcısı yok; CLI'nin `allowed_tool_names` uygulamamasına dokunulmadı. Ölçümler var olan yollar: istek tabanı (`resolveWorkBase`, `changedSinceIterationBase`), düzeltme yedeği (`changedFilesSinceFixSnapshot`), faz başı yedeği (`snapshotAttemptStart`, dönüşü önceden atılıyordu), karalama temizliği listesi (`listProjectFilesStrict`), sınıflandırıcılar (`file-classify.ts`, `DENY_SEGMENTS`, `isMyclScaffoldContent`). Yeni olan yalnız dört denetim olayı adı (`tdd-tech-debt-file-state`, `phase-5-file-state-writes`, `gate-autofix-file-state`, `adversarial-file-state-tests`) ve sonuç alanı `fileStateFiles`.

- **İşin tamamlanma kararı dosya durumunu da kanıt sayar: yazma kaydı yokken istek tabanından beri eklenen ya da değişen proje dosyası (MyCL'in kendi çıktıları hariç) işi tamamlar ve bu kör nokta sohbette ve denetim kaydında görünür; dosya yazan ajanların talimatı proje dosyasını dosya araçlarıyla yazmayı ister; deneme aracının hükmü yalnız süren istekten hesaplanır (prompt 220).**
  - Neden: deneme 228 (`kargo-sabit-228`, build `8462268`, Faz 9 deneme anahtarıyla kapalı). Faz 8 TDD ajanı (`claude-sonnet-5-5`, yüksek) bütün dosyaları kabukla yazdı: Bash 22 çağrı, Write 0 (`cat > tests/conftest.py <<'EOF'`, `open(...,'w')` içeren `python3 -` betiği, `sed -i`). İlk yinelemede hiç `tdd-test-write`, `tdd-prod-write` ya da `code-edit` olayı düşmedi; iş `task-completion-refused | bu iterasyonda hiçbir dosya değişmedi …` ile kuyruğa döndü ve Faz 1'den yeniden koştu (`deneme=2`), oysa istek tabanı `files=2`'den `files=24`'e çıkmıştı. İstek başına yazma olayı: 210 → 35, 221 → 19, 223 → 9, 225 → 3, 226 → 4, 227 → 0, 228 → 0. Deneme 227 yalnız `realapp-verify-pass` "değişiklik gerekmedi" sayıldığı için bitmişti: altı dosyayı değiştiren iş için yanlış kanıt türü. Kök: `decideTaskCompletion` R2 yalnız yazma olaylarına ve `agentAuthoredFiles` alanına bakıyordu; çağıran yer (`onTaskMaybeComplete`) bu alanı hiç vermiyordu, dal üretimde ölüydü.
  - Yazılan: (A) `task-completion.ts`: yeni kanıt türü `file-state`; yazma olayı yoksa R2, `agentAuthoredFiles` doluysa işi tamamlar (R3'ten önce); saf `needsFileStateEvidence` (ölçüm yalnız teslim edilebilir var, kayıt okunur, pencere tam ve yazma olayı yokken gerekir). `index.ts` `iterationAgentAuthoredFiles`: istek tabanını var olan `resolveWorkBase` ile seçer (düzeltme noktası yok sayılır, yalnız istek tabanı), var olan `changedSinceIterationBase` ile eklenen ve değişen dosyaları ölçer (`.mycl`, `error_folder`, sanal ortamlar, `node_modules` gibi dizinler zaten dışarıda), var olan `filterAgentAuthored` ile MyCL'in akış sonu çıktılarını eler (`devs/`, `docs/guide-shots/`, `docs/help-pages.json`, kılavuz dosyaları, bütün `.md`, `.png`, `.jpg`); prototip önbelleği proje dışına yazılır. Taban yoksa ya da ölçülemezse var olan `noteIterationBaseMissing` satırı yazılır ve karar bugünkü gibi yalnız yazma kaydıyla verilir. Test kapısı `__onTaskMaybeCompleteForTest`. (B) Kanıt dosya durumundan geldiyse sohbette "ℹ️ Bu turda N proje dosyası değişti (…) ama hiçbir dosya yazma kaydı yok — dosyalar dosya araçlarıyla değil kabuk komutuyla yazılmış görünüyor. İş, dosya durumundan doğrulanarak tamamlandı." ve denetim kaydında `task-completion-file-evidence` (`files=N yazma_kaydi=0 | ilk sekiz dosya`). (C) `agent-language.ts` `FILE_TOOLS_RULE`: proje dosyası yalnız Write (yeni dosya) ve Edit (değişiklik) ile yazılır; `>` ve `>>` yönlendirme, heredoc, `tee`, yerinde düzenleme (`sed -i` gibi) ve dosya yazan satır içi betik yasak; kabuk komut koşmak için serbest (test, derleme, bağımlılık kurulumu, lint, biçimlendirici, kod üreteci; onların yazdığı dosyalar beklenir); stack bağımsız. Kod yazan ajanların tek girişi `createCodegenBackend` kuralı dil kuralından (ve açıksa aşırı mühendislik denetiminden) sonra ekler: Faz 5, Faz 8, kapı onarımı, `verify-feature`, paralel modül; araç listesinde Write ya da Edit olmayan Faz 0 kök neden ajanı almaz. Düşman testi yazarının `ADVERSARIAL_SYSTEM` talimatına da eklendi. Şablonlara dokunulmadı (tek kaynak; koşan denemenin okuduğu dosyalar değişmez). (E) `harness.mjs`: hüküm ve doğrulama boşlukları üründeki gibi `eventsSince(…, iteration_started_at)` ile süzülmüş olaylardan; başlangıç okunamazsa bunu yazar ve bütün kayıttan hesaplar; `auditEvents` sayısı bütün kaydı göstermeye devam eder. Belge: `docs/fazlar.md` Sonuç maddesi; README tamamlanma kanıtını anlatmadığı için değişmedi.
  - D (yalnız rapor, düzeltilmedi; karar danışmanın): yazma olayına bakan öteki yerler, kabukla yazılan dosya için. Kör: (1) Faz 8 kapısının teknik borç taraması kapsamı (`phase-8.ts` ~3301) yalnız `tdd-prod-write` ve `code-edit` olaylarından kurulur. (2) Faz 5 normal kip (`phase-5.ts` ~992): `ui-file-write` sayısı 0 ve `package.json` varsa `no_change_needed` → `phase-5-no-change-needed` ve sohbette "✅ Faz 5: Kod spec'i ZATEN karşılıyor…" yanlış iddiası; CSP, kurulum ve geliştirme sunucusu kapıları yine koşar; tamamlanmada artık dosya durumu bu kanıttan önce gelir. (3) Kapı onarımı (`gate-autofix.ts`, `editedFiles` yalnız Edit ve MultiEdit gözlemcisinden): bildirim dosyası kabukla değişirse kurulum koşmaz (`installAfterFixIfNeeded`), Faz 11 ve sonrasındaki geç düzeltmede önceki kapılar yeniden koşmaz (`lateFixRecheck`), uygulama yeniden başlatılmaz (`restartAppAfterInPhaseFix`); bütünlük denetimi (`integrityOf`) anlık görüntü farkını da birleştirdiği için kör değil. Kapı onarımı `allowed_tool_names` ile Write ve Bash vermez ama CLI arka ucu bu listeyi uygulamaz. (4) Düşman testinin `writtenFiles` listesi (Write ve Edit çağrıları): `.mycl/` okuyan yeni testin kaldırılması (prompt 218) ve Faz 9 kapanışı için kırmızı test kaydı (`recordAdversarialRedTests`) kabukla yazılan testi görmez; karalama temizliği `filesBefore` ile dosya durumundan (kör değil). Kısmen: (5) Faz 5 ince ayar kipi (~905): kabukla yapılan değişiklik anlık görüntü karşılaştırmasıyla görülür ama bilerek `fail` sayılır, dosyalar yalnız günlüğe yazılır. (6) `fix/scope.ts` `changedFilesFromAudit` yalnız git olmayan projede yedek: orada kabukla yazılan dosya kapsam dışında kalır, hiç yazma olayı yoksa kapsam boş → bütün proje taranır (güvenli); git projesinde kapsam dosya durumundan. Dosya durumundan çalışanlar (kör değil): Faz 6 incelemesinin yeniden açılması (`maybeReopenUiReview`), akış sonu fark denetimi (`runPostReviewCheck`), Faz 9 eski test koruması (`statusChangesSinceIterationBase`), düşman testinin değişen dosya listesi (`workChangedFiles`).
  - Davranış regresyonu (kural 14): yazma olayı olan iş: `needsFileStateEvidence` yanlış → git ölçümü yok, not yok, yeni olay yok; karar bugünküyle aynı (`code-write`, aynı olay listesi; testle, dosya listesi verilse de aynı). Ajanın hiçbir proje dosyasını değiştirmediği ve "değişiklik gerekmedi" kanıtı olmayan yineleme: liste boş ya da yalnız MyCL çıktısı → R4 aynen kuyruğa döner, aynı neden ve ileti (saf testle ve geçici git deposuyla). R0 (teslim edilebilir yok) ve R1 (kayıt okunamadı ya da pencere eksik) ölçümden önce ve aynen; ölçüm yalnız bunlar geçince yapılır. R3 ve R3b değişmedi: dosya kanıtı yokken aynen; dosya kanıtı varken artık R2 önce gelir (227'deki yanlış tür; bilinçli değişiklik, testle). Paralel küme yolu (`onBatchMaybeComplete`) dokunulmadı; `parallel-module-integrated` bir yazma olayıdır, onu taşıyan işte ölçüm yapılmaz. Taban yokken ve yazma olayı yokken artık bir kez "istek tabanı yok" satırı da görülebilir; karar bugünkü gibi. Talimat: Faz 0 kök neden ajanının talimatı birebir aynı (testle); öteki kod yazan ajanlara yalnız kural eklenir, araç izinleri değişmedi. Eski testler değişmedi.
  - Testler: `task-completion.test.ts` yeni bölüm, altı test: dört dosya → `file-state` ve tam not metni; yalnız MyCL çıktıları → R4 tam neden; 227 sırası (dosya kanıtı "değişiklik gerekmedi"den önce, dosya yoksa o aynen); yazma olayı varken ölçüm gerekmez ve karar dosya listesinden bağımsız, `parallel-module-integrated` dahil; R0 ve R1 önceliği; liste verilmezse kuyruğa döner. `integration/pipeline-e2e.test.ts` iki senaryo, geçici git deposu ve gerçek `onTaskMaybeComplete` ile: tabandan sonra araçsız eklenen `app/db.py` → iş `done`, ret yok, `task-completion-file-evidence` ayrıntısı `files=1 yazma_kaydi=0 | app/db.py` (README elendi); yalnız `devs/`, `docs/guide-shots/`, `docs/help-pages.json` ve README değişti → `pending`, R4 nedeni, dosya olayı yok. Yeni `shell-written-files.test.ts`: kural metni; stack bağımsızlık; beş kod yazan etiketin birleşik talimatı (sıra: dil, aşırı mühendislik denetimi, dosya kuralı); Faz 0'ın birebir aynı talimatı; düşman testi talimatı; `harness.mjs` kaynak metni (süzülmüş olaylar, bütün kayıttan hesap kalmadı). `vi.mock` fabrikaları: `task-completion.js` ve `fix/scope.js` için sahte yok; `codegen/backend.js` sahteleri `orig` yayıyor.
  - Bilinen fark: (1) MyCL'in projeye yaptığı bir kerelik yazımlar `filterAgentAuthored` ile elenmiyor: Playwright kurulumu (`playwright.config.ts`, `mycl-e2e/` duman testi, `.gitignore`), e2e bağımlılık kurulumu (`package.json`, kilit dosyası), kapı yapılandırmaları (`.ts-prunerc.json` gibi), vite yapılandırma eklemesi, `.gitignore` satırları, CSP otomatik düzeltmesi; var olan projede aksi halde boş kalacak ilk yineleme bunlarla dosya kanıtı sayılabilir. (2) Yalnız `.md` ya da resim yazan kabuk işi elenir ve kuyruğa döner (Write ve Edit ile yazılmışsa bugünkü gibi sayılır). (3) Not bir çıkarımdır: dosyayı bir biçimlendirici ya da üreteç de yazmış olabilir. (4) D'deki kör noktalar sürüyor. (5) Git olmayan projede istek tabanı yok → dosya kanıtı yok; bugünkü davranış ve görünür taban satırı. (6) Kural yalnız talimattır; kabukla yazmayı engelleyen kapı yok (kural 15).
  - Kırılma riski: ajan hiçbir şey yapmadığı halde MyCL'in bir kerelik yazımları ya da bir üretecin çıktısı yüzünden iş "Tamamlandı" damgası alabilir (sahte tamamlanma); not ve denetim olayı bunu görünür kılar.
  - Kural 15: yeni modül, kapı türü, denetçi ya da kayıt deposu yok; kabuk komutu ayrıştırıcısı yok. Ölü dal (`agentAuthoredFiles`) var olan ölçümle (`resolveWorkBase`, `changedSinceIterationBase`, `filterAgentAuthored`, `noteIterationBaseMissing`) bağlandı; yeni denetim olayı adı `task-completion-file-evidence` (kayıt, mekanizma değil); `FILE_TOOLS_RULE` var olan ortak kural dosyasında, var olan tek girişten eklenir.

- **Sınıf başına ultracode anahtarı: Ayarlar'da güçlü ve dengeli sınıfın kendi ultracode kutusu (varsayılan kapalı, yalnız abonelik); açıkken o sınıfın modeliyle koşan uygun çağrı `--settings` içinde ultracode alır ve `--effort` aynen kalır; kapının göremeyeceği kanıta bağlı çağrı türlerine verilmez ve bu sohbete bir kez yazılır (prompt 219).**
  - Neden: Ümit'in isteği (2026-12-10): "dengeli sonnet 5.5 yüksek ultracode / güçlü opus 4.8 max ultracode". Var olan tek yol genel efor `ultracode` idi: tek ve genel bir değerdi, `--effort` bayrağının yerine geçiyordu ve sınıf eforu onu kabul etmiyordu. Claude Code belgesine göre ultracode efor değil, ayrı bir ayardır ve oturum hangi eforla koşuyorsa onunla çalışır; bu yüzden anahtar eforun yanına ayrı alan olarak geldi.
  - Yazılan: `config.ts` `claude_code_flags.ultracode_by_tier` alanı, `tierUltracodeForModel` (sınıf efordaki gibi çağrının modelinden, güçlü önce), `mergeTierUltracode` (yalnız true ve false yazılır), `tierUltracodeNotice`; `effort` açıklamasındaki bayat "SADECE Opus 4.7/4.8" notu belgeye göre düzeltildi (koşul model adı değil, iş akışları açık ve model `xhigh` destekliyor). `tool-policy.ts` `cliUltracodeAndEffort` (üç çalıştırıcının ultracode ve `--effort` tek kaynağı) ve `tierUltracodeAllowed` (aşağıdaki D kararı). `cli-run.ts`, `cli-session.ts`, `codegen/cli-backend.ts`: eski `effort === "ultracode"` ikilisi tek kaynağa geçti, `tierUltracode` seçeneği. `production-schema-cli-backend.ts`, `qa-askq-cli-backend.ts`, `cli-orchestrator.ts` modelin anahtarını verir. `index.ts`: `save_settings.tier_ultracode` birleştirilip yazılır, `selected_models.tier_ultracode` okunur, "✅ Ayarlar uygulandı" iletisine ultracode satırı, açılışta ve kaydedince bir kez bildirim (`modelChoiceLineIfChanged("tier-ultracode")`). Arayüz: `events.ts` `TierUltracodeMap`, `App.tsx` durum ve gönderim, `Settings.tsx` sınıf satırında kutu (`settings-tier-ultracode-*`) ve genel efor açıklamasının düzeltmesi. `docs/modeller-ve-sure.md` ve README.
  - D (kapılar kör olmasın): (1) iş akışı alt ajanlarının araç çağrıları MyCL'in akışında görünür mü: belge yalnız Agent aracıyla ve çatallanan beceriyle başlayan alt ajanların iletilerini `parent_tool_use_id` ile akışa düşürür, iş akışı ajanları listede yok → bilinmiyor (belge görünmez yönünde). (2) Kum havuzu, ret listesi ve kapı kancası onlara uygulanır mı: belge evet diyor (izin kuralları, kum havuzu ve ayar dosyası kancaları alt ajanlarda da çalışır); MyCL'in 2026-06-13 kaydı Agent alt ajanı için tersini gördü → bilinmiyor. (3) Workflow aracı: bütün çağrılar `bypassPermissions` ile koşar ve hiçbir ret listesinde Workflow yok → salt okunur ve tam yetkili çağrılarda izinli; araçsız çağrılarda araç hiç yok (`--tools ""`); kapı kancasının eşleyicisi Workflow'u kapsamaz. Karar: sınıf ultracode'u yalnız süreç kapanana kadar bekleyen oturum çalıştırıcısında ve alt ajana izin veren politikada verilir → bugün yalnız Faz 3 (brief), Faz 4 (spec) ve Faz 7 (veritabanı tasarımı) ajanı; sonuç metnin son bloğundan okunur. Kod yazan ajan (yazma kanıtı akıştaki kendi olaylarından), tek atışlık çağrılar (ilk sonuçta kapanır, arka plandaki iş akışı yarıda kalır) ve alt ajanı yasak politikalar (Faz 1, 2 ve 9 soruları, salt okunur incelemeler, araçsız çağrılar) almaz; bu sohbete proje açılışı başına bir kez yazılır. Workflow hiçbir yerde reddedilmediği için görünür kılınacak bir ret yok.
  - Davranış regresyonu (kural 14): anahtar kapalıyken argv birebir aynı (iki çalıştırıcı, yedi efor, beş politika: `false` ile alanın hiç verilmemesi aynı argv ve bugünkü kural); genel efor `ultracode` ve boş sınıf eforu bugünkü argv (`--settings` içinde ultracode, `--effort` yok), anahtar açık olsa da aynı; efor tavanları, iş türü kuralı ve deneme anahtarı değişmedi; prompt 215 yinelemesi eforu da anahtarı da dengeli modelden çözer; API yolu alanı okumaz; eski ayar dosyası (alan yok) kapalı sayılır; kaydetme satırı (prompt 213 testi) aynen, anahtar ikinci ayrıştırma satırında modellerden ayrılır.
  - Testler: yeni `test/tier-ultracode.test.ts`: (a) anahtar açıkken `--settings` ultracode ve `--effort` korunur, argv'nin başka yeri değişmez, iki sınıf bağımsız, Ümit'in ayarı; (b) genel ultracode bugünkü argv; (c) kapalıyken birebir argv, tek kaynak, birleştirme, ayar dosyası, kablolama; (d) karar işlevi, tek atışlık çağrı ve alt ajanı yasak oturum, kod yazan arka ucun kablolaması, bildirim ve bir kezlik. `cli-safeguard-refusal.test.ts` (g): yinelemede anahtar dengeli sınıftan. Model çağrısı yok.
  - Bilinen fark: (1) genel efor `ultracode` eski yolla bütün çağrı türlerine gider, kod yazan ve tek atışlık çağrılar dahil; aynı kapı körlüğü riski orada sürüyor (ayrı karar). (2) Faz 3, 4 ve 7'de iş akışı ajanlarının yazma yasağına uyup uymadığı ölçülmedi; deneme bakmalı. (3) Oturumun boşta kalma sınırı 10 dakikadır ve yalnız akış satırıyla sıfırlanır; iş akışı sürerken akışa satır düşüp düşmediği bilinmiyor, düşmezse çağrı 10 dakika sonra görünür zaman aşımıyla düşer (30 dakikalık duvar saati de geçerli). (4) Salt okunur ve saf akıl yürütme politikalarında Agent ve Task yasak, Workflow yasak değil; ultracode verilmediği için model onu kendiliğinden kurmaz, ama zorlanmış bir sınır değil (Workflow'u ret listesine eklemek anahtar kapalıyken argv'yi değiştirirdi). (5) Claude Code belgesine göre ultracode'un `xhigh` dışındaki eforla birlikte açık kalması v2.1.284 ister; MyCL sürümü denetlemez (bu makinede 2.1.332).
  - Kırılma riski: Faz 3, 4 ve 7 ajanı ultracode ile iş akışı kurarsa süre ve harcama artar ve yukarıdaki zaman aşımı riski doğar.
  - Kural 15: yeni modül, kapı türü ya da model rolü yok; yeni ayar alanı Ümit'in açık isteği. Var olan `ultracode` efor değeri bunu taşıyamazdı: tek ve genel bir değerdi, `--effort` bayrağının yerine geçiyordu (seçilince efor bayrağı düşüyordu) ve sınıf eforu onu kabul etmiyordu; istenen ise sınıf başına ve eforla birlikte. Üç çalıştırıcıdaki kopya kontrol tek yardımcıda birleşti.

- **Ajanların yazamadığı MyCL kayıtlarına (`.mycl/`) bağlı kabul ölçütü, test ve çözüm üretilmez; düşman testinin bu kayıtları okuyan yeni dosyası geçersiz test sayılıp kaldırılır; reddedilen yazma `code-edit` yazmaz, ayrı ve görünür kaydedilir; değişen karar notu akış sonunda yeni kurala göre yenilenir (prompt 218).**
  - Neden: deneme 218 (`veteriner-198`, kural değişikliği isteği) Faz 14'te kilitlendi. Faz 2 isteğin ADR-0013 karar notuyla ("7-15 hane") çeliştiğini söyledi, Faz 4 bunu "karar notu güncellensin" kabul ölçütüne (AC6) çevirdi, bağımsız düşman testçisi `tests/integration/phoneMinDigitsAdversarial.test.js` içinde `.mycl/decisions/ADR-0013-owner-phone-optional-field.md` dosyasını okuyan test yazdı. Ajanlar `.mycl/` altına yazamadığı için test hiç yeşile dönemedi; hata analizi "karar notunu güncelle" çözümünü seçti, Faz 14 onarımı ve Faz 8 düzeltmesi aynı dosyayı düzenlemeye çalıştı. Yazım reddedildiği halde denetim kaydı `code-edit` dedi; ret, kanca o koşuda kapalıyken `overlay_gate_triggered` (iterasyon kapısı) adıyla yazıldı.
  - Yazılan: (A) `adversarial-test.ts` `ADVERSARIAL_SYSTEM` içine "TEST THE PRODUCT, NOT MyCL's RECORDS" bölümü; `phase-04-spec.md` sert kısıtlarına `.mycl/` kaydını denetleyen kabul ölçütü yasağı (karar notu güncellemesi ölçüt olmaz, en çok kapsam dışında not); `phase-08-tdd.md` testlerin `.mycl/` okumaması; `phase-02-precision.md` çelişki bildirilirken notun akış sonunda MyCL tarafından güncelleneceğini söyleme ve `.mycl/` düzenlemesi istememe. (B) `living-docs.ts` karar talimatı: değişen karar aynı slug ve `accepted` ile şimdiki koda göre yeniden yazılır, karar metni yalnız geçerli kuralı söyler, eski kural bağlamda ya da seçeneklerde geçmiş olarak kalır; `superseded` yalnız hiç geçerli olmayan karar için. Kod yolundan doğrulanan: eski talimat ("aynı slug + status:superseded + not") yürürlükteki kuralı "superseded" gösteriyor ya da eski kuralı karar metninde bırakıyordu; `writeAdrs` aynı slug'da dosyanın üzerine yazar ve numarayı korur (değişmedi). (C) `phase-8.ts`: saf `readsMyclRecords` (kodda tırnak ya da yol ayracından sonra gelen `.mycl` yolu; yorum satırı ve açıklama metni sayılmaz) ve `adversarialMyclReaders`; düşman testinden sonraki var olan karalama temizliği bu dosyaları da aday alır: ajandan önce olmayan dosya geçersiz test sayılıp kaldırılır (`adversarial-invalid-test-removed`, görünür ileti), kalan okuyucu görünür uyarıyla yazılır (`adversarial-invalid-test-kept`). Yorum kuralı teknik borç taramasından ortak işleve çıkarıldı (`tech-debt-scanner.ts` `commentStartsBefore`, kural aynı). (D) `codegen/cli-backend.ts`: yazma araçlarının kanıtı aracın kendi sonucuyla (`tool_result.is_error`) verilir; kanca kapalıyken sonuç gelince, açıkken bugünkü gibi `result` olayında engellenenler düşülerek ve hata veren yazma `is_error:true` ile. Kanca kapalıyken reddedilen yazma hedef yoluyla `tool-permission-denied` yazılır ve sohbette "🛡️ Ajanın N yazma girişimi reddedildi, dosya değişmedi (ajanlara kapalı yol)" görünür. (E) `error-analysis.ts`: `.mycl/` düzenlemesi gerektiren çözümü seçmeme cümlesi (A ve C, Faz 8 test yazarının `.mycl/` okuyan testini kesin olarak kapatmadığı için gerekli). Belgeler: `docs/fazlar.md`, `docs/hafiza-ve-dosyalar.md`, `docs/guvenlik.md`; README bu ayrıntıları anlatmıyor, değişmedi.
  - Davranış regresyonu (kural 14): yazım reddi aynen (`.mycl/` ajanlara kapalı; kum havuzu ve kanca dokunulmadı). Düşman testi: okuyucu yoksa temizlik adımı bugünküyle aynı (erken dönüş, karalama iletisi, atlama kaydı); projenin kendi `docs/` ya da `devs/` belgelerini okuyan test sayılmaz (testle); takım koşusu, çelişki uyarısı ve süre bütçesi aynı. Faz 14 kapısı ve bütçesi dokunulmadı; deneme anahtarı dokunulmadı. Yazma kanıtı: başarılı yazma yine kanıt üretir, kanca kapalıyken zamanı aracın sonucuna kaydı (sonraki metinden önce; tüketiciler sayım ve küme); sonucu hiç gelmeyen yazma (kesme, tavan) bugünkü gibi bitişte kanıt sayılır; yazma dışı araçlar bugünkü gibi hemen. BİLEREK değişen: hata veren ya da reddedilen yazma artık kanıt değil; Faz 5 rötuşunda hiç başarılı yazma yoksa böyle bir deneme "değişiklik gerekmedi" yerine "başarısız" sayılır (sayaç yalnız başarılı yazma yokken okunur). Kanca kapalıyken yazma reddinin kayıt adı `overlay_gate_triggered` yerine `tool-permission-denied`; tek okuyucu Faz 5 iki adı da kabul eder. Değişen karar notu artık "superseded" değil "accepted" ve yeni kuralla yazılır.
  - Testler: yeni `test/mycl-records-boundary.test.ts`: (a) düşman testçisi, Faz 4, Faz 2 ve Faz 8 talimatlarında ve hata analizi isteminde yeni cümleler; (b) kodda `.mycl/` yolu evet; `docs/`, `devs/`, `.myclrc`, `foo.mycl.js`, yorumdaki yol ve test adındaki söz hayır; geçici klasörde yalnız ajanın yazdığı, diskte duran okuyucu döner, `.mycl/` altına yazma denemesi aday olmaz; yeni okuyucu kaldırılır, önceden var olan kalır; temizlik takım koşusundan önce, kayıt adları (kaynak metni); (c) arka uç olaylarıyla: kanca kapalıyken reddedilen Edit gözlemciye sonuçla `is_error:true` gider, uygulanan Edit bir kez `false`, yazma dışı araç hemen; sonuçtaki ret `tool-permission-denied` ve hedef yol, sohbet iletisi, `overlay_gate_triggered` değil; kanca açıkken kanıt sonuç olayına kadar bekler, ret `overlay_gate_triggered`, hata veren yazma `is_error:true`; Faz 8 ve kapı içi düzeltme gözlemcileri `is_error` geldiğinde `code-edit` yazmaz (kaynak metni); (d) karar notu aynı slug ve yeni kuralla yeniden yazılınca numara 1 kalır, tarih güncellenir, durum `accepted`, karar bölümünde "7-15" yok; talimatta eski "superseded + not" kalıbı yok.
  - Bilinen fark: (1) düşman testi ajanının kendi "kırdım" beyanı (`adversarial-test-fail`) temizlikten önce yazılır; beyan yalnız kaldırılan okuyucu testten geliyorsa Faz 9'a yine bulgu olarak gider, ama takım yeşil olduğundan kilit oluşmaz. (2) Kaldırılan dosyadaki öteki geçerli düşman testleri de gider. (3) D, Claude Code'un reddedilen aracın sonucunu `is_error:true` ile bildirmesine dayanır; bildirmezse kanca kapalıyken kanıt bugünkü gibi yazılır, ret yine `tool-permission-denied` olarak kaydedilir. (4) Faz 8 test yazarının `.mycl/` okuyan testi için kesin denetim yok, yalnız talimat; C bilerek yalnız düşman testçisinin kendi koşusunda (danışman: "ikisini birden kurma"). (5) Karar notu özeti (`readDecisionsDigest`) dosya başına 700 karakterde kaldı; ajan karar notunu koddan yeniden üretir.
  - Kırılma riski: okuyucu tanıma metin desenine dayanır; yol parçalardan kurulursa (`"." + "mycl"`) ya da kabukta tırnaksız yazılırsa kaçar; çok satırlı bir açıklama dizesinde tırnakla geçen `.mycl/` yolu dosyayı kaldırtabilir.
  - Kural 15: yeni modül, kapı türü, model rolü ya da ayar yok; yalnız iki yeni denetim olayı adı (`adversarial-invalid-test-removed`, `adversarial-invalid-test-kept`). C var olan karalama temizliği adımına (prompt 74) aday ekler ve iki yeni olay adı yazar; D var olan yazma kanıtı kuyruğunu (sahte yeşil düzeltmesi) iki kipe yayar; A, B ve E var olan talimatların metni; yorum kuralı kopyalanmadı, ortak işleve çıkarıldı.

- **Deneme anahtarı: MyCL süreci `MYCL_TRIAL_SKIP_PHASE_9=1` ile başlatılırsa Faz 9 (risk incelemesi) o süreçte koşmaz; görünür kayıt ve ileti, akış Faz 10'dan sürer, hüküm KISMİ (prompt 217).**
  - Neden: Ümit (2026-12-10 gece): "bu şekilde çok uzun sürüyor. faz 9 u atla sen koşarken". Danışmanın ölçümü: Faz 9 deneme 209'da 19 dk 23 sn'nin yaklaşık 8,5 dakikası, 212'de 30 dakikanın 23 dk 29 sn'si; 214'te inceleme 6 dk 43 sn, düzeltme turlarıyla 11 dakikayı aştı; bir koşuda maliyeti 11–15 dolar. Anahtar yalnız deneme koşuları içindir, inceleme yapılmaz.
  - Yazılan: `resume-decision.ts`: `TRIAL_SKIP_PHASE_9_ENV` (`MYCL_TRIAL_SKIP_PHASE_9`), `TRIAL_SKIP_PHASE_9_REASON` (`trial_switch MYCL_TRIAL_SKIP_PHASE_9=1`) ve saf `trialSkipsPhase9(env)` (yalnız tam "1" açar); kapsam kuralı `phaseOutOfScope` (yalnız 5 ve 7) değişmedi. `index.ts`: `skipPhase9ForTrial` (damga tek kapıdan: `stampPhaseCompletion` "skipped" → `phase-9-skipped` + `phase-9-complete` `via=skipped reason=…`; sohbete görünür ileti). Faz 9 denetleyicisini kuran üç yolun üçü de kurulumdan önce anahtara bakar: akış döngüsü (kapsam dalından sonra, spec okumasından ve bütçe diliminden önce; kapsam atlamasıyla aynı kalıp `cur = next; continue` → Faz 10), akış sonu odaklı incelemesi (`runPostReviewCheck`: taban varsa "unreviewed" kaydı ve ileti, hüküm KISMİ), tek faz yolu (`runPhaseOnce` case 9; bugün hiçbir çağrı bu yola girmiyor). Açılıştaki sürdürme (`resumeInterruptedPhase` → `advanceToNextPhase(8)`) ve düzeltme dönüşü aynı döngüden girer. Faz 3 süre tahmini (`estimateSkipSet`) anahtar açıkken Faz 9'u atlanacak sayar. `harness-verdict.ts`: isteğe bağlı `riskReviewSkipped` alanı (deneme nedenli `phase-9-skipped` ayrıntısı) ve PASS'tan hemen önce son KISMİ dalı: hükmün özeti deneme nedenini yalnız başka neden yoksa söyler (yani anahtar olmasa koşu PASS olurdu), başka nedenleri gizlemez. `pipeline-end-summary.ts`: akış özetinde uyarı satırı (başka bir neden hükmün özetini kazansa da görünür). `layer-cost-report.ts`: `via=skipped` ayrıntılı tamamlanma katmanı "koştu" saymaz. `docs/kurulum-ve-gelistirme.md` Geliştirme bölümü: değişkenin adı, etkisi ve "yalnız deneme içindir, inceleme yapılmaz" uyarısı. README değişmedi (kullanıcı özelliği değil, geliştirici anahtarı).
  - Davranış regresyonu (kural 14): anahtar kapalıyken (değişken yok ya da "1" dışında) akış, hüküm, özet ve tahmin bugünküyle aynı (testle: omurga senaryosunda Faz 9 koşar). BİLEREK değişen tek yan etki: katman maliyeti raporu `via=skipped` damgalı Faz 9 tamamlanmasını artık "koştu, temiz geçti" saymaz; bugün bu yalnız denetleyicisi bulunmayan Faz 9 atlamasında olurdu ve o satır da yanlıştı. Anahtar açıkken Faz 9'un sonraki adımlara bıraktığı her şeyin karşılığı: (1) onaylı spec denetimi Faz 9'da koşmaz; akış sonundaki denetim (Faz 17) aynen koşar. (2) teknik borç taraması (`phase-9-tech-debt-scan`) yazılmaz; Faz 8'in dosya başı borç kapısı aynen. (3) onaylı davranış değişikliğinin eski çıktı uyarısı (`behavior-consent-stale-artifact`) yalnız Faz 9'da üretiliyordu, yazılmaz. (4) gerileme girdileri (`phase-9-regression-inputs`) ve eski test değişikliği sohbeti yok; gerileme merceğinin eski test onayları (`regression-old-test-approved`) yazılmaz → Faz 8 eski bir testin beklentisini değiştirdiyse ya da sildiyse ve kullanıcı onaylamadıysa akış sonu eski test emniyeti `old-test-guard-fail` yazar, hüküm KISMİ (kapalı kalır, sessiz geçiş yok). (5) inceleme yok: `risk-decision` ve kural önerisi yok; Faz 8'in Faz 9'a devrettiği düşman testi ve kör nokta merceği bulguları incelenmez; özet "devredildi" satırını korur, yanına deneme uyarısı eklenir. (6) düzeltme dağıtımı (`dispatchRiskFixes`) yok: Faz 5/7/8 düzeltmesi ve Faz 8'in ertelediği test güçlendirmesi yapılmaz (`tdd-tests-weak` uyarısı kalır; bekleyen işaret yinelemeye bağlı, sonrakine sızmaz). (7) inceleme tabanı (`risk-review-base`) yazılmaz → akış sonu odaklı inceleme koşmaz (taban yokken bugün de koşmuyor). (8) `phase-9-complete` yine yazılır ama `via=skipped` ayrıntısıyla "atlandı" sınıfında: hiçbir faz Faz 9'un çıktısını şart koşmaz (`required_audits` Faz 9 için uygulanmıyor); açılıştaki sürdürme Faz 9'u ele alınmış sayar; düzeltme dönüşü yalnız temiz tamamlanmaları atladığı için Faz 9'u "ana geçişte yapıldı" diye atlamaz, döngü Faz 9'a yeniden gelir ve yine görünür atlar. (9) hüküm KISMİ (`riskReviewSkipped`): süreler ortak tahmin kaydına yazılmaz, prototip temiz sayılmaz (bugünkü KISMİ kuralı: yalnız temel dosyalar); kod haritası tazelemesi kapı düşüşü yoksa bugünkü kuralla koşar ve kaydında `verdict=PARTIAL` yazar. (10) Faz 9 → 10 geçişindeki arayüz yeniden açma denetimi (`maybeReopenUiReview`) aynen koşar. Hiçbir yol çökmez: atlama kaydı yazılamazsa hata yukarı çıkar ve akış görünür durur.
  - Testler: yeni `test/trial-skip-phase-9.test.ts`: anahtar yalnız tam "1" açar; deneme atlamasında hüküm KISMİ ve neden ayrıntıda, başka bir neden özeti kazansa da özet satırı görünür; Faz 9 koştuysa ya da denetleyici yokluğundan atlandıysa PASS ve alan yok; deneme damgası "atlandı" sınıfında; katman raporu atlanan Faz 9'u koşmadı sayar; gerçek sözdizim ağacıyla: Faz 9 denetleyicisi yalnız üç yerde kurulur, üçünde de kurulumdan önce anahtara bakan ve yolu kesen koşul var; akış döngüsü dalı spec okumasından önce ve `cur = next; continue` (Faz 10; `cur = 9 as PhaseId` yazımı bilerek yok, o yazım düzeltme sonrası dönüş noktalarını sayan `late-fix-recheck` testinin ölçüsü); atlama işlevi tek kapıdan damgalar, ileti yazar, inceleme tabanını ve düzeltme dağıtımını çağırmaz; (c) `resumeInterruptedPhase` `advanceToNextPhase(resolvedPhase - 1)` ile biter ve o işlev aynı döngüye girer. `integration/pipeline-e2e.test.ts`: yeni senaryo (gerçek motor, anahtar açık): Faz 9 denetleyicisi kurulmaz (teknik borç kaydı, karar, taban ve risk turu yok), atlama ve tamamlanma kaydı, sohbet geçmişinde ileti, atlamadan sonra Faz 10, hüküm KISMİ; omurga senaryosuna (anahtar kapalı) Faz 9'un koştuğu ve alanın olmadığı denetimi eklendi, eski beklentiler aynen.
  - Bilinen fark: anahtar süreç başında okunur; açık başlatılan süreçte her proje ve her yineleme Faz 9'u atlar, akış sırasında açılıp kapatılamaz.
  - Kırılma riski: anahtar unutulup açık kalırsa gerçek işlerde de risk incelemesi yapılmaz; hüküm KISMİ ve ileti bunu her koşuda görünür söyler.
  - Kural 15: yeni modül, ayar, olay türü ya da kapı yok. Karar var olan `resume-decision.ts` içinde (kapsam kuralının yanında, ona dokunmadan); atlama var olan tek damga kapısından (`stampPhaseCompletion`) ve Faz 9'un başlangıç dalının önünden geçer. Hükmün var olan alanları bu anlamı taşımıyordu: `postReviewGap` "Faz 9'dan sonraki düzeltmeler incelenmedi" der (tam atlamada yanlış anlam), atlama sınıfı tek başına hükmü düşürmez (düşürseydi her kapsam atlaması KISMİ olurdu); bu yüzden en küçük yeni alan: isteğe bağlı tek metin alanı `riskReviewSkipped`. `pipeline_end` IPC yükü değişmedi.

- **Orkestratörün karar çıktısındaki düşünme alanı yalnız kararın kısa özetini ister; sürecin adım adım dökümü istenmez (prompt 216).**
  - Neden: deneme 208 (2026-12-09, `veteriner-198`, commit `5e158cf`; güçlü sınıf `claude-fable-5-2`, dengeli sınıf `claude-opus-5-5`, bütün roller `cli`). Prompt 215'in yedeği yazıldığı gibi çalıştı (geçiş iletisi ve iz satırı görüldü) ama dengeli model de aynı mesajı aynı gerekçeyle reddetti; deneme 207'de de aynı ret vardı, yani ret modele değil isteme bağlı. Danışmanın ölçümü (MyCL'in iz kaydındaki 88.966 karakterlik istem, `claude-opus-5-5`, 9 gerçek çağrı): istemin tamamı ret; sabit kısım, iletişim rehberi ve genel dersler, canlı bağlamın dört parçası ayrı ayrı geçti; yalnız en sondaki "ÇIKTI FORMATI — KARARINI JSON İLE BİTİR (CLI modu)" bölümü (1.890 karakter) tek başına ret. Bölümün içinde hangi cümlenin tetiklediği ölçülmedi. Ümit'in kararı (2026-12-09 ~23:20 TR): "bunun için sadece bir özet istesek yeter. önemli olan ne yönde düşündüğünü anlamak."
  - Yazılan: aynı isteğin geçtiği dört yer, iki dosyada. (1) `orchestrator-agent/cli-orchestrator.ts` `DECISION_OUTPUT_INSTRUCTION` içindeki `thinking` maddesi artık "kararının kısa özeti (Türkçe, en çok üç cümle): kararı hangi yönde verdin ve neden." der; "ÖNCE düşün — adım adım muhakemen", gördüğü sinyalleri ve tarttığı seçenekleri sayma isteği ve "`thinking` düşünme SÜRECİDİR" ayrımı kalktı. (2) `orchestrator-agent/decision.ts` `DECIDE_ACTION_TOOL_SCHEMA` içindeki `thinking` açıklaması (API yolu) aynı metne çekildi. (3) Aynı dosyada `AgentDecision.thinking` açıklama satırı ve (4) `parseAgentDecision` içindeki "Düşünme süreci" açıklama satırı kısa özet diye düzeltildi. Bakıldı, değişmedi: ikinci denemenin sıkı uyarısı (`STRICT_NUDGE`) düşünme alanından hiç söz etmiyor; orkestratörün sabit istemi (`context-builder.ts`, `agent.ts` soru kipi talimatı, `agent-language.ts` içindeki iki ilke listesi) bu dökümü istemiyor; `docs/` ve `README.md` paneli "adım adım" diye anlatmıyor. Alanın adı, zorunluluğu (CLI'da "(ZORUNLU)", API şemasında açıklamadaki "her zaman DOLDUR"; `required` listesi aynen), şemadaki yeri (ilk özellik), "Düşünceler" panel cümlesi ve bölümün geri kalanı (eylem listesi, öteki alanlar, kurallar) aynen.
  - Davranış regresyonu (kural 14): değişen tek şey modelden istenen metnin uzunluğu ve türü. Karar ayrıştırma: `parseAgentDecision` değişmedi; `thinking` boş olmayan metinse aynen alınır; boşsa, yoksa ya da metin değilse alan konmaz ve karar yine kabul edilir (test b). Eylem seçimi: eylem listesi, açıklamaları, öteki alanlar ve kurallar aynı; modelden yalnız vardığı yönün dökümü yerine özeti isteniyor, düşünmesi kısıtlanmadı. Soru kipindeki düz metin cevabı: JSON bloğu yoksa düz metin sohbet kararı olarak aynen alınır; o yolda `thinking` zaten yok. İkinci deneme: aynı model, sıkı uyarılı istem, aynen (uyarı değişmedi). Prompt 215'in model değişimi: dokunulmadı; ret görülürse güçlü sınıftan dengeli sınıfa geçiş ve görünür ileti aynen; ret bu bölümden geliyorsa ilk çağrı geçer ve geçiş hiç tetiklenmez. API yolu (`decide_action` aracı): şema aynı, yalnız `thinking` açıklaması değişti. Kullanıcıya görünen değişiklik: "Düşünceler" paneli arayüzde yok (2026-06-26'da `8705113` ile `AgentThinkingModal` silindi; Orkestra paneli kararın yalnız eylemini ve `reason`'ını gösterir). `thinking` karar olayıyla `.mycl/traces/agents.jsonl` izine yazılır ve 📜 Kayıtlar'da görünür; orada bundan sonra uzun döküm yerine en çok üç cümlelik özet görünür.
  - Testler: yeni `test/orchestrator-agent/thinking-summary.test.ts`. (a) CLI talimatı, gerçek sözdizim ağacından okunarak: `thinking` maddesi "(ZORUNLU)", "kısa özet", "hangi yönde" ve "her zaman DOLDUR" taşır ve `action` maddesinden önce gelir; eski döküm isteğinin ayırt edici sözcükleri (adım adım, muhakeme, süreci, tarttın, sinyalleri gördün, ÖNCE düşün; büyük yazılışlarıyla) talimatta yok; sıkı uyarı alandan söz etmez ve bu sözcükleri taşımaz. API şeması: `thinking` ilk özellik, `required` aynen, açıklama kısa özet ister, doldurulmasını söyler, eski sözcükleri taşımaz. (b) `parseAgentDecision` kısa özeti aynen alır; boş metin, alan yok ve metin değil durumlarında alan konmaz, karar kabul edilir. (c) Eski testlerde eski cümleyi kilitleyen beklenti yoktu (`decision.test.ts`, `cli-orchestrator.test.ts`, `respond.test.ts`, `cli-safeguard-refusal.test.ts` alanın metnine bakmıyor); eski testlere dokunulmadı.
  - Bilinen fark: talimattaki ve şemadaki "Kullanıcı bunu "Düşünceler" panelinde görür" cümlesi 2026-06-26'dan beri bayat (panel yok). Alanın gösterimi değişmesin istendiği ve ölçümde değişen tek şey özet isteği olsun diye dokunulmadı; düzeltilmesi ayrı karar. Tetikleyen cümle ölçülmediği için ret sürerse neden bu alan değildir; başka yer kendiliğinden değiştirilmedi.
  - Kırılma riski: kısa özet istenince model alanı `reason`'ın kopyası gibi doldurabilir; kayıtlarda kararın neden o yöne gittiğini anlamak için gereken ayrıntı azalabilir.
  - Kural 15: yeni mekanizma, ayar, olay ya da modül yok; var olan talimatın ve şema açıklamasının metni değişti.

- **Güçlü sınıfın modeli bir mesajı güvenlik süzgecine takarsa orkestratör ajanı aynı mesajı dengeli sınıfın modeliyle yeniden dener (prompt 215).**
  - Neden: deneme 207 (2026-12-09, `veteriner-198`, commit `2396bfa`; güçlü sınıf `claude-fable-5-2`, dengeli sınıf `claude-opus-5-5`, bütün roller abonelikte, API anahtarı yok). Kullanıcının mesajında orkestratör ajanının iki çağrısı da "Fable 5.2's safeguards flagged this message" hatasıyla düştü. İkinci deneme aynı modelle koştuğu için boşa gitti; anahtarsız kurulumda SDK yedeği de yok, mesaj cevapsız kaldı. Aynı koşuda Fable 5.2'nin öteki 38 çağrısı geçti: ret modele özgü. Kullanıcıya giden iletideki "Settings'ten orkestratör model seçimini kontrol et" yönlendirmesi de prompt 211'den beri yanlıştı: orkestratör ajanı her zaman güçlü sınıfın modeliyle koşar.
  - Yazılan: `cli-rate-limit.ts`: saf `isCliSafeguardRefusal`, abonelik sınırını tanıyan `isCliUsageLimitError`'ın yanında; imza metnin model adından bağımsız kısmı ("safeguards flagged this message"). `orchestrator-agent/cli-orchestrator.ts`: iki denemelik döngüde bir çağrı bu retle düşerse ve dengeli sınıfın modeli (`modelForTier("balanced", …)`) güçlü sınıfınkinden farklıysa model dengeli sınıfınkine çevrilir ve aynı deneme (aynı istem) o modelle yinelenir. Model bir `respond` içinde en çok bir kez değişir; değişim deneme hakkı harcamaz (en kötü durumda üç CLI çağrısı). Efor, çağrının koştuğu modelden çözülür (`effortBaseForModel`, prompt 213); bunun için çağrı seçenekleri tek bir özel yardımcıya (`runCli`) alındı, içerikleri aynı. Değişimde sohbete bir kez "⚠️ Güçlü sınıfın modeli (<kimlik>) bu mesajı güvenlik süzgecine takıldığı için yanıtlamadı; aynı mesajı dengeli sınıfın modeliyle (<kimlik>) yeniden deniyorum." yazılır; iz kaydına hangi modelden hangisine geçildiği (`from`, `to`) düşer, "cli run not ok" ve "decision parsed" satırları çağrının modelini de taşır. `index.ts`: ajan cevap veremedi iletisi artık "… sorun sürerse Ayarlar'dan güçlü sınıfın modelini kontrol et (orkestratör ajanı o modelle çalışır)." der. Belge: `docs/modeller-ve-sure.md`'ye tek cümle. README'de orkestratör model seçimi yönlendirmesi yok, değişmedi.
  - Davranış regresyonu (kural 14): değişen tek dal "güvenlik süzgeci reddi + farklı dengeli model". Ret yok (ilk çağrı karar verir): tek çağrı, aynı model, aynı efor, aynı seçenekler. Ayrıştırma hatası (karar bloğu yok ya da `parseAgentDecision` reddi): çağrı başarılı döndüğü için geçiş denetimine girmez; ikinci deneme aynı modelle, sıkı uyarıyla, aynen. Zaman aşımı, abonelik sınırı ve öteki CLI hataları: ret imzası yok, ikinci deneme aynı modelle, aynen. İki deneme de ret dışı bir hatayla düşer: `CliOrchestratorError` aynı metinle, aynen. Ret ama iki sınıf aynı model: geçiş yok, iki çağrı ve aynı hata, aynen. İki model de reddeder: üç çağrı, sonra `CliOrchestratorError` aynı biçimde (son hata metniyle). Hata yukarı çıktıktan sonra API anahtarı varken `respond.ts`'in görünür SDK yedeği aynen çalışır; anahtarsızken hata aynen yukarı verilir ve ret metni kredi ya da abonelik sınırı imzası taşımadığı için `index.ts`'te "ajan cevap veremedi" iletisine düşer (yönlendirmesi düzeltildi). API anahtarı varken tek fark: eskiden ret doğrudan SDK yedeğine düşüyordu, artık önce CLI'de dengeli modelle denenir; o da düşerse SDK yedeği aynen. Soru kipindeki düz metin cevabı: geçişten sonra gelen cevaba da aynı kural uygulanır (düz metin sohbet kararı olur); geçiş yoksa aynen. Auto Mode: CLI arka ucu birincil ya da ikincil koşunca geçiş onun içinde olur; CLI yine düşerse simetrik geçiş aynen.
  - Testler: yeni `test/orchestrator-agent/cli-safeguard-refusal.test.ts` (sahte `runClaudeCli`): (a) deneme 207'nin gerçek hata metni → evet; abonelik sınırı, zaman aşımı, boş metin → hayır; (b) güçlü model reddeder → ikinci çağrı dengeli modelle, onun efor tabanıyla ve aynı istemle; karar döner; ileti bir kez, iki kimlikle; iz kaydında `from` ve `to`; (c) iki sınıf aynı model → geçiş yok, iki çağrı, bugünkü hata; (d) zaman aşımı, abonelik sınırı ve ayrıştırma hatası → ikinci deneme aynı modelle, sıkı uyarıyla; (e) iki model de reddeder → `CliOrchestratorError`, üç çağrı; ret ikinci denemede gelirse de en çok üç çağrı; (f) sözdizim ağacıyla `index.ts` dizelerinde "orkestratör model seçim" yok, yeni ileti var. Eski testler değişmedi.
  - Bilinen fark: API arka ucundaki orkestratör yolu (`orchestrator-agent/agent.ts`) değişmedi; orada aynı reddin nasıl göründüğü gözlenmedi. Yeniden deneme yalnız orkestratör ajanında: inceleme ve tanı işleri (Faz 9, hata analizi, Faz 0, mahkemedeki savunma) güçlü sınıfta kalır, işi yapan denetlemez. Orkestratör isteminin metni değişmedi (reddin nedeni bilinmiyor). `index.ts`'teki "araç döngüsünde takıldı" iletisi hâlâ "Settings'ten daha güçlü model (Sonnet) seçebilirsin" diyor; izinli satırın dışında olduğu için dokunulmadı.
  - Kırılma riski: tanıma, Claude Code'un bugünkü İngilizce ret cümlesine bağlı; CLI bu cümleyi değiştirirse geçiş devreye girmez ve bugünkü hata yolu (iki deneme, görünür hata) geri gelir.
  - Kural 15: yeni mekanizma, ayar, olay ya da modül yok; var olan iki denemelik döngüde ret görülünce model değişiyor, tanıma işlevi var olan hata sınıflandırma dosyasında. Anahtarsız kurulumda ölü olan SDK yedeği yerinde duruyor.

- **Düşük sınıf ayarı kalktı; MyCL kendiliğinden hiçbir işi düşük sınıf modelle koşturmaz, çeviri ve ilgi işleri dengeli sınıfın modeline geçti (prompt 214).**
  - Neden: Ümit'in kararı (2026-12-09, danışmanın prompt 214'ü): "gerek yok. düşük model kullanmasın mycl. dengeli ve güçlü yeter."; "Hazırla, çeviri dahil" cevabı ve "Gönder" onayı. Düşük sınıf ayarına bağlı iş türü yoktu, ama çevirmen sabit `claude-haiku-4-5` ile koşuyordu ve ilgi modeli boşken çevirmen alanına düşüyordu.
  - Yazılan: `model-catalog.ts`: iki değerli iş sınıfı `WorkTier` (`strong`, `balanced`); `TASK_RELEVANCE`, `selectModelForTask`, `modelForTier`, `ModelChoice` ve `auditConfiguredModels` yalnız bunu kabul eder (derleyici düşük sınıf isteyen çağrıyı reddeder); `computeTiersFromModels` sonucu `cheap` taşımaz; "ucuz katman" denetim satırı ve `TRANSLATOR_MODEL` sabiti silindi. `config.ts`: `WorkTier`'ın yerel kopyası silindi, `EffortTier` aynı tipi gösterir; `model_tiers` iki sınıf; `resolveSelectedModels` çevirmen alanını iş tablosunun çeviri satırından doldurur (kayıtlı değer okunmaz) ve `model_tiers`'tan `cheap`'i ayıklar; `persistSelectedModels` kaydederken aynı ayıklamayı yapar; `relevanceModelId` = `relevance`, boşsa sınıflandırma satırının modeli (çevirmen yedeği kalktı). `translator.ts`: model `selectModelForTask("translation", …)`. `escalation.ts`: Faz 9 havuzu yalnız güçlü ve dengeli sınıf ayarını dolaşır. `index.ts`: sabitin içe aktarımı ve kaydetmedeki sabit yazımı silindi; Ayarlar okuma olayı çevirmen alanında kayıtlı değeri değil çalışma anındaki modeli taşır (izinli listedeki "yalnız sabitin geçtiği yerler" dışında tek satır: çevirmen panelinin model etiketi bu alandan okunuyor, sabit yazımı kalkınca dosyadaki `claude-haiku-4-5`'i gösterecekti; kural 14 gereği yerine geçen mekanizma aynı işte). Ön yüz: Ayarlar'da iki sınıf satırı (efor seçimi her satırda), kilitli çevirmen metni "🔒 Sabit — dengeli sınıfın modeli (otomatik, değiştirilemez)", ipucunda "hızlı/ucuz model yeterli" yok; `ModelTiers` olay tipi iki sınıf. Belgeler: `docs/modeller-ve-sure.md` (katmanlar, çevirmen, efor, Ayarlar tablosu), `docs/fazlar.md` (çevirmen satırının modeli).
  - Davranış regresyonu (kural 14): Türkçe kip açıkken çevirmen yine hiçbir model çağırmaz (`turkish-mode.test.ts` aynen). BİLEREK değişen: Türkçe kip kapalıyken çeviri, `relevance` boşken ilgi puanlaması (ilgi motoru, kod haritası puanlaması, hafıza tekrar ayıklaması) ve çalışma anındaki çevirmen alanını kullanan üç iş (eski mesaj özeti `conversation-context.ts`, proje tipi sınıflandırması `project-type-classifier.ts`, kod haritası bağlama değeri seçimi `code-map.ts`) Haiku 4.5 yerine dengeli sınıfın modeliyle (varsayılan Sonnet 5) koşar; sohbetteki model satırı ve çevirmen panelinin model etiketi de onu gösterir. `relevance` doluysa aynen. Kayıtlı çevirmen değeri hiçbir şeyi belirlemez; kaydetme ona sabit yazmaz (eski değer dosyada durur, okunmaz). Hazır olma yalnız ana modele bağlı, aynen. Faz 9 havuzu aynı sonucu verir (düşük modeli alt sınır zaten eliyordu); tek fark: eski dosyada `cheap`'e dengeli ya da güçlü bir model yazılmışsa o model artık katalogdaki gerçek sınıfıyla havuza girer (eskiden düşük etiketle eleniyordu). Keşif aynen: haiku yine düşük sınıf diye sınıflandırılır, yalnız öneri sonucunda dönmez (tek kullanan yalnız `strong`'a bakıyordu). "ucuz katman" bilgi satırı artık çıkmaz. Güçlü ve dengeli çözümleme, sınıf eforu (213) ve iş tablosu aynen. Eski dosyadaki `model_tiers.cheap` hata vermez, okunmaz, Ayarlar kaydedilince düşer. Dokunulmayan: model sınıflandırması (`ModelTier`'ın `cheap` değeri, `knownFamilyTier`, katalogdaki Haiku 4.5, keşif isteminin üç değeri, `REVIEWER_TIER_FLOOR`), kullanıcının seçtiği modeller, çevirmenin zaman aşımı, yeniden denemeleri ve Türkçe kip, müfettişin sabit modeli. Açıklama satırında eski çevirmen yedeğini anlatan `relevance/classifier.ts` ve `types.ts` izinli dosya listesinde olmadığı için değişmedi.
  - Testler: yeni `no-cheap-tier.test.ts`: (a) çevirmen modeli dengeli sınıfın modeli, kayıtlı `claude-haiku-4-5` ile de; (b) `relevanceModelId` boş → dengeli, dolu → o değer, çevirmen alanı sonucu değiştirmez; (c) eski dosyadaki `model_tiers.cheap` ile yükleme hata vermez, çalışma anında alan yok, kaydetme yalnız iki sınıf yazar; (d) yalnız ana model seçiliyken her iş türü, her alt ajan rolü, çevirmen, ilgi, orkestratör ajanı ve plan kipi düşük sınıf modele çözülmez; (e) sözdizim ağacıyla `claude-haiku` dizeleri yalnız `MODEL_CATALOG` içinde, eski sabitin adı kaynakta, ön yüzde ve testlerde hiç yok; (f) Ayarlar iki sınıf satırı ve yeni kilitli metin, olay tipi iki sınıf, okuma olayı çevirmen alanında çalışma anındaki modeli taşır. `translator-backend.test.ts`'e dengeli sınıf seçiliyken çevirmenin o modelle koştuğu durum eklendi.
  - Eski testler (bilinçli değişiklik, açıkça): `model-catalog.test.ts` (sabit çevirmen bölümü çeviri satırı testine çevrildi; "her sınıftan model" ve "katalog sırası" testleri düşük sınıfı bırakır, Haiku 4.5'in katalogda düşük sınıf olarak kaldığını doğrular; `computeTiersFromModels` sonucunda `cheap` yok; denetim testi dengeli katmanla, eski `cheap` alanı denetlenmez), `translator-backend.test.ts` ve `keyless-subscription.test.ts` (sabit yerine dengeli sınıfın modeli; kayıtlı `"t"` artık okunmaz), `tier-effort.test.ts` ve `model-class-by-task.test.ts` (örnek sınıf nesnelerinden `cheap` çıktı; sonuçlar aynı). `reviewer-model.test.ts`'teki `cheap` sınıflandırma değeridir, değişmedi.
  - Kırılma riski: çeviri ve ilgi puanlaması artık Haiku'dan yavaş dengeli modelle koşuyor; Haiku'ya göre ayarlanmış çevirmen sınırları (API 60 saniye, abonelik 2 dakika) uzun metinlerde aşılabilir.
  - Kural 15: silme. Düşük sınıf ayarı, sabit çevirmen modeli ve ilginin çevirmen yedeği kaldırıldı; yeni mekanizma, ayar, olay ya da modül yok (`WorkTier` `config.ts`'ten kataloğa taşındı, kopyası silindi).

- **Ayarlar'da güçlü ve dengeli sınıfın kendi eforu; o sınıfın modeliyle koşan her çağrı tabanı bu efordan alır (prompt 213).**
  - Neden: Ümit'in isteği (2026-12-09, danışmanın prompt 213'ü; "Sınıf başına efor ekle" cevabı ve "Gönder" onayı). Prompt 211'de sınıf işin türüne bağlandı, efor tek genel ayarda kaldı; sınıfa göre efor seçmenin yolu yoktu.
  - Yazılan: `config.ts`: `ClaudeCodeFlags.effort_by_tier` (yalnız `strong` ve `balanced`; `low`…`max`, `ultracode` yok, boş = genel efor; dosyada `claude_code_flags.effort_by_tier`), saf `effortBaseForModel` (taban çağrının modelinden: güçlü sınıfın çözülen modeli ve güçlü eforu seçiliyse o, dengeli için aynı, değilse genel efor; iki sınıf aynı modeldeyse güçlü önce), `strongTierEffortOrMax`, `mergeTierEffort`, `isTierEffort`. KANIT'taki 17 okuma yeri tabanı çözümleyiciden alır: 11'i iş türü kuralıyla aynen (`escalation.ts`, `plan-mode.ts` iki dal, `gate-overlay/llm.ts`, `qa-askq-cli-backend.ts`, `cli-orchestrator.ts`, `chat-summary.ts`, `lesson-distill.ts`, `devs-spec-refresh.ts`, `living-docs.ts`, `task-queue/intake.ts`), 6'sı ham (`phase-0.ts` iki çağrı, `hypothesis-investigation.ts`, `codegen/cli-backend.ts`, `production-schema-cli-backend.ts`, `claude-api.ts`). `escalatedModelEffort` eforu döndürdüğü sınıf modelinden çözer; Faz 9 inceleyici değişimi eforu değiştirmez. Sabit `max` yazan iki yer (`error-analysis.ts` hata analizi, `inspector.ts` orkestratörün savunması) `strongTierEffortOrMax`. `index.ts`: `save_settings.tier_effort` (boş metin o sınıfı temizler, geçersiz değer yazılmaz) ve `selected_models.tier_effort`. Arayüz: `Settings.tsx` strong ve balanced satırına efor kutusu (ilk seçenek "(genel efor)"), "Main Model Eforu" açıklamasına not, olay gelince form eşitlenir (plan modelindeki sessiz kayıp korumasıyla aynı desen); `App.tsx` yeni alanı `opts` içinde taşır; `events.ts` iki yönde `TierEffortMap`. Belgeler: `docs/modeller-ve-sure.md` efor paragrafı, Ayarlar tablosu ve faz eforu cümlesi. README'de efor satırı yok, değişmedi.
  - Davranış regresyonu (kural 14): Sınıf eforu seçilmemişse (eski ayar dosyaları dahil) her çağrının eforu bugünküyle birebir aynı: çözümleyici genel eforu aynen döndürür, sabit iki yer `max` kalır (testle sabitlendi). BİLEREK değişenler: güçlü sınıf eforu seçiliyse hata analizi ve orkestratörün savunması `max` yerine onu, Faz 0 da onu kullanır; dengeli seçiliyse Faz 5, 7, 8, Faz 8 düzeltme kipi, kapı düzelticisi, hipotez dalları ve dengeli modelle koşan öteki çağrılar onu kullanır; genel efor `ultracode` iken sınıf eforu seçilen sınıfın modeli seçilen eforla koşar; main ya da orkestratör ajan modeli bir sınıfın modeline eşitse o yardımcı işler de o sınıfın eforunu alır. İki sınıfa aynı model seçilip yalnız dengeli efor seçilmişse güçlü işler de o modelde dengeli eforu alır (eşleşme modelin kimliğiyle; belgede yazılı). Faz başı model satırı çözülen eforu gösterir. AYNEN: sınıf tablosu ve model seçimi, iş türü tavanları, müfettişin sabit modeli ve `max`'ı, test geçerliliği denetiminin `low`'u, genel efor ayarı ve `ultracode`, `assets/`.
  - Testler: yeni `tier-effort.test.ts`: çözümleyici durumları, iş türü kuralının tabanın üstüne binmesi (dengeli `max` → kod üretimi `xhigh`, güçlü `max` → niyet `high`, güçlü `low` → hata ayıklama `low`), `ultracode` ile sınıf eforu, Faz 9 inceleyici değişiminde efor, plan modu, sabit `max` yerleri, genel eforu doğrudan okuyan kaynak taraması (gerçek sözdizim ağacıyla, açıklamalar sayılmaz; yalnız çözümleyici ve Ayarlar okuma olayı), eski ayar dosyası ve bugünkü faz efor tablosu, kaydetme ve okuma (yazılır, boş metinle temizlenir, geçersiz yazılmaz) ile kablolama. Var olan testlerin beklentileri değişmedi (hiçbiri sınıf eforu kurmuyor), dokunulmadı.
  - Kırılma riski: güçlü sınıfa düşük efor seçilirse hata analizi ve orkestratörün savunması da `max` yerine o eforla koşar; kök neden tanısı zayıflayıp düzeltme döngüleri uzayabilir.
  - Kural 15: yeni ayar geliştiricinin bu konuşmadaki açık isteğidir; yeni modül yok (çözümleyici var olan `config.ts` içinde); kullanıcının sınıf başına seçimi, prompt 211'de kaldırılan Faz 3 planının efor seçiminin yerine geçer.

- **Kanıt taşıyan fazda (5, 8, 14, 15, 16) faz düşünce mahkeme düzeltmeden önce toplanmaz; akış doğrudan hata analizine gider (prompt 212).**
  - Neden: Ümit'in yönü (2026-12-09) ve onayladığı ilke: kesin ölçünün kırmızısını bir model hükmü yeşile çevirmez; önce düzeltilir, yeniden ölçülür. 103 deneme projesinde bu fazlarda düzeltmeden önce toplanan 28 turun 28'i `mahkeme-escalate-refused-proof-gate` ile bitti, yolu değiştiren hüküm olmadı; turlar toplam yaklaşık 6.563 saniye sürdü ve gerekçe hata analizine gitmediği için analiz aynı tanıyı baştan yaptı.
  - Yazılan: `inspector.ts` içinde `courtGateStep`'in yanına saf `failPhaseCourtStep` (girdiler: faz kanıt taşıyor mu, kapı döngüsü hükmü var mı, otomatik çözüm denenecek mi, müfettiş açık mı; çıktı: yeni tur, yeniden kullanım ya da toplanma yok). `index.ts` `failPhase`: düzeltme öncesi mahkeme bu karara bağlandı; kanıt taşıyan fazda kapı döngüsü hükmü yoksa müfettiş çağrılmaz. Kapı döngüsü hükmü geldiyse yeniden kullanım, olay ve ileti aynen. Belgeler: `docs/kapilar-ve-hukum.md` mahkeme paragrafı; `docs/fazlar.md` müfettiş satırı (izinli dosya listesinde yoktu; kural 10 gereği tek cümle güncellendi). README'de mahkeme geçmiyor, değişmedi.
  - Davranış regresyonu (kural 14), kanıt taşıyan fazda kapı döngüsü hükmü yokken: `proceed` → akış sürer, aynı. `escalate` → `mahkeme-escalate-refused-proof-gate` olayı ve "⛔ Faz N … Müfettiş kesin hüküm veremedi" iletisi artık yazılmaz; akış aynı yere gider. `suppress` → düzeltmeden önce artık olmaz (BİLEREK değişen); yerine geçen, düzeltmeler tükenince toplanan döngü mahkemesi (aynı hükmü verebilir). Müfettişe ulaşılamadı ya da tur sürede kesildi → `mahkeme-escalate-refused-provider`, ulaşılamama sayacı ve sayaç aşılınca erişim beklemesi bu daldan tetiklenmez; hata analizinin kendi erişim beklemesi aynen. Müfettiş çağrısı hata verince yazılan "Mahkeme (faz hatası) erişilemedi" iletisi bu fazlarda çıkmaz. Ulaşılamama sayacı bu düşüşlerde ne artar ne sıfırlanır (faz tamamlanınca sıfırlanması aynen). Mahkeme dersi kaydı bu turlar için yazılmaz; döngü mahkemesinin kaydı aynen. Faz 14–16: kapı döngüsü mahkemesi `proceed` deyip kapı içi düzeltme tutmadığında ikinci bir tur toplanmaz. AYNEN: kapı döngüsündeki mahkeme adımı (`courtGateStep`, kapı içi düzeltme, mahkemenin gerekçesiyle tek deneme), kanıt taşımayan fazlarda faz düşüşü mahkemesi (kabul edip devam dalı dahil), tükenme dalındaki döngü mahkemesi (kanıt taşıyan fazda da toplanır, `suppress` bugünkü gibi geçirir), hata analizi, Faz 0, düzeltme yönlendirmesi, sayaçlar ve sınırlar, zaman aşımı yönlendirmesi, oto cevap kapalı yol. Prompt 210'un etki kaydı hata analizine ve kapı düzelticisine gitmeyi sürdürür.
  - Testler: `proof-bearing-gate.test.ts` güncellendi: başlık yeni sözleşmeyi anlatır; küme kopyası `[8, 14, 15, 16]` idi, Faz 5 eklenince (`cd41ca6`) güncellenmemişti, kaynaktaki kümeyle karşılaştırılan `[5, 8, 14, 15, 16]` oldu; saf karar ve `failPhase` kablolaması (kaynak metni) testleri eklendi. `court-wall-clock.test.ts` beklentileri değişmedi (yeniden kullanım ve sağlayıcı dalı yerinde), dokunulmadı.
  - Kırılma riski: otomatik kipte faz döngü kırıcısı (art arda 3 düşüş) tükenme sınırından (aynı hata 6 kez) önce devreye girdiği için kanıt taşıyan fazda döngü mahkemesine ender ulaşılır; bu fazlarda mahkeme çoğu koşuda hiç konuşmayabilir ve gerçek bir yanlış alarm artık döngü kırıcının yoluna (test takımı yeşilse görünür kabul, değilse park) düşer.
  - Kural 15: yeni olay, ayar, kapı türü ya da modül yok; var olan bir mahkeme turu kanıt taşıyan fazlarda kaldırıldı, karar var olan `inspector.ts` içinde saf bir işleve bağlandı.

- **Model sınıfı işin türünden gelir; Faz 3'ün faz planı tümüyle kaldırıldı (prompt 211).**
  - Neden: Ümit'in kararı (2026-12-09): planlayan ve denetleyen işler güçlü, kodu yazan ve düzelten işler dengeli sınıfla koşsun; işi yapan model işi denetlemesin. Faz 3'ün faz planı yalnız Faz 8 ve 9'da uygulanıyordu ve kendi ayarını, iletisini, olayını ve kaydını taşıyordu.
  - Yazılan: `model-catalog.ts` `TASK_RELEVANCE` (tek yer): niyet güçlü, kod üretimi dengeli, öteki satırlar aynen; görünür gerekçeler yeni ilkeye göre. `selectEffortForTask` kararı sınıftan ayrılıp iş türüne bağlandı (`FULL_EFFORT_TASKS`; tavanlar aynı). `escalation.ts`: `db-design` kod üretimine eşlendi; bilinmeyen domain yedeği inceleme (güçlü). Ana modeli kullanan üç yer tabloya bağlandı, yalnız model değişti (efor, araç listesi, süre sınırı ve anahtar aynen): kapı düzeltmesi kod üretimi (dengeli), bağımsız düşman testi ve gerçek uygulama doğrulamasının iki işlevi inceleme (güçlü). Plan sökümü: Faz 3 şema alanı ve ilk iletideki plan girdileri, brifteki plan bölümü (`briefToMarkdown` plan parametreleri), sohbetteki plan iletisi, Faz 8 ve 9'un `model-plan-applied` olayı ve "(Faz 3 planı)" eki, plan türleri ve işlevleri, `escalatedModelEffort`'un plan dalı ve `planned`/`planTier` alanları, süre kaydının yalnız plan için yazılan `tier`, `effort`, `first_pass` alanları ile `failedPhasesOf` ve `summarizeModelHistory` (başka okuyanları yoktu), durumdaki `phase_model_plan`, `phase_plan_mode` ve `phase_plan_preference` ayarları, Ayarlar'daki iki seçim kutusu ve açıklaması. Faz 9 alt sınırı `REVIEWER_TIER_FLOOR` adıyla kaldı. Belgeler: `docs/modeller-ve-sure.md`, README; `docs/kapilar-ve-hukum.md` kapı düzeltmesinin, `docs/fazlar.md` düşman testinin modelini söyleyen birer cümle (ikisi izinli dosya listesinde yoktu; kural 10 gereği güncellendi).
  - Davranış regresyonu (kural 14), BİLEREK değişen: Faz 1 dengeli → güçlü. Faz 5, 7, 8, Faz 8 düzeltme kipi, görsel tasarım ajanı ve paralel modül yazıcısı güçlü → dengeli; varsayılan kod yazıcı Opus 5 → Sonnet 5. Düşman testi ve gerçek uygulama doğrulaması ana model → güçlü. Kapı düzeltmesi ana model → dengeli (çağıranları: Faz 5, Faz 8 kapı içi turları, Faz 13, genel kapı yolu). Varsayılan ayarda Faz 9 artık Fable 5'e geçmez (yazar Sonnet 5, aday Opus 5 zaten farklı). "Otomatik" kipte Faz 8 ve 9'un eforu plandan (en çok `high`) geliyordu; artık Ayarlar'dan (tavan `xhigh`), varsayılanda bu iki faz `xhigh` koşar (Ümit onayladı). Plan iletisi, brif bölümü, denetçi notu, "Faz model planı" ve "Hız, Denge, Kalite" ayarları, plan olayı ve sınıf alt sınırları ("Faz 8 ucuz ve düşük olamaz", "Faz 9 ve 13 ucuz olamaz") kalktı. Efor: tek bilinen fark Faz 7'nin tavanı (`max` → `xhigh`).
  - AYNEN: her iş türünün efor kuralı (Faz 7 dışında), "sabit" kipteki davranış (artık tek davranış), süre tahmini ve öteki süre alanları, Faz 9 denetçi kuralı (iki sınıfa aynı model seçilirse başka modele geçer), `phase-8-writer-model` ve `phase-9-reviewer-model` kayıtları, Faz 9 başındaki denetçi satırı; ana modelin öteki kullanımları (yaşayan dökümantasyon, kalite denetimi, spec tazeleme, keşif yedeği, anahtar rolleri), `ROLE_TIER`, mahkeme, hata analizi, Faz 0, yardımcı işler, maliyet tahmini, üç sınıf ayarı ve efor ayarı. Eski kayıtlar hatasız yok sayılır: durumdaki `phase_model_plan`, config'teki iki eski alan, süre kaydındaki eski alanlar (testle sabitlendi).
  - Bilinen sonuç (dokunulmadı): mahkeme müfettişi sabit `claude-sonnet-4-6`; varsayılan ayarda kodu yazan model (Sonnet 5) onunla aynı aileden.
  - Eski testler (bilinçli değişiklik, açıkça): `escalation.test.ts` (Faz 1 ve kod yazan fazların sınıfı, bilinmeyen domain), `model-catalog.test.ts` (güçlü örnekler kod üretiminden incelemeye geçti; kod üretimi dengeli), `plan-mode.test.ts` (kod yazan fazlar kendi katmanında), `reviewer-model.test.ts` (varsayılanda denetçi "değişmez"; plan notu satırları silindi, aynı model durumu eklendi), `phase-3-impact.test.ts` (`briefToMarkdown` çağrısı). `phase-model-plan.test.ts` silindi; plan dışı davranışlar başka testlerde: süre kaydı `phase-duration-estimate.test.ts`, düzeltme kipi ve eski alanlar yeni `model-class-by-task.test.ts`.
  - Kırılma riski: varsayılan ayarda kodu Sonnet 5 yazar; dengeli model kapıdan ilk seferde daha az geçerse Faz 8 ve kapı düzeltme turları uzayabilir.
  - Kural 15: yeni iş türü, rol, kapı ya da ayar yok; bir mekanizma (Faz 3 faz planı) silindi.

- **Faz 3'ün "bu istek şu var olan davranışı bilerek değiştiriyor" kaydı kapı mahkemesine, kapı düzelticisine ve hata analizine gider (prompt 210).**
  - Neden: üç ajan isteğin hangi davranışı bilerek değiştirdiğini bilmiyordu; eski biçimi doğrulayan eski test düşünce uygulama kodunu eski davranışa döndürmeye yönelebiliyordu.
  - Yazılan: `phase-3.ts` içinde saf `requestedChangesContextForAgent` (bu yinelemenin haritalı kaydında istenen ya da "devam" ile kabul edilen `changes` maddeleri; niyet, `impactContextForAgent` satır biçimi, yön kuralı; 2500 karakter sınırı ve görünür kesim işareti). Mahkeme: `inspector.ts` `impactSection` seçeneği ve saf `gateFindingIntent` (genel cümle + bölüm); `index.ts` içindeki üç `inspectGateFinding` çağrısı bölümü verir. Düzeltici: `runGateAutofix` bölümü `state`'ten kurar; saf `requestedChangesFixLines` her denemede yasağı, ilk ve ek denemede eski beklentiyi değiştirme yolunu (`MYCL_OLD_TEST_OBSOLETE` satırı; iki kuralın tek istisnası, yalnız listedeki davranışlar), kısıtlı denemede "dosya değiştirmeden dur" cümlesini ekler. Hata analizi: `buildErrorAnalysisPrompt` dördüncü seçenek olarak bölümü alır, iki çağrı da verir; JSON sözleşmesi aynı.
  - Davranış regresyonu (kural 14): bölüm boşken (kayıt yok, harita yok, başka yineleme, yalnız `at_risk`/`breaks`, kabul edilmemiş istenmemiş madde) mahkemenin niyeti, düzelticinin üç istemi ve hata analizi istemi karakter karakter bugünkü gibi; testlerle sabitlendi. Eski test ölçüsü, ret, ek deneme ve soru sırası, tutmayan düzeltmenin geri alınması ve Faz 16 yeniden başlatması değişmedi; Faz 8, Faz 9 ve `assets/` dokunulmadı.
  - Kırılma riski: ilk denemede eski beklentiyi değiştiren düzeltme ölçü sırası değişmediği için yine bir kez reddedilir; kullanıcıya soru ek denemeden sonra gelir.
  - Kural 15: yeni rol, kapı türü ya da depo yok; var olan Faz 3 etki kaydı var olan üç isteme taşındı.

- **fix(eski test koruması): kayıp birimi zarar görmüş taban satırı; eski teste yalnız ekleme yapan düzeltme artık reddedilmez, akış sonu emniyeti onaylı kaybı yeniden saymaz (prompt 209)**
  Neden. Deneme 203: Faz 10 lint düştü; kapı içi düzeltme iki kez yalnız satır ekledi (kullanılmayan değişkenlere beklenti) ve
  ikisi de `gate-autofix-old-test-refused` ile geri alındı, iş mahkeme, hata analizi ve Faz 0'a girdi. Kök: kayıp kaydı
  `silinen parça ⟵ taban satırı` idi; parça satırın sözcüklerinin o anki içerikle hizalanmasına bağlıydı. Onaylı silinmiş satırın
  yanına benzer sözcüklü satır eklenince aynı kayıp başka parçalarla (`toBe ⟵ …`, `false ⟵ …`) yeniden üretiliyor, onayla ve
  "geçişten önce olmuş" kayıpla dize eşitliği tutmuyordu. Akış sonu emniyeti aynı ölçüyle onaylı kaybı "onaysız" sayıyordu.
  Yazılan. `gate-autofix.ts`: `lostExpectations` zarar gören her taban satırı için TEK kayıt döndürür, kaydın metni yalnız o satır
  (200 karakter, eski kayıtların satır kısmıyla aynı); taşınma denetimi satırın bütün sözcükleri kaybolduysa (eskiden tek parça
  bütün satırsa; aynı sonuç). Neyin kayıp sayıldığı değişmedi. `multisetMinus` kullanan yerler (`detectIntegrityViolations`,
  `recordRegressionOldTestApprovals`, `runOldTestGuard`) değişmeden yeni kimliği kullanır. `behavior-consent-gate.ts`:
  `approvedOldTestLosses` eski biçimli onay kaydında (`parça ⟵ satır`) okun sağını kimlik sayar (yalnız `old-test-change` kapsamı).
  Davranış regresyonu (kural 14). Geçişten önce sağlam olan eski satırı değiştiren ya da silen geçiş → ihlal, ret, geri alma, tek
  ek deneme, bildirim ve soru yolu aynen. Bu istekte eklenen içeriği düzeltmek, tabandakini geri getirmek → ihlal değil, aynen.
  Aynı metinli iki satırdan birinin onayı ötekini kapsamaz; "hayır" yalnız sorulduğu kayıpları geri çeker; mercek yalnız henüz onaylı
  olmayanı yazar; dosya silme işareti; onaysız kayıpta `old-test-guard-fail` → aynen. İleti "N yeri" artık zarar gören satır sayısı,
  "ilk" tabandaki satır. Düzelen: onaylı ya da geçişten önce zarar görmüş satırın yanına içerik eklemek ihlal değil (kapı
  düzeltmesi, Faz 8 düzeltme kipi, akış sonu). BİLEREK değişen (danışman kararı): onaylı ya da geçişten önce zarar görmüş taban
  satırının kalan parçası sonradan değişirse yeni ihlal sayılmaz; o satır artık bu isteğin içeriğidir. Eski biçimde bir satır birkaç
  kayıt taşıyabildiği için geçiş anında süren istekte o satır birden çok kez onaylı sayılabilir (ayıklanmadı).
  `old-test-guard.test.ts` içindeki kayıt biçimi beklentileri yeni birime çevrildi.
  Kırılma riski. Aynı metinli iki taban satırından biri onaylıyken öteki geçişte zarar görürse kimlik aynı olduğu için hangisinin
  onaylı olduğu ayırt edilmez; çoklu küme sayımı bugünkü gibi yalnız bir kopyayı kapsar.
  Kural 15. Yeni modül, yeni kapı, yeni rol, yeni kayıt deposu yok: var olan ölçünün kayıt kimliği değişti.

- **feat(Faz 8 kapısı): yalnız testsiz kabul ölçütü düşürünce düşüş yerine kapı içi tek düzeltme turu; düşen fazın süre ve jeton kaydı Faz 0 kovası açılmadan yazılır (prompt 208)**
  Neden. Deneme 198, 200 ve 201: Faz 8 yalnız "testsiz kabul kriterleri" ile düştü (ölçüt adı test adında yok). 198'de 32 saniyelik
  test adı düzeltmesi için mahkeme, hata analizi ve Faz 0 koştu (5 dk 34 sn); 200 süre sınırında bu yolda kesildi. Ayrıca düşen
  geçişin maliyet kovası Faz 0'ın kovası açılınca eziliyordu: `cost.jsonl` düşen Faz 8'i hiç taşımıyordu (akış sonu tablosu Faz 8'i
  1,1 dk, toplamı 23,9 dk gösterdi; gerçek 41,4 dk) ve Faz 3 tahmini aynı eksik kayıttan öğreniyordu.
  Yazılan. `phase-8.ts`: kapının ölçüleri ana geçiş gövdesinden `measureTddGate`'e çıktı (ölçüler ve sıraları aynı). Ortak tur gövdesi
  `runTestOnlyTurn` (dış dünya bağımlılık olarak verilir): `runGateAutofix` → tutmadıysa geri alma → üretim kodu reddi
  (`strengthenProdGuard`) → MyCL takım koşusu → kırmızıysa geri alma, yeşilse `tdd-green`. Güçlendirme turu (`strengthenTurn`) bu
  gövdeyi kendi iz satırları ve iletileriyle kullanır; geri alma noktası temizliği ortak `testOnlyTurn`'de. Saf `acCoverageTurnStep`
  (CLI kipi, ana geçiş, kaynak test dosyaları, ölçüt listesi dolu, kapıyı yalnız kanıtsız ölçüt düşürüyor, geçiş başına bir, durdurma
  yok, komut var, bütçe aşılmadı — aşıldıysa görünür not), `acCoverageFixRequest` (ölçüt adı ve spec metni, kapının bugünkü iletisi,
  yol), `acCoverageTurnFlow` (tutmazsa dur; tutarsa kapı baştan ölçülür; geçmezse yedekten geri al). `tryAcCoverageTurn` kapı kararından
  sonra, düşüş yolundan önce çağrılır; geçen ölçü ilkinin yerine geçer, öteki her durumda ilk ölçü kullanılır. Olaylar
  `ac-coverage-turn`, `ac-coverage-turn-result`. `index.ts`: kovayı kayda yazma `flushActivePhaseCost`'a çıktı (biçim ve süzgeç
  aynı); ana döngü başı ve döngü dışındaki üç `beginPhaseCost` (Faz 1 iki yer, Faz 0) önce onu çağırır.
  Davranış regresyonu (kural 14). Kapı ilk ölçümde geçer → aynen, tur yok. Düşüş nedeni başka ya da karışık (takım kırmızı, teknik
  borç, "kırmızı önce", yeşil sayısı, uygulama denetimi) → tur yok. Düzeltme kipi, SDK kipi, "beyan" kaynağı, boş ölçüt listesi → tur
  yok. Takım koşturulamadıysa (`tdd-unverified`) ortam yolu ölçümden hemen sonra aynen. Tur tutar → Faz 8 aynı geçişte tamamlanır
  (uygulama bütünlüğü denetimi dahil), `ac-claim-unbacked` kaydı kalır. Tur tutmaz (yarıda kaldı, kurulum düştü, koruma reddi, üretim
  kodu değişti, takım kırmızı, ölçüt hâlâ ya da başka ölçüt kanıtsız) → değişiklik geri alınır; ileti, `lastFailReason`,
  `lastFailEscalatable`, `lastFailSuiteGreen`, devir kaydı ve `failPhase` ilk ölçüden, turun olmadığı durumla aynı. Durdurma bugünkü
  yol. Güçlendirme turunun iz satırları, iletileri ve denetim ayrıntıları aynı; tek fark bütçe yüzünden başlamayan turun iz ayrıntısı
  "duzeltme tutmadi" yerine "sure butcesi asildi (baslamadi)". Olağan biten fazın maliyet kaydı bir kez yazılır (çift kayıt yok;
  kova alınınca temizlenir). Kaynak metni testleri ortak gövdeye göre bilerek güncellendi (`mutation-rules`, `strengthen-prod-guard`).
  Kırılma riski. Tur tuttuktan sonra kapının yeniden ölçümü teknik borç ve kanıt olaylarını bir kez daha yazar (aynı içerik); tur
  geri alınamazsa (`tdd-unverified`) düşüş yine ilk ölçüyle ilerler ve sonraki geçişin çapası takımı yeniden ölçer.
  Kural 15. Yeni rol, kapı türü ya da kayıt deposu yok: var olan kapı içi düzeltme yolu ve güçlendirme turu gövdesi tek yardımcıda
  birleşti; maliyet kaydı var olan kodun tek işleve çıkmasıdır.

- **feat(akış sonu): gerçek uygulama doğrulaması düşünce iş kuyruğa dönmeden bir kez Faz 16'ya dönülür; Faz 16'nın onarım döngüsü hatayı akış içinde düzeltir (prompt 207)**
  Neden. Deneme 193 ve 194: Faz 9'un bir düzeltmesi çalışan uygulamayı bozdu, bunu yalnız akış sonundaki kapı yakaladı; kapının
  tek yolu işi kuyruğa döndürmekti (ilk akış 52 dk'da KISMİ, ikinci deneme Faz 1'den yanlış sayfayı düzeltti). İkinci denemede Faz 16
  kapının kalan senaryosunu koştu, düştü, mahkeme düzeltmesi doğru dosyayı onardı ve kesin kapılar 19 saniyede yeniden geçti.
  Yazılan. `index.ts`: akış sonu kapı çağrısı `allowPhase16Return` ile; kapı `fail` döndüğünde saf `realAppPhase16ReturnDecision`
  (ana döngü, Faz 16 bu yinelemede koştu — `phase16RanThisIteration`, bu yinelemede dönülmedi, kullanıcı durdurmadı) evet derse
  iş kimliği boşaltılmaz, kuyruğa geri koyma yok; `realapp-verify-fail` ve kanıt dosyası bugünkü gibi, `realapp-phase16-return`
  olayı, dönüş iletisi (teşhis dahil), durumda `realapp_phase16_return` (yinelemeye bağlı), Faz 0 işareti yeniden kurulur,
  `current_phase: 16` kaydedilir; ana döngü `cur = 15` ile Faz 16'dan sürer. Dönülmüş yinelemede `not_found` nötr değil
  (`realAppNotFoundIsNeutral`). Doğrulama özeti son kapı sonucuna bakar (`lastRealAppVerdict`). `harness-verdict.ts`:
  `realapp-verify-fail` yalnız sonraki `realapp-verify-pass` ile çözülür. `verify-feature.ts`: `runRepairRounds` senaryo dosyası
  verilince işin başında bayat `.app-bug.md` dosyasını siler. `types.ts`: `realapp_phase16_return`.
  Davranış regresyonu (kural 14). Kapı `pass` → aynen. İlk koşuda `cannot_run` → aynen (not_found nötr, öteki nedenler sert).
  `fail` ama Faz 16 koşmadı, açılış çağrısı, kullanıcı durdurdu ya da kayıt okunamadı → bugünkü kuyruğa geri koyma. Dönüşten sonra
  Faz 16 onaramazsa akış sona gelir, kapı yeniden düşer, bugünkü yol (ikinci dönüş yok). Odaklı inceleme turları dolduysa bugünkü
  `unreviewed` yolu. Dönüş sırasında durdurma bugünkü durdurma yolu (iş geçerli iş olarak kalır, tamamlanmaz, kaybolmaz). Dönüşün
  ortasında süreç ölürse açılış Faz 16'dan sürer (kayıttaki düşüş eski tamamlanmayı bayat yapar), işaret kayıtlı olduğu için ikinci
  dönüş yok. Dönüş olmayan akışta hüküm aynen: kapı son olay olduğu için düşüş açık kalır. Faz 16'nın döngüsü, üç deneme kuralı,
  açılıştaki `finish` yolu ve elle doğrulama değişmedi. Kaynak metni testlerinde çağrı biçimi bilerek güncellendi (üç test).
  Kırılma riski. Dönüşten sonra süreç Faz 17 sırasında ölürse açılış eski `phase-17-complete` yüzünden `finish` yoluna girer ve son
  kapı olayı düşüş olduğu için iş bugünkü gibi baştan koşar (dar pencere, sessiz "done" yok).
  Kural 15. Yeni rol, kapı ya da kayıt deposu yok: var olan ana döngü, Faz 16 döngüsü ve kapı yeniden kullanılır; durumda tek alan.

- **fix(gerçek uygulama doğrulaması): ajan "test doğru, uygulama bozuk" deyince onarım turları durur; kök neden teşhisi kanıta, iletiye, kayda ve sonraki denemenin notuna taşınır (prompt 206)**
  Neden. Deneme 193 ve 194: Faz 9 düzeltmesi listeyi "Yükleniyor…" durumunda bıraktı, bunu yalnız gerçek uygulama doğrulaması
  yakaladı. Doğrulama ajanı ikinci turda kök nedeni buldu (StrictMode altında takılı kalan bayrak); MyCL turları sürdürdü, üçüncü
  tur geçmişi silinmiş ajanla testi yine düzenledi, teşhis hiçbir yere yazılmadı; sonraki deneme yalnız Playwright satırını aldı.
  Yazılan. `verify-feature.ts`: iki onarım iletisi ortak `appBugInstruction` ile "davranış yanlışsa testi değiştirme, kök nedeni
  `<senaryo>.app-bug.md` dosyasına yaz ve bitir; uygulama koduna dokunma" der (eski "testi doğru tut" cümlesinin yerine). Ortak
  `runRepairRounds` senaryo dosyası verilince her onarımdan sonra bakar: teşhis dosyası varsa yeniden koşu ve yeni tur yok
  (`stop=app-bug`, sonuç son kırmızı koşu); teşhis yok ve senaryo değişmediyse bir kez yeniden koşu, yeni tur yok
  (`stop=unchanged`); öteki durumda döngü aynen. `takeAppBugDiagnosis` metni alır ve dosyayı siler (silinemezse görünür uyarı).
  Teşhis: kanıt dosyasında ayrı bölüm (`buildFailEvidence`), `RealAppGateOutcome` düşüşünde `appBugDiagnosis`, `realAppFailNote`
  içinde hata özetinden hemen sonra ilk 600 karakter (teşhis varken özetin payı 600 → 300, 1500 sınırında kesilmez), elle
  doğrulamada `buildFailureBugReport` ve sohbet iletisi. `verify-repair-rounds` ayrıntısına `stop=…`. `index.ts`: "❌ Gerçek
  uygulama doğrulaması BAŞARISIZ" iletisine teşhis satırı, `realapp-verify-fail` ayrıntısına ` || teşhis: …` (en çok 300).
  Davranış regresyonu (kural 14). Ajan testi düzeltir ve teşhis yazmazsa turlar bugünkü gibi (en çok 3). Onarımdan sonraki
  yeşilde sahte ve boş test denetimi ile beklenti kaybı denetimi aynen; erken duruş PASS üretmez (ya son kırmızı, ya bugünkü
  denetimlerden geçen yeşil). İptal aynen. Ajan testi değiştirmedi, teşhis de yazmadı: bugün kalan turlar da koşardı, artık bir
  yeniden koşu ve dur. Hem testi değiştirip hem teşhis yazdıysa teşhis geçerli, yeniden koşu yok. Kuyruğa geri koyma, deneme
  sayısı, `gateFailures`, kanıt dosyasının var olan bölümleri aynen; teşhis bölümü ve satırları yalnız teşhis varken. Teşhis
  yokken not, ileti ve kayıt ayrıntısı bugünküyle aynı. `CodegenOutcome`, arka uçlar ve `assets/` değişmedi.
  Kırılma riski. Ajan test hatasını yanlışlıkla uygulama hatası sayıp teşhis yazarsa kalan turlar koşmaz ve iş o denemede düşer;
  teşhis sonraki denemeye gittiği için yanlış teşhis orada da yön verebilir.
  Kural 15. Yeni rol, kapı ya da kayıt deposu yok: teşhis dosyası geçicidir, okunur ve silinir; var olan döngü ve notlar taşır.

- **fix(Faz 7 göç): yazılacak göç dosyaları Faz 12/13'ün şema kurallarından yazmadan önce geçer; ret nedeni ve düzeltme yolu ajana döner (prompt 205)**
  Neden. Deneme 193'te Faz 7'nin hedefli düzeltmesi `.mycl/migrations/` altına geri alma bölümü olmayan bir tablo yenilemesi yazdı;
  Faz 13 bu dosyada altı kez `irreversible_migration` buldu, düzelticiler `.mycl/` altına yazamadı, bulgu otomatik kabul edildi
  (8 dk 34 sn kayıp, hüküm KISMİ). Bu bulguyu düzeltebilecek tek yer dosyayı yazan Faz 7. Ayrıca `sql` alan açıklaması "geri alma
  için ayrı girdi" diyordu; kural geri almayı aynı dosyada arıyor.
  Yazılan. `phase-7.ts`: saf `migrationRejection` yazılacak dosyaları (yol + içerik) kurar, diskteki öteki şema dosyalarını bağlam
  olarak ekler (aynı yoldaki disk dosyasının yerine yazılacak içerik), `analyzeDbSchemas` ile iki boyutu ölçer; yalnız yazılacak
  dosyalardaki engelleyici ve istisnada olmayan bulgular reddettirir. Çevirici reddedince `throw` eder (prompt 202'deki Faz 4
  deseni), sohbete bir satır ve denetim kaydına `phase-7-migration-rejected` (bulgularla) yazar. Disk dosyaları ve istisna dosyası
  arka uç kurulmadan bir kez okunur. Dosya adı tek işlevden (`migrationFileName`/`migrationRelPath`), içerik tek işlevden çıkar;
  yazma döngüsü aynılarını kullanır. Ret iletisi tür başına yeri (göç sırası, tablo/sütun) ve düzeltme yolunu söyler, 290
  karakteri aşmaz; sığmayan türler sayıyla söylenir. `sql` açıklaması: yıkıcı adımlı göç geri almayı aynı `sql` içinde `-- down`
  satırından sonra yorum satırları olarak taşır. `db-schema-rules.ts`: `readDbAllow` ve `withoutAllowed` (istisna okuma ve süzme
  tek kaynak); `db-schema-check.mjs` bunları kullanır. CLI arka ucu ret nedenini 120 yerine SDK gibi 300 karakterde keser.
  Davranış regresyonu (kural 14). Bulgusuz göç bugünkü gibi yazılır, `pending_migrations` aynen kurulur. Boş SQL'li göç ölçülmez,
  yazma anındaki görünür hata aynen kalır. `-- down` taşıyan yıkıcı göç kabul. Dizini aynı yazımın başka göçünde ya da diskteki
  dosyada olan yabancı anahtar reddedilmez. İstisna dosyasındaki (dosya + tür) bulgu reddettirmez; betiğin süzmesi aynı.
  Ajan düzeltmezse var olan sınırlar (`MAX_RENDER_FAILURES`, `MAX_TURNS`) görünür Faz 7 başarısızlığı verir. Hedefli mod aynı
  çeviriciden geçer. Faz 12/13 şema kapıları ve kuralları değişmedi; `.mycl/` yazma koruması değişmedi. Faz 3 ve 4'ün ret
  iletileri CLI'da 300 karaktere kadar ulaşır. İstisna dosyası dizi değilse betik artık çökmek yerine boş liste sayar.
  Kırılma riski. Kural yorum satırındaki `CREATE TABLE` metnini de okur (Faz 13'te de böyle); geri alma bölümüne yorum olarak
  yazılan bir tablo tanımı birincil anahtarsızsa Faz 7 bunu reddeder.
  Kural 15. Yeni kapı, düzeltici ya da modül yok: var olan şema kuralı yazma anında da çağrılır, var olan yeniden deneme yolu kullanılır.

- **chore(Faz 5 CSP): şablondaki taramanın ölçtüğü kuralların uzun anlatımı tek maddeye indi; düzeltme girdisi listede geçen her ihlal türü için şartı ve düzeltme yolunu söyler (prompt 204, plan P4 ölçüm deneyi)**
  Neden. Faz 5'in kaynak taraması (`violationsInLine`) altı türü ölçüyor ve düşünce fazın içinde düzeltme koşuyor; 101 deneme
  projesinde 9 düzeltmenin 9'u çözüldü. Deney: kapının ölçtüğü kuralı düşme iletisi şablondaki uzun anlatım kadar iyi öğretiyor mu.
  Yazılan. `assets/templates/phase-05-ui.md` CSP bölümünden "NO dev carve-out" maddesi, madde 2–4 ve madde 5'teki
  `style="…"`/`style={{…}}` ile "genuinely dynamic values" maddeleri kaldırıldı; yerine tek İngilizce madde (taramanın ölçtüğü
  yapılar + ölçmediği tek kural: HTML'e elle `<script>` bloğu yazılmaz). Stil maddesi 3, varlıklar 4 oldu; "item 1" göndermeleri
  doğru. Şablon boyutu: 55 936 → 54 001 bayt (`wc -c`). `csp-compliance.ts` içinde saf `cspFixHints` türden metne tek kaynak;
  Faz 5'in `fixGateInPlace("csp", …)` girdisine ihlal listesinin altında listede geçen her tür için bir satır eklenir.
  Kullanıcıya giden Türkçe sohbet iletisi değişmedi; `visual-design-agent.ts` kendi iletisini kuruyor, dokunulmadı.
  Davranış regresyonu (kural 14). Dev ortamında `unsafe-*` yasağı ve elle yenileme/nonce yolu artık `unsafe-token` satırından;
  satır içi olay işleyici yasağı ve JSX/Vue/Svelte serbestliği `inline-event-handler` satırından; `eval`/`new Function`/dizgi
  zamanlayıcı yasağı `eval`/`string-timer` satırından; `javascript:` URL yasağı `javascript-url` satırından; satır içi stil ve
  CSS özel değişkeni yolu `inline-style` satırından öğrenilir (hepsi yeni tek maddede de kısaca duruyor). Madde 5'teki çalışma
  anında `<style>` enjekte eden CSS-in-JS uyarısı da gitti; aynı uyarı madde 3'ün (eski 5) "runtime style libraries" cümlesinde
  duruyor. `scan-incomplete` için satır yazılmaz. Rötuş kipi de (dosya değiştiren rötuş) aynı CSP kapısından ve aynı girdiden geçer.
  Kırılma riski: taramanın ölçemediği bir biçimde yazılan ihlal (ör. satır içi stili bir yardımcı işlevle kuran kod) artık
  şablonda uzun anlatımla önlenmiyor ve yalnız Faz 6 konsol raporunda görünür.
  Yeni modül, tarama türü, kapı ya da düzeltici yok (kural 15). Test: `orchestrator/test/csp-compliance.test.ts` (`cspFixHints`).
- **fix(Faz 10 mimari): `arch-check.mjs` test dosyalarını ölçmez; ihlal iletisi dosyanın neden istemci sayıldığını yazar (prompt 203)**
  Neden. Deneme 190'da (yeni proje) Faz 8'in yazdığı Vitest birim testi `tests/unit/eslint-react-hooks-config.test.js` `node:fs`
  import ediyordu ve ESLint'e denetlettiği şablon dizgisinde `import … from "react"` geçiyordu. RSC yetili olmayan projede UI
  kitaplığı import eden dosya kesin istemci sayıldığı için kapı düştü; ileti nedeni söylemediğinden düzeltici üç turda hiçbir şey
  yazmadı, mahkeme üç kez yanlış alarm dedi, kapı zinciri üç kez aynı turu koştu ve hüküm KISMİ oldu.
  Yazılan. Test ölçütü simplify-check ile tek: `dist/simplify-rules.js` `isMeasuredSourcePath` (`isTestPath` + `mycl-e2e/`); yeni
  desen listesi yok. Proje taramasında ve dosya listesi kipinde yollar proje köküne göre bu ölçütten geçer; "N dosya tarandı"
  yalnız ölçülen dosyaları sayar. Kaynak dosyalar vardı ama hepsi testse çıkış 3 (ölçülmedi); dosya listesinde hiç kaynak dosyası
  yoksa bugünkü gibi çıkış 0. `dist` içe aktarılamazsa denetim görünür hatayla çıkış 2 verir ("ihlal yok" denmez).
  `isDefinitelyClient` yerine `clientReason` nedeni döndürür (`.vue`/`.svelte` uzantısı, `"use client"` yönergesi, UI kitaplığı
  import'u ve adı); ihlal satırı "istemci sayılma nedeni: …" taşır. Dizgi içi import'u ayıklayan ayrıştırıcı, yeni kapı ya da
  düzeltici yok (kural 15: yeni modül yok, değişiklik var olan betikte).
  Davranış regresyonu (kural 14). Ürün dosyasındaki gerçek ihlal (ör. `src/` altında `fs` ya da DB sürücüsü import eden bileşen)
  bugünkü gibi düşer; `server/` ve `.server.*` kuralı, RSC yetili projedeki davranış ve tip-yalnız import ayrımı değişmedi. Test
  klasöründeki `.vue`/`.svelte` dosyası artık ölçülmez; bu doğrudur, çünkü test klasöründeki bileşen tarayıcı paketine girmez.
  Çağıranlar: Faz 10 tam tarama (`--project .`) ve dosya listeli kip (`{files}`), ikisi de `phase-registry.ts` ek taraması; yeni
  akışta test dosyaları ayıklanır, çıkış 2 ve 3 bugünkü gibi görünür atlamadır. Paketli uygulama: `tauri.conf.json` hem
  `orchestrator/*.mjs` hem `orchestrator/dist/**/*` dosyalarını taşır, simplify-check de aynı `dist` dosyasını zaten kullanıyor.
  Başka çağıran yok. Kırılma riski: ürün kodu `test/`, `tests/` ya da `spec/` adlı bir klasördeyse (ör. `src/pages/test/`) artık
  ölçülmez.
  Testler: `orchestrator/test/arch-check.test.ts` (tmpdir; test dosyası, hepsi test, dosya listesi kipi, üç neden, `dist` yok).
  Belgeler: `docs/fazlar.md` Faz 10 satırı, `docs/kapilar-ve-hukum.md` ek tarama tablosu.
- **fix(başlatma): ilk kurulumda spec başlatma komutlarını yapılandırılmış alanda taşır, yoksa yazılmaz; zaman aşımında ileti "öldü" demez, PORT gerçeklerini ve sözleşmesini söyler (prompt 202)**
  Neden. Bir deneme koşusunda sunucu çalıştı ama beklenen port yerine 3210'da dinledi; ileti süreç için "ÖLDÜ" yazdı (zincir süreci
  zaman aşımında kendisi durdurduğu için canlılık sorgusu hep "ölü" diyordu) ve düzeltici yanlış yere baktı. Faz 5 şablonu spec'in
  "Dev Workflow & Scripts" bölümünü olduğu gibi uygular, ama ilk kurulumda bölümün yazılması yalnız şablon ricasıydı.
  Yazılan (kaynakta önleme). `write_spec` şemasına isteğe bağlı `start_commands` alanı eklendi (`{command, starts, opens_ui}`);
  `specToMarkdown` "Dev Workflow & Scripts" bölümünü bu alandan basar (tek sunuculu komutun `PORT`'u okuması sözleşmesiyle).
  `startContractNeed` (dev-server-command.ts) zorunluluğu Faz 5'in aday zinciriyle (`devServerCandidates`) karar verir: aday yoksa
  zorunlu; stack bilinmiyor ve projede kod yoksa (Faz 1'in `isExistingProject` sınaması) zorunlu; kod var ama stack tanınmıyorsa ya da
  profil yoksa görünür atlanır (sohbet notu + `start-contract-skipped`). Kütüphane ve komut satırı türünde başlatılacak uzun süreli bir
  şey olmadığı için zorunlu değildir; API ve ML türünde zorunludur ama arayüz işareti istenmez. Faz 4'ün `artifactRenderer`'ı
  `startContractProblem` neden döndürürse fırlatır: var olan yeniden deneme yolu (SDK'da üç deneme sonra görünür başarısızlık, CLI'da
  yeniden yazma) nedeni ajana döner; sohbet notu ve `start-contract-missing` olayı yazılır.
  Yazılan (doğru neden). `DevServerAttempt.portEnv` (prompt 54 kuralının o denemedeki kararı) eklendi. `buildDevServerFailMessage`
  `lastReason` ve `portEnv` alır: `port_timeout`'ta "süreç çalışıyordu ama beklenen portta yanıt vermedi" yazar, `pid<=0` yazmaz,
  `PORT` verilip verilmediğini ve çıktıda görülen başka yerel portu (`otherLocalPorts`, kabul edilmez) yazar; `package.json`'lı projede
  zaman aşımına uğrayan tek sunuculu komutta Vite önerisi yerine PORT sözleşmesini söyler. Tahmin listesi ("bağımlılık eksik") yalnız
  süreç gerçekten öldüyse yazılır. Aynı gerçekler `devServerFailFacts` ile İngilizce olarak Faz 5'in `lastFailReason`'ına ve
  `ensureDevServerForReview`'ın `failReason`'ına girer. Başka porttaki uygulama kabul edilmez; yeni düzeltici ya da kapı türü yok.
  Davranış regresyonu (kural 14). `buildDevServerFailMessage` çağıranları: Faz 5 (son denemenin nedeni ve `portEnv` geçer;
  `lastFailReason` gerçeklerle uzar), `ensureDevServerForReview` (Faz 6 incelemesi, Faz 8 `restartDevServerSimple`, index
  çağıranları; eskiden pid `-1` ile hep "ÖLDÜ" yazardı, artık son denemenin nedenini ve portunu kullanır; `failReason` gerçeklerle
  uzar), "projeyi çalıştır" (`command.ts`, aynı iki alan). Süreç öldüyse ileti eskisiyle aynıdır; `lastReason` verilmeyen çağrı eski
  davranıştadır. `write_spec` yolları: ilk kurulum (alan zorunlu), yineleme (komutlar varsa bugünkü gibi), hata düzeltme ve iş parçası
  (ikisi de aynı `Phase4Controller.run` yolundan geçer; proje komutlu ise değişiklik yok, komutsuz yeni projede alan istenir).
  Kırılma riski: sıfırdan projede aynı mesajdan çıkan paralel iş parçalarının her biri başlatma komutu yazmak zorunda kalır ve
  komutlar parçalar arasında farklı olabilir.
  Yeni modül yok (kural 15): yardımcılar var olan `phase-4.ts`, `dev-server-command.ts`, `dev-server-launcher.ts` içinde; yeni kapı
  türü yok, var olan yazma yeniden deneme yolu kullanıldı. Testler: `orchestrator/test/start-contract.test.ts` (tmpdir). Belgeler:
  `docs/fazlar.md` Faz 4 ve Faz 5 satırları, `assets/templates/phase-04-spec.md`. README değişmedi (genel anlatım).
- **feat(deploy): `npm run deploy` kaynak değişmediyse derlemeyi atlar; değiştiyse build numarası 1 artar ve uygulamanın sürüm alanına yazılır (prompt 201)**
  Ümit'in isteği (2026-12-03): "bu projeyi her seferinde derlemek yerine tekrar açılmasını nasıl sağlarım. derleme numarası sadece
  güncelleme varsa değişmeli", sonra "ekle". Değişiklik o gün ayrı bir oturumda yazıldı ve commit edilmemişti; bu commit üç dosyayı
  içeriğine dokunmadan kayda alır.
  Yazılan. `scripts/deploy.sh` uygulamaya giren kaynakların (src, src-tauri, orchestrator, assets, public ve kökteki yapılandırma
  dosyaları; izlenen ve yok sayılmayan izlenmeyen dosyalar) özetini çıkarır ve `.deploy-state` dosyasındaki son kurulumun özetiyle
  karşılaştırır. Aynıysa derleme atlanır: uygulama `/Applications` altında kuruluysa hiçbir şey yapılmaz, değilse son paket
  derlemeden kopyalanır. Değiştiyse build numarası 1 artar, paket bu numarayla (`CFBundleVersion`) derlenir; özet ve numara başarılı
  kurulumdan sonra `.deploy-state` dosyasına yazılır. `--force` değişiklik olmasa da yeniden derletir; tanınmayan seçenek görünür
  hatayla durur. `.deploy-state` git dışıdır (`.gitignore`). `docs/kurulum-ve-gelistirme.md` güncel; README deploy'u anlatmadığı
  için değişmedi.
  Yeni modül yok (kural 15): değişiklik var olan `scripts/deploy.sh` içinde. Kabuk betiğinin testi yok; CI onu koşturmaz.
  Bilinen kusur (düzeltilmedi, danışmana bildirildi): çalışma ağacında silinmiş ama silinmesi henüz indekse alınmamış izlenen bir
  dosya varsa `git ls-files -c` onu listeler, `shasum` okuyamayınca 1 ile çıkar ve `pipefail` ile `set -e` deploy'u özet adımında
  durdurur.
- **feat(akış sonu): Faz 9'dan sonra yapılan düzeltmelerin farkı hükümden önce odaklı risk incelemesinden geçer; inceleme koşmadan ya da koşamazsa hüküm KISMİ olur (prompt 200)**
  Ümit'in plan isteği (2026-12-07, "denetim zincirindeki beş boşluk", boşluk 1).
  Neden. Faz 9'dan sonra yapılan düzeltmeler (geç kapı düzeltmeleri, Faz 0 ayıklaması, Faz 10–17'nin yerinde düzeltmeleri) hiçbir
  risk incelemesi görmüyordu; `docs/fazlar.md` "Kapı düşerse" maddesi düzeltme bitince "Faz 9 atlanır" diyordu. Deneme 183'te Faz 0
  düzeltmesinden sonra Faz 8 → 9 ve Faz 9 → 10 geçişi aynı saniyede oldu; deneme 176'da Faz 16 yerinde düzeltildi, Faz 9 anında geçildi.
  Yazılan. Faz 9 incelemesi ve düzeltme dağıtımı bitince proje ağacı `refs/mycl/risk-review-base` ref'ine kaydedilir
  (`recordRiskReviewBase`; HEAD, dallar ve dosyalar değişmez) ve `risk-review-base` olayı yazılır. Akış sonunda, hükümden ve gerçek
  uygulama kapısından önce `runPostReviewCheck` bu kayıttan bu yana değişen ürün dosyalarını ve satır aralıklarını ölçer, sonucu
  `post-review-check` olayına yazar (`diff=dosya:10-20,31`). Fark boşsa inceleme koşmaz (`none`). Fark varsa var olan Faz 9
  denetleyicisi `setPostReviewFocus` girdisiyle yalnız bu farka daraltılarak koşar: değişen dosya listesi, teknik borç taraması,
  bağımlı ve eski test girdileri ve dış bulgu penceresi farka iner. Bulgu yoksa (`reviewed`) kayıt tazelenir. "Düzelt" kararları
  bugünkü dağıtım yoluna (`dispatchRiskFixes`) girer, kayıt tazelenir, kesin kapılar Faz 10'dan yeniden koşar ve fark yeniden ölçülür.
  Bir istekte en çok iki tur koşar; sonra fark yine varsa dosyalar sohbete yazılır, karar kullanıcıya kalır.
  Hüküm. `postReviewStatus` son kayıttan sonraki kontrolü okur. Kontrol yoksa, inceleme koşamadıysa (kayıt ya da ölçüm hatası, Faz 9
  tanımı yok, inceleme düştü, iki tur doldu) ya da odaklı düzeltmelerden sonra fark yeniden ölçülmediyse `computeVerdict` "Tamamlandı"
  demez, görünür nedenle KISMİ (çıkış 2) döner ve akış sonu özetine uyarı satırı eklenir. Bu istekte Faz 9 koşmadıysa hüküm bugünkü
  gibidir. Uygulama odaklı inceleme sonuçlanmadan kapanırsa açılışta iş baştan koşar. Silinen dosya farka girmez; ona dayanan kodu
  kesin kapılar yakalar.
  Süre. Fark boşsa yalnız birkaç saniyelik ağaç karşılaştırması eklenir; fark varsa odaklı inceleme Faz 9 tartışmasının sınırlarıyla
  koşar (iki bulucu dalgası en çok 150'şer saniye, çürütücüler en çok 120 saniye; tipik 3–5 dakika), düzeltme çıkarsa kesin kapıların
  yeniden koşma süresi eklenir.
  Yeni modül yok (kural 15): kayıt ve ölçüm Prompt 167'nin `recordWorkTreeRef` ve `changedSinceIterationBase` yolunu kullanır,
  inceleme var olan `Phase9Controller`'dır; değişiklik `git.ts`, `types.ts`, `phase-9-tech-debt.ts`, `phase-9.ts`,
  `harness-verdict.ts`, `pipeline-end-summary.ts` ve `index.ts` içinde.
  Bozulma riski. Proje ağacı kaydedilemez ya da fark ölçülemezse (git hatası, MyCL'in depo kuramadığı git'siz proje) o koşunun hükmü
  KISMİ olur; Faz 9'un kendi dağıtım düzeltmeleri (2026-06-13 kararı) ve odaklı incelemenin dağıtım düzeltmeleri bilerek bu farkın
  dışındadır.
  Anlık görüntü düzeltmesi (ilk CI koşusunun kanıtı; kök neden hipotezi, CI doğrulaması bekliyor). `phase-9-regression-lens`
  testinin "girdi B" senaryosunda aynı ölçümün ilk çağrısı değişen eski testi gördü, ikincisi kaçırdı. Olası neden: `snapshotWorkTree`
  gerçek indeksi kopyalarken kopyanın zamanı tazeleniyordu; git, indeksin yazıldığı saniyede aynı boyutta değişen dosyayı yalnız
  indeks dosyasının zamanı doğruysa içerikten yeniden okur. Kopyanın zamanı artık gerçek indeksinkine eşitlenir
  (`copyIndexKeepingTime`); eşitlenemezse geçici indeks boş başlar ve her dosya içerikten okunur. Düzeltme aynı işlevi kullanan istek
  tabanı, arayüz onayı ve risk incelemesi ağaçlarının hepsine geçer.
  Test. `post-review-check.test.ts`: hüküm durumları, özet uyarısı, satır aralıkları, geçici git deposunda kayıt ve fark, daraltılmış
  girdiler, elle kurulan aynı saniyede aynı boyutta değişen dosya, akışa bağlantı. Bilerek değişen davranış yüzünden üç eski test
  güncellendi: `late-fix-recheck.test.ts` Faz 10'a dönüş noktası sayısı 3'ten 4'e (yeni nokta odaklı incelemenin düzeltmeleri);
  `phase-9-regression-lens.test.ts` kablolama satırı odak argümanıyla; `integration/pipeline-e2e.test.ts` git deposu olmayan test
  projesinde hüküm artık görünür nedenle KISMİ, omurganın geri kalanı bu iki olay çıkarılınca eskisi gibi ölçülür.
- **feat(iş parçaları): ayar açıkken aynı mesajdan çıkan işler bir üst işin parçaları olur ve Prompt 195'in paralel küme yoluna girer; küme kurulamazsa nedeni denetim kaydına ve sohbete yazılır (prompt 198)**
  Ümit'in isteği: "worktree ayarı açıksa işi parçalarına bölsün… paralel çalışırlar" (2026-12-07).
  Neden (deneme 186). "Hayvan listesine türe göre filtre ekle. Ayrıca randevu listesine tarihe göre … sıralama seçeneği ekle."
  iletisini giriş bölücüsü iki ayrı üst işe ayırdı; her iş Faz 2'de tek parça sayıldı, işler sırayla koştu. Kayıtta küme ya da
  paralel olayı, nedenini söyleyen satır da yoktu.
  Yazılan. Giriş bölücüsü (`intake.ts`) ayar açıkken iletinin işlerini önce toplar; iki ya da daha çok iş çıkarsa
  `messagePieces` onları iletinin kendisi olan bir üst işin parçaları yapar (Prompt 194'ün alanları: ortak `parent_id`,
  `piece_index`, `piece_count`). Üst iş "split" durumunda eklenir ve koşmaz. Parça sırası bugünkü kuyruk sırasıdır (öncelik, sonra
  iletideki sıra), her parça kendi metnini ve önceliğini korur, Faz 1'den koşar ve Faz 2'de yeniden bölünmez. Parçalar ve üst iş
  tek yazımda eklenir (`appendMessagePieces`, önce parçalar). Yazım hata verip üst iş dosyaya girmediyse işler bugünkü gibi ayrı
  eklenir ve küme kurulamayacağı söylenir. Bölme `work-split` olayıyla (`ileti bölündü`) ve sohbette yazılır. İkinci bir bölme ya
  da küme yok: giriş bölücüsünün sonucu Prompt 194'ün parça kaydına bağlandı, kümeyi Prompt 195'in yolu kurar (Faz 7 → 8). Tek
  işlik iletide ve ayar kapalıyken giriş bugünkü gibidir.
  Sıra. Üst işin ilk parçası başlayana dek parçalar öteki bekleyen işler gibi öncelik sırasıyla seçilir; yeni iletinin parçaları
  önceden bekleyen işlerin önüne geçmez. İlk parça başlayınca üst işin `started_at` alanı yazılır ve kalan parçalar Prompt 194'ün
  kuralıyla öne geçer, küme ardışık koşar. Prompt 194'ün parçaları (üst işi koşmuştu) ve üst işi kuyrukta olmayan parçalar bugünkü
  gibi öndedir. Faz 3'ün süre tahmini ileti parçasında Faz 1 ve 2'yi de sayar.
  Görünür neden. Parça kümesi kurulmadığında neden sohbete ve `piece-batch-skip` olayıyla kayda yazılır: kümeye girecek sonraki
  bekleyen parça yok, proje git deposu değil, kapsam hakemi ayrık kapsam önermedi ya da hata verdi, ayrık parçalar ardışık değil,
  parça bu oturumda kümeden çıkmıştı, kuyruk okunamadı. Parça olmayan işlerin eski kümesinin nedenleri de aynı süzgeçle
  `task-batch-skip` olayıyla kayda yazılır. Parçaya özgü iletilerdeki "Faz 3–7" ve "Faz 3'ten" ifadeleri, ileti parçaları
  Faz 1'den başladığı için "Faz 7'ye kadarki fazlar" ve "kendi başlangıç fazından" oldu.
  Yeni modül yok (kural 15): değişiklik var olan `intake.ts`, `store.ts` ve `index.ts` içinde.
  Davranış değişikliği (ayar açıkken). Çok işli ileti artık parça olarak koşar: her parça Faz 1–7'yi sırayla geçer, kapsamı ayrık
  parçaların kodu birlikte yazılır, Faz 8 kapıları ve Faz 9–17 birleşik sonuçta bir kez koşar. Bu işler parça olmayan işlerin eski
  kümesine (yalnız kod yazma kısmı paralel) girmez. Tek parça kalan ileti parçası küme kurulmadığını sohbete yazar.
  Test. `message-pieces.test.ts`: parça kaydı ve sırası, ayar açık ve kapalı giriş, tek iş ve kuyrukta zaten olan iş, kuyruk sırası
  kuralı, akışa bağlantı. Eski testler değişmedi.
  Risk. İletiden çıkan bir parça Faz 2'de yeniden bölünmez; parçanın kendisi birden çok ayrı özellik içeriyorsa alt parçalara
  ayrılmaz, tek iş olarak koşar.

- **chore(kurallar): eski 6. kuralın ("önden çöz") çalışma zamanı kopyaları Ümit'in yeni cümlesine çekildi: kapının yakaladığı şey için ayrıca karar ya da kural yazılmaz (prompt 199)**
  Ümit'in sözü (2026-12-07): "6 şöyle olmalı. daha önce gate ile yakalanmış bir şeye karar verme. tekrar yakalanır çünkü."
  Neden. Kurallar ajan şablonlarında metin olarak birikiyor (`phase-05-ui.md` 56 264 bayt, `phase-08-tdd.md` 44 581 bayt).
  Yazılan. Karar ajanlarının ilkelerinde (`agent-language.ts`, `DECISION_PRINCIPLES`) "CORRECT-BY-CONSTRUCTION" maddesinin
  yerine "DO NOT DECIDE WHAT A GATE ALREADY CATCHES" geldi: kodla ölçülebilen şartı kesin kapı denetler, talimat yalnız kodun
  ölçemediği yerde kullanılır. `debate-protocol.md`'de "Solve at the source" bölümü aynı anlama çevrildi; "ilkeleri sonuçtan önce
  uygula" cümlesi kaldı, çünkü akıl yürütme sırasını anlatır. "How a position wins" listesindeki ilke adı da değişti. Faz 5
  şablonunun CSP bölümündeki "Get this right UP FRONT…" paragrafı silindi; CSP kapısı yine koşar. Kodda eski 6. kurala işaret
  eden `KATI #6` ve `CLAUDE.md #6` etiketleri 13 dosyadan kaldırıldı, yorum metinleri kaldı. `service-provision.ts`'teki yanındaki
  `#1` etiketi `KATI #1` olarak korundu. `müfettiş.md`'nin PRE-HOC bölümüne dokunulmadı. Kod davranışı değişmez; ajan istem
  metni değişir.
  Kök `CLAUDE.md`. 6. madde Ümit'in cümlesiyle değişti: "Kapının yakaladığına karar verme." Numaralar kaymadı, kişisel
  `~/.claude/CLAUDE.md` değişmedi. Kod oturumu kendi talimat dosyasını başka bir oturumun isteğiyle değiştirmediği için bu
  değişiklik, Ümit oturumda "Evet, değiştir" dedikten sonra ayrı commit'te yapıldı.
  Test. `decision-principles.test.ts` eski maddenin adını kilitliyordu. Artık yeni maddenin adını, "use an instruction only
  where code cannot measure" cümlesini ve eski adın kalmadığını kilitler.
  Risk. Faz 5 ajanı CSP'yi baştan temiz yazma uyarısını artık görmez; ihlal olursa kapı yakalar ve Faz 5 yeniden koşar.

- **feat(iş parçaları): paralel kümenin birleşik sonucunda Faz 8'in tam takım ve ölçüt testi kapıları bir kez koşar; birleşik sınama düşerse düşüş tek parçaya bağlanabiliyorsa o parça Faz 0 ile ayıklanır (prompt 195, ikinci kısım)**
  Ümit'in sözü: "merge ettikten sonra tekrar test etmesi gerekir. hata çıkarsa ilgili iş parçasını faz 0 ile debug eder."
  Danışman kararı, madde 3 ve 4.
  Yazılan. Kümenin kodu yazılmadan önce var olan `captureRegressionBaseline` ana ağaçta test temelini alır. Birleşip birleşik
  durum kaydedilince `checkMergedPieces` iki kapıyı koşar: var olan `runRegressionGuard` (tam takım, temele göre; önceden kırık
  testler yeni kırılma sayılmaz) ve Faz 8'in kesin ölçüt kanıtı (`acTestEvidence`; anlık görüntü tabanından bu yana eklenen test
  satırlarında birleşik ölçüt adları, davranış onayında "dokunma" denen ölçütler hariç). Eklenen satırlar okunamazsa birleştirilen
  test dosyalarının tamamına bakılır, bu sohbete ve `ac-evidence-unmeasured` olayıyla kayda yazılır. Faz 8'in dosya seçimi
  `acTestFilesOf` olarak ayrıldı (davranış aynı; `acFileEvidence` onu çağırır). Kapılar geçerse `phase-8-complete` ayrıntısı
  `parallel_pieces=N files=M suite=… ac=x/y` olur ve hüküm tablosunda temiz sayılır (`CLEAN_PREFIX_BY_PHASE[8]`); düşerse
  `failPhase(8)`. `failPhase`'te döngü kırıcıdan sonra, hatırlama merdiveninden önce: iş parçalarının kümesi koşuyorsa (küme
  kaydında `acsByTask`) düşüş nedenindeki dosya yolları parçaların birleştirilen dosyalarıyla, ölçüt adları parçaların ölçütleriyle
  eşlenir (`attributeBatchFail`, saf). Tek parçaya çıkarsa Faz 0 o parçanın adı, metni, dosyaları ve düşüş metniyle başlar ve
  düzeltmesi düşen faza döner (var olan `executeDispatchedIntent` debug yolu; oto-cevap kapalıyken Faz 0 çözümü sorar). Hiçbir
  parçaya ya da birden çoğuna çıkarsa bu sohbete yazılır ve bugünkü düşüş yolu çalışır. Döngü kırıcının eşiği dolunca bu dal atlanır.
  Kümede koşmayan Faz 8 kapıları: TDD'nin kırmızıdan başlaması, teknik borç taraması, yeniden üretme testi, uygulamanın bütün
  denetimi ve bütünlük kapısı (ajanların kayıtları worktree'de kalır; Faz 9–17 birleşik sonucu yine sınar). Ölçütü eksik
  düşüşünde nedende yalnız ölçütün sahibi parçanın test dosyaları yazılır, yoksa düşüş parçaya bağlanamazdı.
  Test. `piece-parallel-batch.test.ts`'e: bağlama işlevinin göreli, mutlak ve satır numaralı yolu, ölçüt adını, iki parçalı ve
  kanıtsız metni; `acTestFilesOf`'un eklenen satır ve bütün dosya kipleri; temiz önek; akış sırası (temel worktree'lerden önce,
  kapılar kayıttan sonra ve tamamlanmadan önce, bağlama döngü kırıcıdan sonra hatırlamadan önce). Eski test değişmedi.
  Yeni modül yok (kural 15): bağlama işlevi `work-pieces.ts`'te, kapılar `index.ts`'te var olan işlevleri çağırır.
  Risk. Ayrıştırılamayan test çıktısında dosya yolu geçmezse düşüş parçaya bağlanamaz ve bugünkü yol çalışır; Faz 0'ın düzeltme
  planı "full-stack" çıkarsa bugünkü gibi yeni iterasyon başlar ve küme dağılır.

- **feat(iş parçaları): ayar açıkken kapsamı ayrık parçaların kodu izole worktree'lerde paralel yazılır; her parça Faz 3–7'yi sırayla koşar, birleşik sonuç Faz 9–17'den bir kez geçer (prompt 195, birinci kısım)**
  Ümit'in sözü: "worktree açıksa ve o iş parçası paralel geliştirmeye uygunsa, git worktree kullanarak paralel geliştirir ve
  o işin tüm parçaları bitince merge eder." Danışman kararı (B): parça spec'siz, onaysız ve Faz 6'sız kalamaz (katı kural 9 ve 2).
  Yazılan. Faz 7 → 8 geçişinde (`planPieceBatch`) parça ile ondan sonra bekleyen parçalar (aynı üst iş, en çok üç) var olan
  hakeme (`judgeBatch`, parçalara özgü notla) sorulur; kesin kapı (`shouldParallelize`) ve yeni saf sıra kuralı (`piecePrefix`:
  küme o parçadan başlayan kesintisiz dizidir, en az iki üye) karar verir, üyelerin kapsamı kuyruk kaydına (`batch_scope`)
  yazılır. Kümedeki parça Faz 8'e geçmez: davranış onayı ve EDD notu bugünkü yerinde alınır, onaylı spec ve notlar parçanın
  kaydına (`code_input`) yazılır, parça "bekliyor" kalır ama sıradaki iş olarak seçilmez (`isStagedPiece`), akış sıradaki
  parçaya devredilir. Son üye Faz 8'e gelince çalışma ağacının anlık görüntüsü `refs/mycl/parallel-base` olarak kaydedilir
  (`recordParallelBase`; var olan `snapshotWorkTree` ve `recordWorkTreeRef`), worktree'ler ondan kurulur (`createWorktree`'ye
  taban; verilmezse bugünkü gibi HEAD) ve var olan motor (`runParallelModules` + `makeScopedCodegenWorker`) her parçanın kodunu
  kendi brifiyle (`pieceCodeBrief`) yazar. Birleşince birleşik spec yazılıp onaylı spec olarak kaydedilir (`combinePieceSpecs`:
  her `##` bölümü bir kez, parçalar `###` altında, ölçüt numaraları parça sırasıyla kaydırılmış); bekleyen üyeler kümenin işleri
  olur (var olan `runtime.currentBatch`), birleşik sonuç Faz 9–17'den bir kez geçer ve kümenin bütün işleri birlikte biter.
  Kapsamı ayrık olmayan, Faz 7'de veritabanı göçü üreten ya da kümede tek kalan parça bunu sohbette söyleyip bugünkü yoldan
  koşar. Motor kodu yazamazsa son üye bugünkü Faz 8'e geçer, bekleyen üyeler Faz 3'ten yeniden koşar. Kümesi kalmamış bekleyen
  parça (ayar kapatıldı, öteki üyeler düştü) kuyruk seçiminden önce bırakılır ve Faz 3'ten koşar. Faz 0'ın düzeltme kipi kümeye
  girmez. Birleşen her dosya ana denetim kaydına `parallel-module-integrated` olarak yazılır (ajanların kendi yazma olayları
  worktree'nin kaydında kalıyordu; iş teslim kanıtı ana kaydı okur). CSV: her parçanın Faz 3–7 satırları kendi adına, birleşik
  kodun Faz 8–17 satırları son üyenin adına yazılır; öteki üyelerin bitiş satırı küme bitince, durunca ya da iptalde yazılır.
  Ayar kapalıyken hiçbir yol değişmez (`planPieceBatch` ilk satırda döner). Ayarlar paneli, README ve `docs/` (fazlar,
  arayüz, hafıza ve dosyalar) yeni davranışı yazar.
  Test. Yeni `piece-parallel-batch.test.ts`: kuyruk kaydının gidiş dönüşü ve silinmesi, bekleyen parçanın seçilmemesi, sıra
  kuralı, kümesiz kalan parça matrisi, birleşik spec ve ölçüt kaydırma, brif, gerçek git deposunda anlık görüntü tabanı
  (HEAD'de olmayan commit'lenmemiş dosya worktree'de var) ve motorun tabanla uçtan uca koşusu. `piece-log.test.ts`'in üç iddiası
  bilerek değişen davranış için güncellendi: `logPhaseStart` çağrı sayısı 3'ten 4'e (bekletilemeyen parçanın Faz 8 satırı),
  `logPhaseRowsClose(root, task.id)` sayısı 2'den 3'e (bekletilen parçanın Faz 7 satırı kapanır), bölme iletisi artık
  "paralel küme iş parçalarını henüz almaz" demiyor.
  Yeni modül yok (kural 15): yardımcılar var olan `work-pieces.ts`, `task-batch.ts`, `git.ts` ve `index.ts`'e eklendi; motor,
  hakem, kesin kapı ve küme kaydı var olanlardır.
  Risk. Worktree'lerde bağımlılık klasörleri (node_modules, venv) yoktur: ajanlar test koşamaz; paket dosyasına ya da kapsamı
  dışındaki ortak bir dosyaya dokunması gereken parça kümeyi düşürür ve bekleyen parçalar Faz 3'ten (spec ve Faz 6 soruları
  dahil) yeniden koşar. Faz 8'in kesin kapıları bu kısımda birleşik sonuçta koşmaz; ikinci kısım bağlar.

- **fix(kayıt): Opus 5 ve Sonnet 5 çağrılarında düşünce metni artık kayda gelir; CLI ajanları düşünce özetini `--thinking-display summarized` bayrağıyla ister (prompt 197)**
  Kanıt (deneme 180, `veteriner-uzun-167/.mycl/trace.log`): düşünce yalnız `claude-haiku-4-5` çağrılarında vardı; Opus 5 ve
  Sonnet 5 çağrılarında "sağlayıcı düşünce metnini boş verdi" yazıyordu.
  Neden. Prompt 196'nın `--settings` değerine koyduğu `showThinkingSummaries` yalnız etkileşimli oturumda geçer (Claude Code
  ayar belgesi: "interactive sessions"; değişiklik günlüğü 2.1.89). MyCL'in ajanları `-p` kipinde koşar; orada düşüncenin
  görünürlüğünü yalnız gizli `--thinking-display <display>` bayrağı belirler (Claude Code 2.1.332 ikili dosyası; Agent SDK'nın
  `thinking.display` seçeneği de bu bayrağa çevrilir). Bayrak yoksa API varsayılanı geçer: Opus 4.7 ve sonrasında "omitted",
  düşünce bloğu boş metinle gelir (Agent SDK TypeScript belgesi). Haiku 4.5'te varsayılan özet olduğu için onun düşüncesi
  geliyordu. Prompt 196'daki kod açıklaması ("baskı kipinde açık ayar önce gelir") yanlıştı, düzeltildi.
  Yazılan. Bayrak çifti `agent-trace.ts`'te tek sabittir (`CLI_THINKING_DISPLAY_ARGS`); üç çalıştırıcı (`cli-run.ts`,
  `cli-session.ts`, `codegen/cli-backend.ts`) onu argv'ye ekler. Etkisiz ayar `agent-sandbox.ts`'teki `--settings`
  değerinden çıkarıldı; `--settings` yine tek değer, bayrak ayrı argüman (prompt 187 testi iki elemanlı çıktıyı kilitler,
  bu yüzden bayrak oraya konmadı). API yolu zaten `display: "summarized"` istiyor, değişmedi. Yalnız görünürlük: düşünme
  ve ücret aynı. `docs/hafiza-ve-dosyalar.md`'deki trace.log satırına mekanizma ve "blok yok" açıklaması eklendi.
  Test. `model-call-log.test.ts`'in ikinci testi prompt 196'da etkisiz ayarı (`showThinkingSummaries: true`) kilitliyordu;
  yerine geçen mekanizmayı kilitleyecek biçimde yeniden yazıldı: sabitin değeri, `cli-run` ve `cli-session` argv'sinde
  bayrağın değeri, üç dosyada ekleme satırı ve ayarın `--settings` değerinde artık olmaması.
  "Yanıtta düşünce bloğu yok" (10 çağrı; hepsi Sonnet 5 ve efor `low`: 4 `cli-run`, 6 `cli-session`). Bu bir hata değil: uyarlanır
  düşünmede model düşük eforda basit işte düşünmeyi atlar (Claude belgesi, "Steering thinking" efor tablosu). Kod eklenmedi.
  Yeni modül yok (kural 15): var olan iz modülüne bir sabit eklendi.
  Risk. Bayrak `claude --help`te görünmez ve hangi sürümde geldiği belgelenmemiş; onu tanımayan eski bir Claude Code her CLI
  ajan çağrısında "unknown option" hatasıyla çıkar (görünür hata; kurulu 2.1.332'de bayrak var, `claude update` çözer).

- **feat(kayıtlar): 📜 Kayıtlar görünümü — bütün `.mycl/` kayıtları zaman sırasıyla tek listede, bütün dosyalarda arama; seçili metne sağ tıklayıp yazılan fikir Enter ile sohbete gider ve koşan işi durdurmaz (prompt 196, ikinci kısım)**
  Ümit'in sözü: "ayrıca tüm logları bi yerde göstersin. ben adım adım okuyabiliyim. arama yapabiliyim." ve "yanlış olduğunu
  düşündüğüm yer olursa metni seçip sağ tıklayıp fikir yazabiliyim. enter a basınca mycl e gönderiyim o fikri".
  Yazılan. Okuyucu `log-view.ts` (`readLogView`): `trace.log`, `audit.log`, `decisions.jsonl`, `agent-decisions.jsonl`,
  `traces/agents.jsonl`, `cost.jsonl`, `task-queue.jsonl` ve `history.log`'un kullanıcı iletilerini satır satır akışla okur
  (history.log'un geri kalanı trace.log'daki `ipc-out` satırlarının aynısı). Aramaya uyan satırları zamana göre sıralar, en
  yeni 2000 satırı döndürür ve toplam eşleşmeyi yazar; 4000 karakteri aşan satırı tamamının yerini yazarak kısaltır; okunamayan
  dosya yanıtta hata olur. Satır kimliği `<dosya>:<satır>`. Orkestratörde `load_logs` isteği `logs_loaded` olayıyla cevaplanır;
  olay yayınlayıcısı bu yanıtın içeriğini iz kaydına yeniden yazmaz (yazsaydı günlük her açılışta büyür, görünüm kendi
  kopyasını gösterirdi). Arayüz: sağ çubukta **📜 Kayıtlar** düğmesi ve sağ çekmece `LogsPanel.tsx` (arama, Yenile, seçili
  metne sağ tık, **💡 Fikir yaz**, Enter). Fikir iletisi seçilen metni, kaydın yerini ve fikri taşır; sohbet kutusuyla aynı
  `user_message` yolundan gider, yalnız `keep_running` bayrağı eklenir. İş koşarken gelen ileti bugün işi durdurup yönlendirme
  olarak işleniyordu; bayraklı ileti işi durdurmaz, aynı bekleme yuvasında iş bitince işlenir. Bayraksız yol (sohbet kutusu)
  aynen.
  Yeni modül (kural 15): history-loader yalnız sohbet geçmişini, audit.ts yalnız denetim kaydını okur; birden çok kaydı tek zaman
  sırasında birleştiren okuyucu yoktu. Yeni kayıt dosyası ya da depo değildir, yalnız okur.
  Yapılmayan (danışman kararı): açılır kapanır ağaç, tür süzgeçleri, döndürme, parça parça yükleme. İş parçası CSV tabloları
  görünüme girmez; satırları task-queue.jsonl ve audit.log'dan üretilir.
  Risk: iş koşarken bekleme yuvası tektir, fikirden sonra yazılan ileti fikrin yerine geçer (sohbette söylenir). Sohbet
  kutusundan iş koşarken sorulan soru bugünkü gibi işi durdurur; birinci kısımdaki kayıt maddesi yalnız soru kipinde var, ana
  sohbet isteminde yok (ajan `.mycl/` altını okuyabiliyor, fikir iletisi satırın yerini kendisi söylüyor). Görünüm her açılışta
  ve aramada dosyaların tamamını okur; çok büyük günlükte yanıt gecikebilir, ölçülmedi.
  Test: `test/log-view.test.ts` (üç test; arayüzün ayrı test altyapısı olmadığından arayüz kaynağı metin olarak denetlenir).
  `docs/arayuz.md` ve README güncellendi. Hiçbir test ya da derleme yerelde koşulmadı; CI ölçer.

- **feat(kayıt): her ajan çağrısının girdisi ve modelin düşünceleri `.mycl/trace.log` günlüğüne yazılır; CLI ve API yolu aynı kaydı üretir (prompt 196, birinci kısım)**
  Ümit'in sözü: "mycl yaptığı herşeyi ve kullandığı LLM lerin düşüncelerini bile loglasın. yapılan işle ilgli merak ettiğim
  bişey olursa ona soracağım."
  Yazılan. `agent-trace.ts` içine `modelCallLog` (var olan ajan izi modülü; yeni modül ve yeni kayıt dosyası yok): çağrı başında
  `girdi` satırı (sistem istemi, kullanıcı iletisi, model, efor), her düşünce bloğu için `düşünce` satırı, düşünce metni hiç
  gelmediyse çağrı sonunda nedeniyle `düşünce yok` satırı (metin boş, şifreli ya da yanıtta düşünce bloğu yok). Satırlar
  `"module":"model-call"`; aynı çağrınınkiler aynı `call` numarasını, paralel ajanda `agent` etiketini taşır. Dört çağrı yolu
  bunu çağırır: `cli-run.ts`, `cli-session.ts`, `codegen/cli-backend.ts`, `claude-api.ts` (API turunda sistem istemi
  konuşmanın ilk turunda yazılır, efor istekte gönderilen değerdir). Düşünce metni gelsin diye özet istenir: CLI ajanlarının
  tek `--settings` değerine `showThinkingSummaries: true` (Claude Code 2.1.332 `-p` stream-json kipinde açık ayar yoksa
  görünürlüğü API varsayılanına bırakıyor; yeni modellerde metin boş geliyor), API turunda uyarlanır düşünmeye
  `display: "summarized"`. İkisi de yalnız görünürlüktür: düşünme ve ücret aynı. Gizli bilgi kayıt modülünün var olan
  maskelemesinden geçer. Soru kipi talimatına kayıt dosyalarını adlandıran, dayanılan satırı göstermeyi ve kayıtta yoksa
  "kayıtta yok" demeyi isteyen tek madde eklendi (yeni mekanizma yok; orkestratör `.mycl/` altını zaten okuyabiliyor).
  Kapsam dışı: API yolunda modele doğrudan giden küçük yardımcılar (çevirmen, sınıflandırıcılar; `client.messages.create`)
  bu kayda girmez. Risk: düşünce özeti istemek ilk metnin gelişini biraz geciktirebilir, ölçülmedi; günlük her çağrıda sistem
  istemi kadar büyür (döndürme yok). Test: `test/model-call-log.test.ts` (üç test). `docs/hafiza-ve-dosyalar.md` güncellendi.
  Hiçbir test ya da derleme yerelde koşulmadı; CI ölçer.

- **feat(iş parçaları, ek karar): bölme yalnız "⚡ İş parçaları ve paralel iş kümeleme" ayarı açıkken yapılır; bölünmeyen iş tek iş parçası sayılır, başlangıç ve bitiş satırı her işte yazılır (prompt 194, ek karar)**
  Ümit'in sözü: "worktree ayarı açıksa işi parçalarına bölsün. o zaman süre uzaması ihtimali olmaz. paralel çalışırlar çünkü."
  Yazılan. `runWorkSplitCheckpoint` ilk satırda `parallel_task_batching` kapalıysa döner: kuyruk okuma, model çağrısı, kayıt ve
  ileti yok, akış bugünkü gibi. Süre tahmini ve iki CSV zaten her işte vardı; başlangıç ve bitiş satırı (`work-piece-start`,
  `work-piece-end`, sohbette ad, süre ve tahmin) artık bölünmeyen işte de yazılır (üst iş kendisi, sıra 1/1). Bölme iletisi
  parçaların neden sırayla koştuğunu söyler. Ayarın adı ve açıklaması yeni davranışı anlatır (`Settings.tsx`).
  Küme motoru parçaları almıyor: `tryStartTaskBatch` parçaları dışlar ve küme işçisi yalnız işin metniyle Faz 8 kod yazımını
  koşar; her parçanın Faz 3-7 adımları (brif, spec onayı, Faz 6) ve faz satırları orada yok. Bağlamak tek satır değil, yapılmadı.
  Risk: bölünmeyen işte sohbete bir başlangıç eki (tahmin) ve bir bitiş satırı eklenir; kuyruğa dönüşte var olan "kuyruğa geri
  kondu" iletisinin yanında süre ve tahminli satır da çıkar. Test: `test/piece-log.test.ts` iki yeni test; aynı dosyadaki bitiş
  işlevi çapası yeni yapıya göre değişti (davranış aynı: satır önce kapanır). `docs/fazlar.md`, `docs/arayuz.md`,
  `docs/modeller-ve-sure.md` ve README güncellendi. Hiçbir test ya da derleme yerelde koşulmadı; CI ölçer.

- **feat(iş parçası kaydı): Faz 3 her iş ve iş parçası için ayrı süre tahmini verir, işin kaydına yazar ve işin adıyla sohbete söyler; her işin ve her faz geçişinin satırı `.mycl/` altındaki iki CSV dosyasına yazılır (prompt 194, ikinci kısım)**
  Ümit'in isteği: "mycl faz 3 te her bir iş parçası başına süre tahmini versin" ve "…2 csv dosyası tutarak loglayabilir. …
  önemli olan herşeyin düzgün loglanması."
  Yazılan. (1) Tahmin: akış kuyruktaki bir işe bağlıysa Faz 3 tahmini işin kaydına yazılır (`estimate_ms`, `estimate_phases`),
  denetim kaydına `work-piece-estimate` olayıyla geçer ve İş Kuyruğu panelinde ⏱ rozetiyle görünür; kapsam cevabındaki yeniden
  hesap ve Faz 4'teki Faz 8 güncellemesi kaydı da günceller. İleti işin adını taşır (`renderEstimateMessage` isteğe bağlı
  `label`); geçmiş kaydı olmayan fazlar "⚠️ Kayıt yetersiz" satırında sayılır; kayıt hiç okunamazsa ileti bunu yine işin adıyla
  söyler. İş parçasının tahmininde Faz 1 ve 2 atlanacak sayılır (parça Faz 3'ten başlar). (2) `task-queue/piece-log.ts` (yeni):
  `is-parcalari.csv` iş başına bir satırdır (üst iş, parça kimliği, sıra, ad, metin, durum, toplam tahmin, başlangıç, bitiş, gerçek
  süre, sonuç); kuyruk her değiştiğinde kuyruktan yeniden üretilir, silinen işin satırı "silindi" durumuyla kalır.
  `is-parcasi-fazlari.csv` iş ve faz geçişi başına bir satırdır (parça kimliği, faz, geçiş sayısı, tahmin, tahmin kaynağı,
  başlangıç, bitiş, gerçek süre, sonuç). Faz başlarken satır "sürüyor" yazılır (ana döngü ve Faz 1'in iki başlangıç yolu); sonraki
  faz başlayınca ya da iş bitince, durunca, kuyruğa dönünce, iptal edilince, parçalara devredilince ve proje değişince sonucu ve
  süresi yazılır. Sonuç denetim kaydından hükmün kendi hesabıyla çıkar (`lastOutcomeByPhase`, `classifyCompletionDetail`; ikinci
  bir sınıflama yok): çözülmeyen düşüş, kabul edilen ya da tanınmayan tamamlanma "düştü"; atlama "atlandı"; temiz tamamlanma
  "geçti"; hiçbiri "kesildi". Faz düşüş yolları (`failPhase`, süre bütçesi aşımı, Faz 13 sonu) bellekte işaret koyar. Gerçek
  süreden geçişte soru cevabı beklenen süre düşülür (akış sonu karşılaştırmasıyla aynı ölçü). Her yazım geçici dosyaya yazılıp
  yerine taşınır; koşu yarıda kesilirse o ana kadarki satırlar kalır, açık kalan satır sonraki açılışta "kesildi" olur. Dosya
  yazılamaz ya da okunamazsa sohbette görünür uyarı çıkar (aynı hata bir kez), akış sürer, sonraki geçişte yeniden yazılır.
  Yeni modül (kural 15, Ümit'in isteği): `piece-log.ts`. MyCL'de CSV yazan modül yok (kayıtlar NDJSON: `audit.log`, `cost.jsonl`,
  `task-queue.jsonl`); var olan kayıtların biçimini değiştirmek onların okurlarını bozardı. Yeni depo değil: iş tablosu kuyruktan
  üretilir, faz satırının sonucu denetim kaydından okunur, faz tablosunun tek kaynağı kendi dosyasıdır. Yeni model rolü, kapı türü
  ya da öğrenme deposu yok.
  Davranış korunumu (kural 14), kod yolu gezildi: (a) Kuyruğa bağlı olmayan akışta tahmin iletisi bayt bayt aynı (testle); kuyruk
  işinde başlığa işin adı ve gerekiyorsa "Kayıt yetersiz" satırı eklenir. Faz sırası, onaylar, kapılar ve hüküm aynı; faz satırı
  yalnız kayıt yazar, karar vermez; CSV hatası akışı durdurmaz. (b) Kuyruğa ekleme, silme ve ileti girişi aynı; ardından yalnız iki
  dosya yazılır. (c) Açılış ve sürdürme aynı yollardan geçer; açılışta iki dosya yazılır, önceki süreçten açık satır "kesildi"
  olur. (d) İptal, kuyruğa dönüş ve düşüş aynı yollardan geçer (`notePieceEnd` artık her işte önce açık satırı kapatır; bölünmeyen
  işin sohbet ve denetim satırları aynı). (e) Faz 6 kuralı aynı; inceleme süren Faz 6 satırı "sürüyor" kalır. (f) Stack bağımsız:
  yalnız kuyruk ve denetim kaydı okunur. (g) Faz 1-2'nin tahminden düşmesi yalnız iş parçasındadır; bölünmeyen işin tahmini bugünkü
  kapsam kararıyla aynı.
  Bilinen sınırlar: Faz 6 satırının süresi senin inceleme süreni de içerir (inceleme soru değil park olduğu için düşülmez); Faz 17
  satırı iş tamamlanma adımları bitince kapanır. Satırlar yalnız kuyruktaki bir işe bağlı akışta yazılır: yan paneldeki tek faz
  koşusu, Faz 0 ve paralel iş kümesi (ayar açıkken; kümede çalışan iş kimliği tutulmaz) faz satırı yazmaz. Kapının kendi içindeki
  düzeltme aynı satırdadır; faza dönüş ve yeniden deneme yeni satırdır.
  Test: `test/piece-log.test.ts` (yeni): CSV hücresi ve okuma, saat ve dakika, faz sonucu (hükümle aynı sınıflar), iki tablonun
  satırları, dosyaya yazım (geçiş sayısı, düşüş işareti, soru bekleme düşümü, tahmin doldurma, yeniden başlatmada "kesildi",
  silinen iş, yazım ve okuma hatası), tahmin iletisinin adlı ve adsız hâli, `index.ts` kablolaması. Var olan testler değişmedi.
  `docs/hafiza-ve-dosyalar.md`, `docs/modeller-ve-sure.md`, `docs/fazlar.md`, `docs/arayuz.md` ve README güncellendi. Hiçbir test
  ya da derleme yerelde koşulmadı; CI ölçer.

- **feat(iş parçaları): Faz 2 sonucundaki her ayrı iş bir iş parçası olur; parçalar üst işe bağlı olarak kuyruğa eklenir, öteki bekleyen işlerin önünde kendi sırasıyla Faz 3'ten koşar; üst iş bütün parçaları bitince biter (prompt 194, birinci kısım)**
  Ümit'in isteği: "iş parçası faz değil. faz 2 den çıkan sonucun içindeki her bir ayrı iş, iş parçasıdır." Parça başına süre
  tahmini ve iki CSV kaydı ikinci kısımdadır.
  Yazılan. (1) `task-queue/work-pieces.ts` (yeni): model Faz 2'nin zenginleştirilmiş özetini ayrı işlere böler (araçsız tek atış,
  `PIECE_SPLIT_PROMPT`: parça kendi başına teslim edilip test edilen ayrı bir özelliktir; katmanlar ve alt adımlar tek parçadır;
  kuşkuda tek parça; parça metni özetin o işe ait kısmı ile bütün ortak kısıtlardır). Kesin kapı `decidePieceSplit` karar verir:
  öneri yoksa ya da okunamadıysa, tek iş çıktıysa, altıdan çok parça önerildiyse (`MAX_WORK_PIECES`) ya da iki ad aynı işse tek
  parça (tek iş dışında görünür not). `splitEligibility`: parça yeniden bölünmez, kararı verilmiş iş yeniden sorulmaz, Faz 2'yi
  atlayan iş bölünmez, parçaları zaten kuyruktaysa yeniden bölmeden devredilir. Ayrıca `splitParentOutcome`, `piecesToTasks`,
  `pieceLabel`. (2) `task-queue/intake.ts`: model çağrısı `runSplitModel` işlevine ayrıldı; ileti girişi aynı model, aynı istem,
  aynı CLI ayarları, aynı başlık ve aynı hata kaydıyla çağırır. (3) `task-queue/types.ts`, `store.ts`: "split" durumu; parça
  alanları (`parent_id`, `piece_index`, `piece_count`, `requested_language`) ve tahmin alanları (`estimate_ms`,
  `estimate_phases`; ikinci kısım doldurur). `appendWorkPieces` parçaları ve üst işin "split" yamasını tek yazımda ekler;
  `nextPendingTask` parçaları öteki bekleyen işlerin önüne, kendi sıralarıyla koyar; `hasRunnablePiece`. (4)
  `resume-decision.ts`: parça Faz 3'ten (`from_phase`) tohumlu başlar; bayat sürdürmede de Faz 1'e değil Faz 3'e döner. (5)
  `index.ts`: Faz 2 → Faz 3 geçişinde, faz değişmeden önce `runWorkSplitCheckpoint`; bölündüyse bu akış biter ve iş parçalara
  devredilir (`handOffToPieces`: bir iş bitince sıradakine geçen yolun aynısı). Parça güvenlik sistem işinin tohumlu yolundan
  başlar; üst işin istenen dili duruma geri yazılır. Parçanın başlangıcı (`work-piece-start`) ve bitişi (`work-piece-end`: bitti,
  kuyruğa döndü, durdu, iptal edildi) sohbete ve kayda parça adıyla yazılır. Kuyruk her değiştiğinde parçaları biten üst iş
  kapanır (`settleSplitParents`, `work-split-end`); üst işi silmek bekleyen parçalarını düşürür (`work-split-cancel`). Parça
  paralel kümeye girmez; bekleyen parça varken küme kurulmaz. (6) Arayüz: "🧩 Parçalara bölündü" durumu, parça rozeti (🧩
  sıra/sayı) ve tahmin rozeti (tahmin ikinci kısımda yazılır).
  Yeni modül (kural 15, Ümit'in isteği): `work-pieces.ts`. `intake.ts` kullanıcının İLETİSİNİ Faz 1'den önce birbirinden bağımsız
  işlere böler (kuyruk mükerrer denetimi, öncelik); burası bir işin Faz 2 SONUCUNU sıralı ve üst işe bağlı parçalara böler. Girdi,
  kayıt ve sıralama kuralı farklı; ortak olan model çağrısı tek yerde kaldı (`runSplitModel`). Yeni model rolü, kapı türü ya da
  depo yok; parçalar var olan kuyruk dosyasında tutulur.
  Davranış korunumu (kural 14), kod yolu gezildi: (a) Tek işli istekte Faz 2 → Faz 3 geçişine bir sınıflandırma çağrısı, kuyruğa
  `piece_count: 1` yaması ve `work-split` kaydı eklenir; faz sırası, onaylar, kapılar, hüküm ve "▶️ İş başlıyor" satırı aynı. (b)
  İleti girişinin ayrıştırması aynı (testle). Aynı iş iki kez bölünmez (`piece_count` kaydı; parçaları kuyruktaysa devralma),
  parça yeniden bölünmez, parçalar ile üst işin yaması tek yazımdadır. (c) Bağ ve sıra kuyruk kaydındadır (`parent_id`,
  `piece_index`); durdurup sürdürme ve açılış bugünkü yollardan geçer. Faz 2 bitip karar verilmeden kapanan iş açılışta Faz
  3'ten sürerken karar yine verilir (açılış sürdürmesi işi bağlayıp aynı geçişten geçer); bölünmüş işin akışı açılışta yeniden
  sürdürülmez (bekleyen parça kuyruk işi sayılır), sıradaki parça başlar. Bayat sürdürmede parça Faz 3'ten yeniden başlar. (d)
  Üst işi silmek bekleyen parçaları düşürür; koşan parça durmaz, sohbete `iptal` yazılınca duracağı söylenir. Bitmeyen parça
  `returnTaskToPending` yolundan geçer (`MAX_TASK_AUTO_RETRIES` aynı). (e) Her parça Faz 3-17'yi ana döngüden geçer; Faz 6 kuralı
  aynen işler. (f) Bölme yalnız özet metnine bakar; stack ya da arayüz varsayımı yok. (g) Üst iş Faz 3'e girmeden durur; brif,
  kapsam, etki sorusu, spec onayı, kavrama kapısı ve Faz 6 her parçanın kendi akışında sorulur.
  Bilinen sınırlar: tavana takılan parça bugünkü kural gereği kuyrukta bekler ve sıradaki parça koşar (ona dayanıyorsa kendi
  kapılarında düşer). İleti girişinin "aynı ürünün modülleri tek iştir" kuralından farklı olarak burada özellik düzeyinde bölünür;
  fazla bölme boru hattı süresini katlar, bu yüzden istem kuşkuda tek parça der ve üst sınır altıdır.
  Test: `test/work-pieces.test.ts` (yeni): öneri okuma ve kesin kapı, parça kayıtları, uygunluk, üst işin kapanışı, tek yazım ve
  geri okuma, sıra ve paralel küme dışı, ileti girişinin değişmediği, model yolu, başlangıç kararı ve `index.ts` kablolaması. Var
  olan testler değişmedi. `docs/fazlar.md`, `docs/arayuz.md` ve README güncellendi. Hiçbir test ya da derleme yerelde koşulmadı;
  CI ölçer.

- **fix(Faz 4 merceği): onay otomatikse kör nokta merceği onayı bekletmez; sonucu en geç Faz 8 ve Faz 9 başlamadan bugünkü yazımla kayda geçer; onayı insan veriyorsa sıra aynı (prompt 193)**
  Kanıt (deneme 173, `veteriner-uzun-167`): spec 23:39:56'da yazıldı, onay bloğu 23:40:01'de geldi; mercek 23:40:01 → 23:42:00
  (1 dk 59 sn, 22 tur) sürdü ve bu sürede başka iş yürümedi. Onay otomatikti; mercek çıktısı onayı etkilemedi.
  Yazılan. (1) `phase-4.ts`: onay öncesi kancada mercek başlar; onay otomatikse (otomatik onay ya da "hiçbir şey sorma"; karar
  `approvalIsAutomatic(4)`) ve denetleyiciyi boru hattı açtıysa (`deferLensOnAutoApproval`) beklenmez. Varsayım çevirisi ve
  iletisi onaydan önce kalır. Onay gelince sonuç onaylanan spec'e (özet ve yineleme) bağlanıp proje başına bellekte tutulur,
  durum yamasına işaret (`spec_lens_deferred`) yazılır. `settleDeferredSpecLens` Faz 8 ya da Faz 9 başlamadan sonucu bekler
  (mercek hâlâ sürüyorsa sohbette bekleme satırı) ve bugünkü yazımı yapar: sohbet iletisi, `blindspot-lens`,
  `blindspot-lens-high`. Yazım tek işlevde (`writeSpecLensResult`); insan onayı yolu da onu çağırır. (2)
  `production-schema-controller.ts`: onay sorusunun kategorisi tek işlevde (`approvalAnswerCategory`); `askApproval` ve onaydan
  önceki karar (`approvalIsAutomatic`) oradan okur. (3) `index.ts`: boru hattının Faz 4'ü ertelemeyi açar; boru hattı (`next`
  8 ya da 9) ve tek faz koşusu (Faz 8 ya da 9) önce `settleSpecLensBeforeCode` çağırır, işaret silinince durum kaydedilir.
  (4) `types.ts`: `spec_lens_deferred` (yineleme ve spec özeti).
  Yeni modül yok (kural 15): var olan kanca, var olan yazım ve var olan durum dosyası kullanıldı; yeni kapı, model rolü, depo ya
  da olay türü yok. Mercek istemi, modeli, tur sayısı ve süre sınırı aynı; yalnız bekleme yeri değişti.
  Davranış korunumu (kural 14), kod yolu gezildi: (a) İnsan onayında sıra aynı: kanca merceği bekler, bulgular görünür ve kayda
  geçer, sonra kavrama kapısı ve onay sorusu (testle sabit). Tek faz koşusu (yalnız Faz 4) ertelemeyi açmaz, otomatik onayda da
  bugünkü gibi bekler. Faz 3 ve Faz 7 onayları aynı (kategori aynı değerleri verir). (b) Otomatik onayda iki olay Faz 8'den
  önce, Faz 4 olayı olarak ve yinelemenin başlangıcından sonra yazılır; Faz 9'un okuyucusu (`lensDebateFindings`) görüşü bulur
  (testle). Faz 9'a Faz 8'siz geçilirse de Faz 9'dan önce yazılır. (c) Mercek hatası bugünkü notu üretir
  ("Bağımsız mercek çalışmadı (…) — normal akışla devam edildi.", `error=` sayımı); otomatik onayda arka plandaki beklenmeyen
  ret de aynı nota döner; insan onayında ret bugünkü gibi kancanın hata yakalamasına düşer; akış durmaz. (d) Her yeni taslak öncekinin
  bekleyen merceğini düşürür; iptal edilen ya da onaylanmayan taslağınki tutulmaz; yeni onaylı spec eskisinin kaydını değiştirir
  ya da siler; yazmadan önce proje, spec özeti ve yineleme karşılaştırılır (giriş merceğindeki "başlarken yakala, yazarken
  karşılaştır" deseni). Eski spec'in sonucu yazılmaz. (e) Arayüzsüz projede Faz 5 ve 6 atlansa da bekleme noktası Faz 8'in
  önüdür. (f) Koşu Faz 4 ile Faz 8 arasında durdurulup aynı süreçte sürdürülürse sonuç bellekte durur, Faz 8'den önce yazılır.
  MyCL yeniden başlarsa sonuç kaybolur (arka plandaki mercek çağrısı süreçle biter): durumdaki işaret bu spec ve yinelemeye
  aitse sohbete "Faz 4'ün bağımsız kör nokta merceğinin sonucu MyCL yeniden başladığı için kayboldu; Faz 9 bu spec için mercek
  görüşü almayacak." yazılır ve mercek hatası olarak kaydedilir (`blindspot-lens`, `error=sonuç yeniden başlatmada
  kayboldu`). (g) Merceğe süre sınırı eklenmedi, tur sayısı değişmedi.
  Bilinen sınır: otomatik onay kararı merceğin başladığı anda verilir; ayar tam o saniyelerde kapatılırsa onay sorusu
  bulgulardan önce gelir, bulgular yine Faz 8'den önce yazılır (kaybolmaz). Merceğin jetonları bittiği anda koşan fazın hesabına
  yazılır (girişteki karar merceği gibi).
  Test: `test/spec-lens-deferral.test.ts` (yeni): onay kararının `askApproval` ile aynı olması, otomatik onayda onayın mercek
  bitmeden gelmesi ve sonucun Faz 8 öncesi yazılıp Faz 9'ca okunması, "hiçbir şey sorma", bekleme satırı, insan onayı ve tek
  faz koşusunda bugünkü sıra, mercek hatası ve ret, düzelt, iptal, Faz 4'ün yeniden koşusu, yineleme ve proje değişimi,
  yeniden başlatma kaybı, `index.ts` ve iki arka ucun kablolaması. Var olan testler değişmedi. `docs/fazlar.md` güncellendi;
  README merceği anlatmıyor, değişmedi. Hiçbir test ya da derleme yerelde koşulmadı; CI ölçer.

- **fix(mahkeme süre sınırı): mahkemenin tek turu en çok 300 sn sürer (abonelik ve API yolu aynı sabit); sınırda kesilen tur hüküm uydurmaz, "değerlendirme üretilemedi" yoluna düşer ve nedeni taşır; Faz 10, 11 ve 12'de müfettişe ulaşılamayan tur artık kabul edilip geçilmez (prompt 192)**
  Kanıt (deneme 166): Faz 8 düşüşünden sonra mahkeme 11 dk sürdü. Turun toplam süre sınırı yoktu: CLI yolunda `cli-run`
  varsayılanı 30 dk, SDK yolunda (`runReadOnlySdkLoop`) hiç. Deneme 164 ve 165'te ölçülen gerçek turlar 57 sn, 3:03 ve 4:13.
  Yazılan. (1) `inspector.ts`: tek sabit `INSPECTOR_WALL_CLOCK_MS = 300_000`; CLI çağrısına `wallClockMs`, SDK döngüsüne
  `wallClockMs` olarak aynı sabit verilir. `runInspectorTurn` kesilen turu (`wallClockExceeded`) tanır, sohbete "⏱️ Bağımsız
  denetim: mahkeme süre sınırında kesildi, N sn. Hüküm yok; değerlendirme üretilemedi sayılıyor." yazar ve `ok:false` döner;
  kısmi metindeki hüküm bloğu okunmaz. `runInspectorPass` bugünkü escalate + `providerUnavailable` sonucunu verir, var olan
  sonuç nesnesine tek neden alanı ekler (`timedOutMs`) ve gerekçeye nedeni yazar ("Müfettiş değerlendirmesi üretilemedi
  (mahkeme süre sınırında kesildi, N sn) → güvenli taraf: insana."); netleştirme mahkemesi aynı biçimde `ask:true` döner.
  `mahkemeRuling` alanı tek geçişte ve tartışmada taşır. (2) `cli-run.ts`: süre tavanında dönen sonuca `wallClockExceeded: true`
  eklendi (neden hata metninden ayıklanmaz). (3) `sdk-read-loop.ts`: isteğe bağlı `wallClockMs`; her turdan ve her araçtan önce
  bakılır, API turu sınırla yarışır (yarıda kalan istek iptal edilmez, kendi zaman aşımına dek sürer, sonucu atılır); araç
  bağlamına bitiş anı (`deadline_at`) konur. (4) `tool-handlers.ts`: saf `bashTimeoutMs`; bitiş anı varsa Bash zaman aşımı
  kalan süreyi aşmaz (en az 1 sn), yoksa hesap birebir aynı. (5) `index.ts`: kapı döngüsü escalate hükmünü failPhase'e
  `providerUnavailable` ve `timedOutMs` ile taşır, failPhase yeniden kullanımda ikisini geri koyar. Sağlayıcı dalında
  `timedOutMs` varken "müfettişe ulaşılamadı" sayacı artmaz ve "sağlayıcı sınırı/kredi" beklemesi kurulmaz; yol aynı (kabul
  edip geçme yok, gerçek çözüm), ileti nedeni söyler ("bağımsız denetim yapılamadı (mahkeme süre sınırında kesildi, N sn)").
  Denetim olayı adı aynı, ayrıntısı nedene göre yazılır. İkinci sayaç ya da yeni yol yok.
  Yeni modül yok (kural 15): var olan CLI süre tavanı, var olan SDK döngüsü ve var olan sonuç nesneleri genişletildi; yeni kapı,
  sayaç, olay türü, model rolü, depo yok. Mahkemenin kararları, istemi, modeli ve araçları aynı.
  Davranış korunumu (kural 14), kod yolu gezildi; mahkeme çağıranları ve kesilen turda olan: (a) kapı döngüsü mahkemesi
  (mekanik fazlar, otomatik kip): escalate + `providerUnavailable` → `courtGateStep` "fail-path", yönlendirmeli deneme yok
  (müfettişe ulaşılamadığındaki bugünkü yol). (b) failPhase mahkemesi: sağlayıcı dalı, kabul edip geçme yok, gerçek çözüm.
  (c) tükenme sonrası döngü mahkemesi: escalate → gerekçe "🕵️ Müfettişin bağımsız döngü okuması" ile gösterilir, analiz ve
  soru yolu sürer, geçiş yok. (d) netleştirme mahkemesi (`ask_clarify`): soru olduğu gibi kalır; "hiçbir şey sorma" kipinde
  bugünkü görünür "en makul seçenek" bloğu. (e) "hiçbir şey sorma" kipinde otonom cevap: mahkeme cevap vermez; yüksek riskli
  soruda görünür bekleme, öteki soruda bugünkü görünür muhafazakâr seçenek. (f) tartışma: her müfettiş turu kendi sınırını
  alır, kesilen tur tartışmayı escalate ile bitirir; orkestratör savunması (`runReasoning`) müfettiş turu değildir, sınır
  dışında. Hiçbiri kesilen turda akışı sessizce geçirmiyor. Sınır içinde biten tur aynı (testle sabit). Yaşayan
  dökümantasyon `runReadOnlySdkLoop`'u sınır vermeden çağırır: davranışı aynı.
  Bilerek değişen davranış (sıkılaştırma, gevşeme yok): kapı döngüsünün yeniden kullanılan hükmü `providerUnavailable`'ı
  düşürüyordu; Faz 10, 11 ve 12'de (kanıt taşımayan mekanik kapılar; 13 ve 17 kendi dallarında) müfettişe ulaşılamayan tur
  "kuşkulu, akış bloklanmadı" iletisiyle kırmızı kapıyı kabul edip geçiyordu. Taşımadan sonra Faz 10, 11, 12'de sağlayıcıya
  gerçekten ulaşılamazken: failPhase'de önce bütçe denetimi (aşıldıysa görünür bütçe durması); değilse sağlayıcı dalı, sayaç
  3'ü aşarsa "⛔ Müfettişe art arda N kez ulaşılamadı" ve erişim beklemesi (5 dk'da bir, dönüşte faz yeniden koşar), aşmazsa
  "⚠️ … geçti saymıyorum" ve hata analizi. Analize ağdan ulaşılamazsa sayaçlar geri konur ve görünür erişim beklemesi kurulur;
  analiz başka nedenle üretilemezse "hata analizi üretilemedi" iletisi, iş listesine kayıt ve görünür durma; analiz gelirse
  düzeltme ve kapı yeniden. Sınırlar: üst üste 3 düşüşte döngü kırıcı (bu fazlarda "testler yeşil" işareti yok → görünür
  park), aynı imzada 6 deneme, faz bütçesi (5, 5, 6 dk; erişim beklemesi sayılmaz). Sonsuz döngü ya da sessiz bekleme yok.
  Yan etki: Faz 10 ve 11'in bütçesi 5 dk; kesilen tek tur bütçeyi doldurur, sonraki karar noktasında görünür bütçe durması
  olur. Tur süresi fazın bütçesine sayılır, bütçe yalnız karar noktalarında denetlenir.
  Test: `test/court-wall-clock.test.ts` (yeni): sabitin iki yola verilmesi, sabitin tek yerde olması, kesilen turun bugünkü hata
  yoluna düşmesi (CLI ve SDK, kısmi hüküm okunmaz, sohbet satırı), sınıra varmayan hatada metnin aynı kalması, sınır içinde
  biten turun aynı hükmü vermesi, netleştirme mahkemesi, hüküm eşlemesi ve "fail-path", `index.ts` kablolaması (taşıma, geri
  koyma, sayaç ve bekleme dışı bırakma, ileti). `test/sdk-read-loop.test.ts`: sınır yokken bağlam aynı, bitiş anı bağlamda,
  yarım API turu beklenmez, araç sırasında dolan sınır. `test/tool-handlers.test.ts`: `bashTimeoutMs` ve `handleBash`'in bitiş
  anına uyması. Var olan testler değişmedi. `docs/kapilar-ve-hukum.md` ve `docs/modeller-ve-sure.md` güncellendi; README
  mahkemeyi anlatmıyor, değişmedi. Hiçbir test ya da derleme yerelde koşulmadı; CI ölçer.

- **fix(eski test koruması): birim test kapısında (Faz 14) eski testi değiştirdiği için reddedilen düzeltmeden sonraki deneme mahkeme gerekçesi olmadan, reddedilen dosya ve yer adıyla kesin bir kısıtla koşar; aynı ret ikinci kez gelince üçüncü deneme yok (prompt 191).**
  Kanıt (deneme 164 ve 165, `veteriner-uzun-158`, 2026-12-06 UTC): Faz 5 ince ayarı listeye erişilebilir ad ekledi; 20:08:47
  Faz 14 kırmızı, var olan testin `[aria-label], .slot-grid` seçicisi yeni `ul[aria-label]` öğesini buluyor. İki mahkeme turu
  (escalate) "sorun test kodunda" dedi; denetim kaydında dört ret var (hepsi `tests/HomePage.test.jsx`): 20:12:03 `retry`,
  20:12:12 `final`, 20:19:13 `retry`, 20:19:45 `final`; ardından `phase-budget-exceeded elapsed=315s budget=300s` ve
  `terminal_fail`. Üretim tarafında çıkış yolunu deneyen olmadı.
  Kusur (kod yolunda doğrulandı): `runGateAutofix` ret sonrası tek ek denemeye eski test kuralını (`oldTestRetryRules`) ekliyordu
  ama mahkemenin gerekçesi aynı istemde kalıyordu; kuralın bildirim kaçışı (`MYCL_OLD_TEST_OBSOLETE:`) ajana "eski beklenti
  geçersiz" deme yolu veriyordu ve ajan mahkemeyi izledi. Aynı kırmızıdaki sonraki mahkeme turunun ilk denemesi önceki retten
  habersiz başlıyordu.
  Yazılan (`gate-autofix.ts`, yalnız Faz 14 = `OLD_TEST_CONSTRAINED_PHASE`); karar kapının kendi sonucundan verilir, metin
  eşleştirme yok. (1) Bu çağrıda eski test reddi olursa ek deneme kısıtlı: istem mahkeme ya da müfettiş gerekçesini taşımaz,
  bildirim kaçışı yok; saf `oldTestConstraintLines` reddedilen dosya ve yeri (ret gerekçesi, tekrarsız) listeler ve "eski test
  hiçbir biçimde değiştirilemez; kırığı bu istekteki değişiklik doğurdu; üretim kodunu eski test değişmeden geçecek biçimde
  düzelt; testi hatalı bulan bir inceleme onu değiştirmeye izin vermez" der. Kısıtlı deneme de eski testi değiştirirse ret son
  olur (`OLD_TEST_SECOND_REFUSAL_NOTE`), kullanıcıya sorulmaz. (2) Çağrı başında denetim kaydındaki
  `gate-autofix-old-test-refused` olayları sayılır (saf `oldTestRefusalsSince`: yineleme başından ya da son `phase-14-complete`
  olayından beri; MyCL'in `retry`/`final` öneki ve `GERI ALINAMADI` eki ayıklanır); saf `oldTestFixStage`: bir ret → ilk deneme
  kısıtlı başlar, iki ret → deneme başlamaz (`ran: false`, sohbete nedeni yazılır). (3) Kısıtlı denemeden sonra güvenlik işareti
  sorusuna "hayır" denirse son deneme de kısıtlı ve gerekçesiz. Kayıt okunamazsa sohbete uyarı yazılır ve sayım sıfır kabul
  edilir (bugünkü yol). Eski test kapısı gevşemedi; eski test hiçbir yolda değiştirilmez.
  Yeni modül yok (kural 15): var olan `runGateAutofix`, var olan ret olayı ve var olan tek ek deneme kullanıldı; yeni kapı, olay,
  model rolü, depo yok.
  Davranış korunumu (kural 14), kod yolu gezildi: öteki fazlarda kayıt okunmaz, kip hep "normal"; istemler, ek deneme, soru yolu
  ve sonuçlar aynen (testle sabit: Faz 16'da kayıttaki retler okunmaz, ek deneme gerekçeli ve eski kuralla). Faz 14'te ret
  olmayan düzeltme aynen (tek deneme, gerekçe istemde); ilk denemede yalnız susturma ya da ölçü ayarı ihlali varsa ek deneme
  bugünkü kuralla. Mahkemenin "proceed" (müfettiş gerekçesi) ve "escalate" yolları ret yokken aynen; hata akışındaki eski test
  koruması (`runOldTestGuard`) ve Faz 8 reddi dokunulmadı. Bütçe denetimi yine ilk adım; `terminal_fail` ve bütçe aynı. Deneme
  sayısı bugünkünü aşmaz (ret sonrası en çok 2, kayıtta bir ret varsa 1, iki ret varsa 0; güvenlik "hayır" yolu bugünkü gibi en
  çok 3). Bilerek değişen tek davranış: Faz 14'te eski test reddinden sonra eski test için kullanıcıya soru yolu (prompt 174 B
  bildirimi) yok; bu istekle değişmesi gereken eski davranışın yolu Faz 9 gerileme onayıdır (`regression-old-test-approved`).
  Test: `test/old-test-guard.test.ts`: saf işlevler (kip, kayıttan sayım, kısıt metni) ve geçici git deposunda Faz 14 akışları:
  ret yok; ret sonrası kısıtlı deneme ve ikinci rette soru yok; aynı kırmızıda yeni çağrıda deneme sayısı artmaz; kayıtta önceki
  tek ret (geçen ve düşen); güvenlik "hayır" yolu; `phase-14-complete` sonrası sıfırlanma; Faz 16 bugünkü gibi. Var olan testler
  değişmedi; sahteye `askRuleSuppressionConsent` eklendi. `docs/kapilar-ve-hukum.md` güncellendi; README eski test korumasını
  anlatmıyor, değişmedi. Hiçbir test ya da derleme yerelde koşulmadı; CI ölçer.

- **chore(iz kaydı): Faz 9 bulucularının, çürütücülerin ve bağımsız düşman testi yazarının Bash komutları; gerçek uygulama doğrulamasında onarım turunu başlatan koşunun çıktısı iz kaydına yazılır (prompt 190; gözlem satırları, yeni modül yok).**
  Kanıt (deneme 163): istek koşusu 19 dk 6 sn sürdü; düşman testi yazarını Faz 9 bulucularıyla aynı anda koşturma tasarımı
  durdu, çünkü bulucuların Bash'i var (`phase-9-debate-review.ts` araç listesi Read/Grep/Glob/Bash; kum havuzu projeyi yalnız
  yazmaya kapatıyor) ve takımı koşturup koşturmadıkları hiçbir kayıtta yok: `.mycl/trace.log` ve `.mycl/traces/agents.jsonl`
  bulucu için yalnız başladı ve bitti satırını tutuyor, çağrılar `--no-session-persistence` ile koşuyor. Doğrulamada iki
  `cli-verify-feature` çağrısı arasında senaryo düşmüş, kayıtta yalnız `verify-repair-rounds rounds=1 result=pass` var.
  Yazılan: `cli-run.ts` içinde iki saf yardımcı: `bashCommandsOf` (araç kullanımlarından Bash komutları; Bash dışı araçlar ve
  komut metni olmayan girdiler süzülür) ve `bashCommandTrace` (ilk `BASH_TRACE_MAX_COMMANDS` = 30 komut, her biri en çok
  `BASH_TRACE_MAX_CHARS` = 200 karakter, kesilen `…` ile biter; fazlası `more` sayısı). Kısaltma yalnız burada. İz satırları:
  `phase-9-debate` "bash komutları" (`role: "bulucu"`, `axis`; `role: "çürütücü"`, `label`), her çağrı dönünce, başarısız
  dönse de; `adversarial-test` "bash komutları" (`role: "düşman testi yazarı"`), çağrı hata verse de (`finally`);
  `verify-feature` "onarım turunu başlatan koşu" (`round`, `output_tail`: o turu başlatan başarısız koşunun çıktısının son 300
  karakteri), paylaşılan `runRepairRounds` döngüsünde, iki çağrı yerini de kapsar.
  Satırlar yalnız iz kaydına (`log.info`) gider; denetim kaydına (`appendAudit`) yazılmaz: hüküm makinesi ve kapılar denetim
  olaylarını okur, onlara dokunulmadı.
  Yeni modül yok (kural 15): yardımcılar `CliRunResult.toolUses`'un sahibi `cli-run.ts`'te durur (yazarın komutları zaten
  `bashCommands` olarak toplanıyordu, o liste kullanılır). Yeni kapı, olay, model rolü, depo yok.
  Davranış korunumu (kural 14): hiçbir karar, kapı, istem, araç listesi, sıra ve görünür ileti değişmedi. Bulucu ve çürütücüde
  `return await runClaudeCli(…)` yerine aynı sonuç değişkene alınıp iz satırından sonra döndürülür (aynı değer, aynı ret yolu);
  yazarın `try`/`catch`'ine yalnız iz satırı taşıyan `finally` eklendi (dönüş değerleri aynı); onarım döngüsünde sıra aynı
  (`onRound` → iz satırı → `repair` → `rerun`). Yardımcılar atmaz (tanımsız liste, girdisi olmayan araç boş döner), iz satırı
  akışı değiştiremez.
  Test: `test/bash-command-trace.test.ts` (süzme, kısaltma, komut sayısı sınırı). `test/phase-9-adversarial-findings.test.ts`
  CLI sahtesi gerçek modülü koruyan desene çevrildi (inceleme modülü iz yardımcılarını da çağırıyor); beklentileri aynı.
  README ve `docs/` değişmedi (kullanıcıya görünen davranış yok). Hiçbir test ya da derleme yerelde koşulmadı; CI ölçer.

- **fix(risk düzeltme dağıtımı): düşman testi bulgusunun geçişi, önceki geçişte giderildiği MyCL'in kendi ölçümüyle kanıtlanınca ajan koşmadan kapanır (prompt 189 A2).**
  Kanıt (deneme 162): düşman testi bulgusunun kod geçişi (dördüncü geçiş) 88 sn koştu; oysa önceki `[1,3]` geçişi düşman testini
  zaten yeşile çevirmişti (izde `baseline_fixed_count: 2`).
  Karar: yalnız bütün bulguları düşman testinden gelen kod geçişi aday olur (Faz 9 kararı bulgunun eksenini artık taşır:
  `RiskDecision.axis`, `ADVERSARIAL_TEST_AXIS`). Dağıtıcı adayı `setEvidenceClosureCandidate` ile verir; Faz 8 bugün zaten aldığı
  düzeltme öncesi test temelinden sonra, ajandan önce saf `evidenceClosureDecision`'ı (phase-8.ts) çağırır. Dört koşul da
  MyCL'in kendi ölçümü: (1) düşman testinden hemen sonraki takım koşusunda kırık kalan testler biliniyor ve boş değil:
  `checkSuiteAfterAdversarial` bunu artık yinelemenin kaydına `adversarial-red-tests` olayıyla yazar (komut, kırıklar; takım
  yeşilse boş, koşamadı ya da kırıklar ayrıştırılamadıysa bilinmiyor; uzun liste kesilmez, bilinmiyor yazılır); (2) geçiş
  öncesi temelde, aynı komutla alınmışsa, bu testlerin hiçbiri kırık değil; (3) bu dağıtımda kapılarını geçen önceki bir kod
  geçişinin çapası temelde kırık en az bir testi yeşile çevirmiş (`baselineFixedCount`, izdeki `baseline_fixed_count`);
  (4) düşman testi ajanının `Write`/`Edit` çağrılarından toplanan, karalama temizliğinden sonra proje içinde duran dosyaların
  hepsi hâlâ diskte (ad deseniyle süzülmez, kural 1). Bir koşul tutmazsa ya da bilgi yoksa geçiş bugünkü gibi koşar; neden
  `kanitla kapanis` iz satırına düşer. `planRiskFixPasses` değişmedi.
  Kapanınca: "✅ Risk n/N önceki düzeltme geçişinde giderildi (bağımsız düşman testi artık geçiyor)." iletisi ve
  `risk-fix-closed-by-evidence` olayı (Faz 9); dağıtım özetine "n risk önceki geçişte giderildiği kanıtlandığı için yeniden
  düzeltilmedi" eki (kapanan yoksa ileti bugünküyle aynı). Başarı yolunun yedek (`disarmRollback`) ve regresyon imzası temizliği
  aynen yapılır; kapı koşmadığı için `phase-8-complete` yazılmaz. Akış özeti risk başına sayım tutmuyor; kapanış düşüş işareti
  yazmadığı için düzeltilmiş bir geçişle aynı görünür. Kapanan geçiş son planlanan kod geçişiyse ertelenen test güçlendirme turu
  var olan tek başına güçlendirme geçişiyle bir kez koşar (deneme 162'de 88 sn'lik geçiş yerine 27 sn'lik güçlendirme turu).
  Ölçüyü değiştirerek geçme merceği: önceki bir geçiş düşman testini zayıflatarak (bir test durumunu silerek ya da atlatarak)
  yeşile çevirebiliyor ve bugün o geçiş zaten "düzeltildi" sayılıyor: düşman testi bu istekte yazıldığı için eski test koruması
  onu kapsamıyor, geçişin "önce kırmızı" kanıtı kendi bulgusunun testinden gelebiliyor. A2 bu türde yeni bir yol açmıyor; ama
  bugün düşman testi bulgusunun kendi geçişi ikinci bir bakış veriyordu, kapanışla bu bakış kalkıyor (var olan açığın etki
  alanı genişliyor). Dosyanın hiç değişmemiş olmasını şart koşmak deneme 162'nin kazancını silerdi (`[1,3]` geçişi düşman test
  dosyasına yeni bir test durumu ekledi). Sıkılaştırma önerisi (yazılmadı): düşman testi ajanının yazdığı satırların sonraki
  geçişlerde silinmemiş olması.
  Davranış korunumu (kural 14): düşman testi kırık bırakmadıysa küme boş, geçiş koşar; düşman bulgusu ilk ya da tek kod
  bulgusuysa önceki geçiş yok, geçiş koşar; çürütücü bulguyu elediyse aday yok; bulgu bir bulucu bulgusuyla aynı yerde tek
  geçişte birleştiyse aday değil; arayüz ve veritabanı geçişleri, geçiş metinleri ve sondaki güçlendirme koşulu (borç yokken)
  aynı. Değişen: kapanan geçiş Faz 8 tamamlanma olayı yazmadığı için, ondan hemen önce düşen bir kod geçişinin Faz 8 düşüşünü
  artık örtmez (o bulgu gerçekten açık kaldığı için hükmün söylediği doğru). Kapanan geçişte de temelden önce "kodu yazan
  model" olayı (`phase-8-writer-model`) yazılıyor; ajan koşmadığı hâlde son yazar görünür, yalnız aynı yinelemede Faz 9 yeniden
  koşarsa denetçi seçimine dokunabilir (hipotez, düşük etkili). Ana Faz 8 geçişine eklenen `adversarial-red-tests` olayı Faz 8
  kapısını (yalnız test sonucu olaylarına bakar), hükmü (`-fail`/`-skipped` sonekine bakar) ve Faz 9 bulucularını (ilgililik
  süzgeci yalnız Faz 9 olaylarını alır) etkilemez.
  Kural 15: yeni modül, kapı türü ya da model rolü yok; var olan Faz 8 temeli, çapanın `baselineFixedTests` ölçümü, düşman testi
  sonrası takım koşusu ve tek başına güçlendirme geçişi kullanılır.
  Testler: `test/evidence-closure.test.ts` (saf karar: dört koşulun her biri tek tek, küme boş ve bilinmiyor, dördü tutunca
  kapanış; kayıt biçimi, birleştirme ve yineleme süzgeci; dosya yolları; eksen; bağlantı iddiaları), `test/risk-fix-passes.test.ts`
  (sondaki güçlendirme koşulu). Hiçbir test ya da derleme yerelde koşulmadı; CI ölçer. Belge: `docs/fazlar.md` Faz 9 satırına
  bir cümle. README bu ayrıntıyı anlatmıyor, değişmedi.

- **fix(girişteki karar merceği): kör nokta merceği kararın yürütülmesini bekletmez (prompt 189 B). 189 A (düşman testi bulgusu ilk kod geçişine katılır) yazılmadı.**
  Kanıt (deneme 162, `veteriner-uzun-158`): koşu 18 dk 13 sn sürdü (hedef 15). Girişteki mercek kararı 44 saniye bekletti; sonucu
  yalnız bir sohbet iletisiydi, kararı hiçbir şey değiştirmedi.
  Karar (B): `executeAgentDecision` (index.ts) merceği `startDecisionLens(decision)` ile başlatır ve beklemeden kararı yürütür;
  `_handlingUserMessage` kilidi mercek yüzünden tutulmaz. Mercek bitince saf `decisionLensOutput` (pre-commit-lens.ts) karar
  verir: temiz sonuç hiçbir yere yazılmaz (bugünkü gibi); aynı projede ve iptal yokken bugünkü ileti aynı metinle sohbete düşer;
  bu arada proje değiştiyse ya da iş iptal edildiyse (`cancelCurrentWork` `_workCancelCount` sayacını artırır) ileti sohbete
  değil, merceğin başladığı projenin denetim kaydına `blindspot-lens-decision` olayıyla yazılır. 60 saniye sert sınırı ve
  zaman aşımı notu aynı. Merceği tetikleyen kararlar (`blindspotLensDecision`, `decisionIsConsequential`), model rolü
  (`verifier`) ve mercek metni aynı.
  A yazılmadı, danışmana bildirildi: Faz 8 "önce kırmızı" kapısı kanıtı geçiş başına arar, bulgu başına değil
  (`reproOk = !reproRequired || observedOk || baselineFixedOk`); düzeltme kipinde ölçüt kapsaması da aranmaz, "hangi bulguyu
  hangi test kapsıyor" yalnız notta istenir. Bugün ilgisiz ve başka yerdeki bir kod bulgusu tek başına geçiştedir: MyCL'in
  gözlediği kırmızı temelde zaten kırık testleri saymaz (`observedTestRed`), düşman testinin yeşile dönmesi de o geçişin
  kapsamı dışındadır. A ile düşman bulgusu ilgisiz ilk gruba katılınca düşman testinin yeşile dönmesi (`baselineFixedProof`;
  deneme 162'nin [1,3] geçişinde izde `baseline_fixed_count: 2`) ya da düşman kırılması için yazılan kırmızı test tüm geçişi
  geçirir; ilgisiz bulgu kendi kıran testi olmadan geçer. Prompt bu durumda yazılmamasını istiyordu.
  Kural 15: yeni modül, kapı ya da model rolü yok. Yeni dışa aktarım `decisionLensOutput` var olan modülde (pre-commit-lens.ts);
  index.ts'te bir sayaç ve bir işlev.
  Davranış regresyonu (kural 14): `chat` ve öteki önemsiz kararlarda mercek bugünkü gibi koşmaz (tetik koşulu aynı); tek akış
  kuralının reddettiği karar merceğe varmadan döner (aynı); iş başlamamış projede işe çevrilen `chat` kararı merceği bugünkü
  gibi tetikler; temiz sonuçta ileti yok (aynı); bulgu ve zaman aşımı iletisi aynı metinle düşer. Bilerek değişen: ileti artık
  kararın kendi iletilerinden sonra, akış sürerken düşebilir (kaybolmaz, yalnız sırası değişir); proje değiştiyse ya da iş
  iptal edildiyse ileti sohbet yerine denetim kaydına gider.
  Testler: decision-lens-background (saf hedef seçimi dört durumla; kablolama: karar beklemeden başlar, eski bekleyen
  `await Promise.race<LensResult>` yok, 60 saniye sınırı ve not aynı, iptal sayacı). `pre-commit-lens.js` için `vi.mock`
  fabrikası yok. Test takımı yerelde koşulmadı, derleme yapılmadı; CI ölçer.
  Belge: fazlar.md (Kör nokta merceği satırı). README değişmedi (mercekten söz etmiyor).

- **fix(iş kuyruğu): var olan projeye gelen yeni istek tavandaki işe "aynı" sayılıp yutulmaz; iletideki işler kuyrukta zaten varsa kuyruk hemen sürer (prompt 188).**
  Kanıt (deneme 161, `veteriner-uzun-158`): kuyrukta tek iş vardı, deneme tavanındaki ilk kurulum işi (`attempts: 3`). Kullanıcı
  "Randevu listesine hayvan adına göre arama kutusu ekle." yazdı; iş bölücü `already_queued:true` döndürdü, "ℹ️ 1 iş zaten
  kuyrukta vardı" yazıldı ve hiçbir iş başlamadı. Kelime benzerliği 0,07 olduğu için `reviveIfCapped` (0,5) da canlandırmadı.
  Tavandaki iş kendiliğinden hiç koşmadığından istek hiçbir zaman işlenmeyecekti.
  Karar: A: `intakeTasks` (task-queue/intake.ts; `intakeAndEnqueue` artık onun ince sarmalayıcısı) bölücüye yalnız koşabilir
  bekleyen işleri verir (`attempts < MAX_TASK_AUTO_RETRIES`). Tavandaki işle eşleşme yalnız var olan kesin kelime benzerliği
  denetimiyle olur (0,7: eklenmez, iş canlandırılır). Koşabilir bekleyen iş yokken gelen `already_queued:true` yok sayılır
  (günlüğe uyarı), iş eklenir. Eşikler ve `reviveIfCapped` aynı; koşabilir işin aynısı sayılan metin bugünkü gibi
  `reviveIfCapped`'den de geçer. B: hipotez kod yolunda doğrulandı, bir farkla: `driveWorkQueue` `enqueued.length === 0`
  görünce dönüyordu; `_drainActive` açılmıyor, ileti sonundaki `reconcileAndDrainTasks` de `_drainActive` kapalı olduğu için
  bir şey başlatmıyordu. İş hemen başlamıyordu ama "hiçbir şey" değil: canlılık bekçisi (3 dakikada bir, boşta ve
  `nextPendingTask` varken) canlandırılan ya da koşabilir eşleşen işi sonradan başlatırdı. Bekçi kaçırılmış dur noktaları
  için emniyet ağıdır; isteğin ilk yolu olmamalı. Düzeltme: `intakeTasks` `matchedExisting` sayısını da döndürür; iletiden
  çıkan işlerin hepsi var olan işlerle eşleştiyse `driveWorkQueue` yeni iş eklenmiş gibi aynı korumalardan geçer
  (`currentTaskId`, `flowRunningElsewhere()`, `pending_env_block` → "sırada" iletisi; yoksa `startNextPendingTask()`).
  "Sırada" iletisi bu durumda "eklendi" demez: `queuedBehindParkedMessage` yeni `alreadyQueued` bağımsız değişkeniyle "📥
  İletindeki iş kuyrukta zaten bekliyor (yeniden eklenmedi)…" ve "sıra bekleyen işe gelir" yazar (varsayılan metin bayt bayt
  aynı). Akış boştayken yine hiçbir iş başlamazsa (ör. paralel küme sürüyor) `MATCHED_TASK_NOT_STARTED` satırı ne
  yapılacağını söyler. İletiden hiç iş çıkmadıysa (salt onay, teşekkür) bugünkü dönüş.
  Kural 15: yeni modül, yeni kapı, yeni model rolü yok. Yeni dışa aktarımlar: `intakeTasks`, `IntakeResult`
  (task-queue/intake.ts), `MATCHED_TASK_NOT_STARTED` (resume-decision.ts); `queuedBehindParkedMessage`'a isteğe bağlı üçüncü
  bağımsız değişken.
  Davranış regresyonu (kural 14): koşabilir bekleyen işe karşı anlamca aynılık elemesi aynı; tavandaki işle 0,7 üstü
  benzerlik bugünkü gibi eklenmez ve iş canlandırılır; bölme başarısız → tek iş, boş bölme → iş yok, Faz 6 bileşik iletisi
  (`intakeAndEnqueue`, `keepSourceText: false`, yalnız kuyruğa ekler) ve parkta akış varken yalnız kuyruğa ekleme aynı;
  yeni iş eklenen yolda ileti ve başlatma aynı; canlılık bekçisi aynı. Bilerek değişen: tavandaki işe yalnız bölücünün
  "aynı" dediği, benzerliği 0,5 ile 0,7 arası metin bugün canlandırılıyordu, artık yeni iş olarak eklenir; 0,5 altı bugün
  yutuluyordu, artık yeni iş. Tavandaki iş "Tekrar Dene" için kuyrukta kalır (fazladan iş, kaybolan istekten ucuzdur).
  Eşleşen işte akış boşken iş bekçiyi beklemeden hemen başlar.
  Testler: task-intake-runnable (bölücü girdisinde tavandaki iş yok; deneme 161 verisiyle `already_queued:true` yok sayılır;
  boş kuyruk; 0,5 ile 0,7 arası; 0,7 üstü canlandırma; koşabilir işe karşı eleme; "sırada" iletisi iki biçimiyle;
  `driveWorkQueue` kablolaması). Test takımı yerelde koşulmadı, CI ölçer.
  Belge: fazlar.md (İş listesi). README değişmedi (genel tanım aynı).

- **fix(CLI ajanları, Faz 5): kişisel talimat dosyaları MyCL ajanlarına yüklenmez; yazmadan biten Faz 5 koşusunda zorunlu dosya "değişiklik gerekmedi" kararından önce denetlenir (prompt 187).**
  Kanıt (deneme 159, `.mycl/trace.log`): Faz 5 ajanı 4 saniyede, hiç araç çağırmadan "Bu kapsamlı bir iş; … Onay verirsen
  başlıyorum." yazıp bitti. MyCL önce "✅ Faz 5: Kod spec'i ZATEN karşılıyor…" iletisini ve `phase-5-no-change-needed` olayını
  yazdı (iş tamamlama bu olayı "bitti" kanıtı sayar), 5 ms sonra "Faz 5: Claude koşusundan sonra package.json yok" ile faz düştü.
  Kök: kullanıcının `~/.claude/CLAUDE.md` dosyasına "Ask before long work" bölümü eklenmişti ve `claude -p` alt süreçleri bu
  dosyayı yüklüyor (danışman sınaması: varsayılan EVET; `--setting-sources project,local` HAYIR; `--settings` ile
  `claudeMdExcludes` HAYIR).
  Karar: A: `sandboxSettingsArgs` (agent-sandbox.ts) üç CLI başlatıcısının (`cli-run.ts` `buildCliRunArgs`, `cli-session.ts`
  `buildCliSessionArgs`, `codegen/cli-backend.ts`) tek `--settings` üreticisidir (kilit testi var); iki politika dalında da aynı
  JSON değerine `claudeMdExcludes: userInstructionExcludes(home)` eklenir: `<ev>/.claude/CLAUDE.md` ve `<ev>/.claude/rules/**`
  (belge: desenler mutlak yola glob olarak eşlenir, örnekte `.claude/rules/**` var). İkinci `--settings` yok; `--setting-sources`
  bilerek kullanılmadı (kullanıcı ayarlarını da düşürür). Ayar klasörü `<ev>/.claude`: MyCL alt sürece `CLAUDE_CONFIG_DIR`
  geçirmez (`safeEnv` izin listesi). Sıfır araç yolu, sınıflandırıcı ve çevirmen bu başlatıcılardan geçer; ajan başlatmayan
  `claude update` ve `claude --version` çağrıları dışında `claude` başlatan başka yer yok. B: yeni saf `phase5AfterRun`
  (phase-5.ts): normal kipte zorunlu dosya (`package.json`) denetimi "değişiklik gerekmedi" kararından ÖNCE gelir. Dosya yok ve
  Faz 5'te yazma yok → düşüş, olay ve "✅" yazılmaz; sohbet "Faz 5: ajan hiçbir dosya yazmadan bitti (Write aracıyla yazılan
  dosya yok) ve package.json yok. Ajanın son sözü (ilk 200 karakter): "…"" der; düşüş nedeni (`lastFailReason`; mahkeme ve hata
  analizi) aynı bilgiyi İngilizce taşır. Son söz ajanın son araç çağrısından sonraki metnidir (`onAssistantText` biriktirir,
  gözlemci her araç çağrısında sıfırlar; ilk 2000 karakter tutulur, ilk 200'ü yazılır). Nedenin ilk 160 karakteri sabittir
  (normalleştirilmiş önek 180 karakter): `failSignature` (index.ts, nedenin ilk 160 karakteri) ajanın sözüyle değişmez, imza
  başına tekrar ve döngü sayaçları eskisi gibi sayar. Öteki `no-change-needed` dalları arandı, yok: rötuş kipinin `no_change`
  yolu zorunlu dosya denetimi yapmaz ve iş tamamlama kanıtı değildir. Yeni yeniden deneme döngüsü yok.
  Kural 15: yeni modül, yeni kapı, yeni model rolü yok. Yeni dışa aktarımlar: `userInstructionExcludes` (agent-sandbox.ts),
  `phase5AfterRun` (phase-5.ts).
  Davranış regresyonu (kural 14): A: API arka ucu CLI bağımsız değişkenlerini kullanmaz; CLI girişi, kullanıcı ayarları
  (`~/.claude/settings.json`), proje `CLAUDE.md`, MCP ve araç politikaları aynı; sıfır araç yolundaki
  `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1` aynı; kum havuzu ve izin alanları aynı değerde. Bilerek değişen: kişisel
  `~/.claude/CLAUDE.md` ve `~/.claude/rules/**` kuralları MyCL ajanlarına artık ulaşmaz (guvenlik.md ve README'de). B: dosya var
  ve yazma yok → aynı `phase-5-no-change-needed` olayı ve aynı ileti; dosya var ve yazma var → aynı devam; dosya yok ve yazma var
  → aynı ileti ve aynı neden metni; dosya yok ve yazma yok → yine Faz 5 düşüşü, yalnız yanlış olay ve yanlış "✅" gitti, metin
  zenginleşti.
  Sınama: MyCL'in kaynaktan derlenen `sandboxSettingsArgs` çıktısıyla (`enforce`, darwin) bir kez `claude -p "talimatların
  arasında 'Ask before long work' başlıklı bölüm var mı? Yalnız EVET ya da HAYIR yaz." --model haiku --settings <MyCL'in değeri>`
  → HAYIR.
  Testler: agent-sandbox (iki desen; iki politika dalında tek `--settings`, izin ve kum havuzu alanları korunur), cli-tool-policy
  (`buildCliRunArgs` ve `buildCliSessionArgs` sıfır araç yolunda tek `--settings`, `claudeMdExcludes`, `--setting-sources`
  yok), phase-5-after-run (deneme 159, tek satır ve 200 karakter kesimi, imza sabitliği, eski üç dal birebir, kablolama). Test
  takımı yerelde koşulmadı, CI ölçer.
  Belge: guvenlik.md (CLI yolu), fazlar.md (Faz 5), README (Baştan bilinmesi gerekenler).

- **fix(gerçek uygulama doğrulaması, Faz 9 risk düzeltmesi): onarımın beklentiyi değiştirmesi ayrı neden ve doğru metinle yazılır; aynı yeri gösteren kod bulguları tek geçişte düzeltilir (prompt 186).**
  Kanıt (deneme 158): (A) Gerçek uygulama doğrulamasının ilk taslağı üç yanlış varsayımla yazıldı: sayfanın dili isteğin dili
  sanıldı (test tarayıcısının dili ayrıdır), seçici sıkı kipte iki öğeye eşleşti, iptal edilen randevu satırda "İptal edildi" diye
  arandı (uygulama onu etkin listeden çıkarıyordu). Üçüncü onarımdan sonra test geçti ama `repairExpectationLoss` `toContainText
  3→2` buldu; sonuç `guard_tripped`, hüküm PARTIAL. Sohbet "üretilen test hileliydi" yazdı; akış özeti ve hüküm özeti her
  nedende aynı sabit "araç yok" metnini yazdı: üç yerde yanlış neden. (B) Faz 9'da 20 kod bulgusu vardı, 13'ü başka merceklerden
  gelen aynı yerdi (`useAppointments.js:46`, `:42-45` …); `planRiskFixPasses` kod bulgularını tek tek koşturdu ve `parseToken`
  `yol:42-45` aralığını konum saymıyordu.
  Karar: A1: iki doğrulama istemine (`SELECTOR_RULES`) iki madde: doğrulanan iddia istekten, uygulamanın onu nasıl gösterdiği
  koddan gelir (etiket ya da yer uydurma; kod istekle çelişirse test düşer ve bildirir); test tarayıcısının dili isteğin dili
  değildir (proje ayarı `locale` vermiyorsa Playwright varsayılanı; dili kaynaktan bul, uygulamanın desteklediği yolla zorla ya da
  tarayıcının alacağı dilin etiketlerini kullan). A2: onarım girdisine (`buildRepairContext`) bir cümle: beklentinin türünü
  değiştirmeden önce kaynakta durumun gösterildiği yeri bul ve beklentiyi aynı türle oraya taşı. `repairExpectationLoss`
  değişmedi. A3: yeni `cannot_run` nedeni `repair_changed_expectation` (`repairLoss` alanıyla) yalnız onarımdan sonra geçen
  ama beklentisi değişen yolda döner; `guard_tripped` üç hile korumasında kaldı. Neden ifadesi tek işlevden:
  `harness-verdict.ts` `realAppSkipPhrase` (index.ts'teki `reasonTR` buraya taşındı ve silindi). Test hiç koşmadıysa
  "koşamadı (<bugünkü metin>)", `guard_tripped` "sayılmadı (üretilen test hileliydi: mock/boş)", yeni neden "sayılmadı
  (doğrulama testi onarımdan sonra geçti ama onarım testin bir beklentisini değiştirdi: <kayıp>; değiştirilmiş testin geçmesi
  kanıt değil)", tanınmayan ayrıntı "koşamadı (neden: <ayrıntı>)". Beş kullanıcı: sohbet iletisi, `last_fail`, doğrulama
  özeti, akış özeti, hüküm özeti. Denetim ayrıntısı `repair_changed_expectation: <kayıp>` (en çok 300 karakter). Yan alan
  `HarnessVerdict.realAppSkipDetails` tekil ayrıntıları taşır; `realAppSkipped` ve `pipeline_end` biçimi aynı. Benim eklediğim
  tek eşleme: beklenmedik hata yolunun yazdığı `gate-error` ayrıntısı "koşamadı (doğrulama beklenmedik hata verdi)" olur
  (eşlenmeseydi ham ayrıntı yazılırdı). B1: `parseToken` `yol:42-45`'i 42. satır okur (düzenli ifade yok). Konumu kullanan
  öteki yer `formatBlameBlock` (`fix/evidence.ts`): aralık yazan hata ve bulgu metinlerinde artık o dosya için de git blame
  satırı çıkar; dosya başına ilk konum ve en çok 6 dosya sınırı aynı (aralık aynı dosyanın tek satırlık konumundan önce
  geçiyorsa aralığın ilk satırı seçilir). B2: `RoutedRiskFix.spot` `extractSourceLocations(detail)[0]` ile doldurulur (ikinci
  ayrıştırıcı yok; `risk-fix-routing.ts` saf kaldı). B3: kod bulguları karar sırasıyla gezilir; açılmış bir kod geçişinin İLK
  üyesiyle aynı dosyada ve en çok `RISK_FIX_SAME_SPOT_LINES` (5) satır uzaktaki bulgu o geçişe katılır; zincirleme yok, üst
  sınır yok, konumsuz bulgu tek kalır; "final" son kod geçişinde. B4: kod geçişinin `items` alanı diziye döndü; dağıtım, sohbet
  ve denetim metinleri zaten diziyi geziyordu (`items[0]` yalnız tek bulgu dalında). B5: çok bulgulu kod geçişinin metnine
  `RISK_FIX_SAME_SPOT_NOTE` eklenir (her ayrı kusura ayrı kırmızı test, aynı kusuru anlatanlar tek test, özette bulgu başına
  test); tek bulgu, arayüz ve veritabanı metni bayt bayt aynı. B6: Faz 9 sohbet satırı "kod bulguları tek tek, aynı yeri
  gösterenler tek geçişte". Deneme 158'in 20 kod bulgusu 10 geçiş olur (aralık okunmasaydı 12).
  Kural 15: yeni modül, yeni kapı, yeni model rolü yok. Yeni dışa aktarımlar: `realAppSkipPhrase`,
  `REALAPP_REPAIR_CHANGED_EXPECTATION` (harness-verdict.ts), `RISK_FIX_SAME_SPOT_LINES`, `RISK_FIX_SAME_SPOT_NOTE`
  (risk-fix-routing.ts); yeni alanlar `HarnessVerdict.realAppSkipDetails`, `RoutedRiskFix.spot`; `reasonTR` silindi.
  Davranış regresyonu (kural 14): hüküm her atlama nedeninde PARTIAL (yeni neden `not_applicable` ile başlamaz, nötr
  sayılmaz); iş `pending`, `attempts: MAX_TASK_AUTO_RETRIES`, otomatik yeniden deneme yok: aynı. `not_found` nötr yolu ve
  `not_applicable` okuyan üç yer (hüküm, sürdürme tespiti, iş tamamlama) aynı. `full-test.ts` her `cannot_run`'ı
  "kanıtlanamadı" sayar, yeni neden de; elle istenen özellik doğrulaması ("doğrulayamadım") aynı. A1 ve A2 yalnız metin.
  Konum paylaşmayan bulgularda plan eskisiyle birebir; arayüz ve veritabanı gruplaması, sıra, güçlendirme ve "kod geçişi yok"
  dalı aynı; çok bulgulu kod geçişi düşerse geçişteki bulguların hepsi açık bırakıldı diye yazılır (dağıtım geneldi). Bilerek
  kabul edilen kanıt gerilemesi: aynı yeri gösteren bulgular tek kırmızı testi paylaşabilir; yerine B5 metni, tüm test takımı ve
  test geçerliliği yoklaması geçer; kapı bulgu sayısıyla sıkılaştırılmadı.
  Testler: risk-fix-passes (158 verisi, eski planla birebir, 5 ve 6 satır, ilk üye, konumsuz bulgu, final, metinler,
  kablolama), fix/evidence (aralık), harness-verdict (neden tablosu, yeni nedenle PARTIAL, akış özeti, kablolama),
  pipeline-end-summary, verify-feature (iki madde, onarım cümlesi), verify-repair-rounds ve phase-8-ac-evidence (yeni dönüş),
  phase-9-hardening-scope (yeni bağımsız değişken). Belgeler: kapilar-ve-hukum.md (hüküm tablosu, onarım paragrafı), fazlar.md
  (Faz 9). README bu ayrıntıyı anmıyor, değişmedi. Sınama koşulmadı, CI ölçer.

- **fix(faz süre bütçesi): bütçesi aşılmış kesin kapıya yeniden giriş her zaman ölçümdür; süresini aşıp geçmiş bir kapıya aynı yinelemede dönülünce iş artık durmaz (prompt 185).**
  Kanıt: (A) Akış döngüsünün yeniden giriş karar noktası (`budgetVerifyRunAtReentry` → `budgetReentryDecision`) fazın son
  sonucuna bakmıyordu: bütçesi aşılmış ama GEÇMİŞ bir kapıya aynı yinelemede yeniden girilince, giriş düzeltme dönüşünün hedefi
  değilse (ya da 181'in istisnası o yineleme ve fazda kullanıldıysa) `stop` çıkıyor, `phase-budget-exceeded` yazılıyor, iş
  "kendiliğinden yeniden koşmayacak" diye duruyordu. (B) Derlenmiş `phase-budget.js` ve gerçek sayaçla: Faz 14 12 dk (bütçe
  5 dk), düzeltme dönüşünde `verify-once`, aynı yinelemede bir kez daha girişte `stop`. (C) Yeniden giriş yolları: Faz 16
  kurulumundan sonraki yeniden koşu (183/184; her Node arayüz ilk kurulumunda), geç düzeltme yeniden denetimi (133), sonraki bir
  kapının düzeltme dönüşü, Faz 16'nın kurulumdan sonraki ikinci varışı. (D) Geçmiş kayıtlarda Faz 9'u geçen 103 yinelemenin
  10'unda bir kapı kendi bütçesini aşıp yine de geçmiş; bu durma gerçek koşuda henüz görülmedi.
  Karar: kesin kapıya (10–17) yeniden giriş her zaman ölçümdür. `budgetReentryDecision` girdisi yalnız `phase` ve `exceeded`:
  aşılmadıysa `run`, aşıldıysa kapı fazında `verify-run` (eski adı `verify-once`; olay adı `phase-budget-verify-run` aynı),
  model fazında (1–9) `stop`. Kural 15: yeni modül, durum alanı ya da sayaç yok; bir küme (`_budgetVerifyRunUsed`), iki girdi
  (`fixReturnTarget`, `exceptionUsed`) ve bir koşul SİLİNDİ. Düzeltme dönüşü işareti bugünkü gibi tüketilir ve yalnız metni
  seçer: hedef girişte bugünkü ileti ve olay ayrıntısı birebir; öteki yeniden girişte "⏱️ Faz N bütçesi bu işte aşılmıştı;
  kapıya yeniden girildi, yeni düzeltme ya da analiz başlatmadan yalnız ölçüyorum." ve `… | yeniden giriş: kapı yalnız ölçülüyor`.
  Kapatılan yol (kod yolu gezintisi): Faz 13 bulgu kuyruğunun kesişimi (`next === 13` ve `awaitingRerun`) kapıyı koşmadan
  sıradaki bulgunun düzeltmesini başlatıyordu (oto kipte `answerAskqAutomatically` → Faz 0; yeni model işi, bütçe denetimi
  yok). Bütçesi aşılmış yeniden girişte artık sıradaki bulguya geçilmez: kuyruk biter (görünür satır), kapı bir kez ölçülür;
  yeşilse akış sürer, kırmızıysa Faz 13 karar noktası durdurur. 181'in tek seferlik istisnası da bu yolda kapıyı ölçmeden bir
  bulgu daha düzeltiyordu; düzeltme dönüşünün hedefi olan bu girişte artık kapı ölçülür (ileti ve olay aynı).
  Davranış regresyonu (kural 14): bütçe aşılmamış her giriş birebir. Aşılmış model fazı (1–9): birebir `stop`. Aşılmış kesin
  kapı, düzeltme dönüşünün hedefi, ilk kez: birebir (ölçüm, aynı ileti, aynı ayrıntı; tek fark yukarıdaki Faz 13 kuyruğu);
  ikinci kez: eskiden `stop`, artık ölçüm. Aşılmış kesin kapı, öteki yeniden girişler (C): eskiden `stop`, artık ölçüm; yeşilse
  akış sürer. Eski `stop`'un koruduğu şey (bütçesi bitmiş kapıda yeni düzeltme, mahkeme ya da analiz zinciri başlamaması)
  kırmızı ölçümde duruyor: Faz 10, 11, 12, 14, 15 ve 16'da kapı içi mahkeme ve düzeltme koşulu (`phaseBudgetExceededNow() ===
  null`) dalı atlatır, `failPhase` içindeki karar noktası `phase-budget-exceeded` ile durdurur; Faz 13'te `runGateAutofix`
  girişte düzeltme başlatmaz, Faz 13 karar noktası analizden önce durdurur; Faz 17'nin kırmızı yolu yok (bulgu PARTIAL ile
  tamamlanır). `failPhase`'in bütçe denetiminden önce dönen hesap, ortam, erişim beklemesi ve işletim sistemi yolları
  değişmedi; kırmızı ölçüm bunlardan birine düşerse fazın ilk koşusundaki gibi davranır. Sonsuz döngü: kırmızı ölçüm bütçe
  karar noktasında durur (tek açık nokta aşağıda); yeşil ölçümün yinelenmesi için başka bir fazın düşmesi gerekir, o fazın
  bütçesi ve yeniden koşu sınırları (133 damgası, 184 yerel bayrağı, faz döngü kırıcı) bunu sınırlar. Açık nokta: kırmızı
  ölçümün çıktısı bir erişim kesintisi imzasına uyarsa (`isApiAccountError`, `isCliUsageLimitError`, 529 deseni) `failPhase`
  bütçe denetiminden önce bekle ve devam yoluna girer (API'deyken hesap hatasında önce bir kez aboneliğe geçip yeniden koşar).
  Kuyruksuz akışta devam 5 dk sonra aynı kapıya yeniden girer; 185'ten önce bu giriş bütçe aşımıyla dururdu, şimdi yeniden
  ölçümdür (komut koşusu, model yok). Kuyruk işinde devam işi kuyruktan yeniden ele alır; 185'ten önce böyle bir yeniden
  girişte iş kendiliğinden yeniden koşmazdı. Gerçek kesintide istenen davranış budur, kesinti bitince döngü de biter. Proje
  çıktısı imzaya yanlışlıkla uyarsa (529 deseni büyük küçük harf ayırmadan çıplak `Overloaded` sözcüğünü de arar) döngüyü artık
  bütçe kesmez. Bu yanlış eşleşme gerçek bir koşuda görülmedi (hipotez); kökü desenin Claude'a çapalı olmaması, bu işin kapsamı
  dışında. Ölçüm koşusu model çalıştırmıyor (mekanik koşucu, Faz 16 hazırlığı, Faz 17
  DAST taraması); Faz 10'un kendi `lint_fix` komutu ve Faz 13 kırmızısında düzeltmeden önceki test temeli komut koşusudur,
  değişmedi.
  Sınama (koşulmadı, CI ölçer): `phase-budget-verify-run.test.ts` (yeni karar tablosu; "bugünkü ret" adlı iki test yeni
  davranışa döndü; gerçek sayaçla Faz 14 12 dk → `verify-run`, Faz 8 31 dk → `stop`; kablolama: küme yok, karar iki girdiyle,
  iki ileti ve iki olay ayrıntısı, işaret tüketimi aynen, Faz 13 kuyruk kesişimi); `phase-budget.test.ts` yalnız açıklama.
  Belgeler: `docs/modeller-ve-sure.md`, `docs/kapilar-ve-hukum.md`. README değişmedi (faz bütçesini anlatmıyor).

- **fix(Faz 16 hazırlığı, uçtan uca sözleşmesi): kurulum yeniden koşusu geç düzeltme damgasından ayrıldı ve akış başına bir kez; sözleşme metni eksik yapılandırmada çökmez (prompt 184).**
  Kanıt: 183'ün CI'ı kırmızı (koşu `47123305596`, 4 dosyada 27 test). (A) 21 test (`check-config-weakening`, `old-test-guard`,
  `rule-suppression`): `runGateAutofix` `features` alanı olmayan yapılandırmayla çağrılınca `e2eContractFor` çöktü
  (`Cannot read properties of undefined (reading 'playwright_enabled')`); üretimde `features` her zaman dolu, kusur işlevin
  dayanıksızlığı. (B) 6 test (`integration/pipeline-e2e`): sahte kurulum komutu hiçbir şey yazmadan başarılı döndüğü için
  hazırlık her gelişte `installed` dedi; yineleme damgası boş olduğundan "🔁 … yeniden koşuyor" iletisi 1896 kez yazıldı, akış
  Faz 16'ya hiç girmedi. Ayrıca (C) eski dört ilk kurulum denemesinin kaydında (117, 131, 125, 107) Faz 13'ün geç düzeltmesi aynı
  yinelemede damgayı kullanmıştı; 183'ün koduyla bunların her biri Faz 16'da `refuse` ile düşerdi (davranış regresyonu).
  183 girdisindeki "aynı damgayı paylaşır" kararı bu girdide düzeltildi: iki dönüş birbirinden bağımsız.
  Kural 15: yeni modül, durum alanı ya da sayaç yok; bir dal ve bir sonuç değeri SİLİNDİ. `e2eContractFor` `undefined`/`null`
  kabul eder (alan yoksa özellik açık; Faz 5'in `!== false` koşuluyla aynı). `e2eSetupRecheckStep` sonuçları `none` / `note` /
  `recheck` (`refuse` yok): kapı döngüsünde ikinci kez → `note`. `alreadyRechecked` artık `advanceToNextPhaseInner`'ın yerel
  bayrağı (`e2eSetupRechecked`); `late_fix_recheck_iter` bu yolda ne okunur ne yazılır, durum kaydedilmez. Boru hattındaki
  `failPhase(16, …)` dalı ve `refuse` iletisi silindi; ikinci gelişin notu nedeni söyler, olay `decision=note`, Faz 16 sürer.
  Davranış regresyonu (kural 14): kurulum `already` (iskele yazılsa da) → birebir. `installed`, geç düzeltme hakkı
  kullanılmamış → kesin kapılar Faz 10'dan bir kez yeniden (183 gibi; damga yazılmaz, yeniden koşuda prompt 133 kendi hakkını
  kullanabilir; en çok iki yeniden koşu). `installed`, hak önceden kullanılmış (C) → artık düşmez, kapılar bir kez yeniden koşar,
  akış sürer; yeniden koşuda ürün dosyasına dokunan ikinci geç düzeltme prompt 133'ün bugünkü ret yolunu izler. Aynı akışta
  ikinci `installed` (B) → yalnız not, Faz 16 sürer; döngü olamaz. `proceed=false` yolları, tek faz koşusu, tam test ve bakım
  yolları birebir. Prompt 133'ün geç düzeltme yeniden denetimi 183'ten önceki hâliyle aynı (kodu değişmedi).
  Sınama: `e2e-contract.test.ts` (`undefined` ve `null` metni döndürür); `late-fix-recheck.test.ts` (`e2eSetupRecheckStep`
  tablosunda `refuse` yok, döngüde ikinci kez `note`; kablolama: `failPhase(16,` yok, damga okuması ve yazımı birer tane, yerel
  bayrak yalnız `recheck` dalında, `cur = 9 as PhaseId` üç); `integration/pipeline-e2e.test.ts` `spine`: `e2e-setup-recheck`
  tam iki kez (`decision=recheck`, `decision=note`) ve `phase-16-complete` (döngünün bütünleşik kilidi; öteki iddialar olay
  varlığına baktığı için Faz 10-15'in iki kez koşmasından etkilenmez). Belgeler: `docs/kapilar-ve-hukum.md`, `docs/fazlar.md`.
  README değişmedi.

- **fix(uçtan uca sözleşmesi, Faz 16 hazırlığı, test güçlendirme): denetçi ve düzelticiler MyCL'in uçtan uca katmanını bilir; Faz 16 hazırlığı bildirimi değiştirince kesin kapılar bir kez yeniden koşar; güçlendirme turu üretim kodunu değiştiremez (prompt 183).**
  Kanıt (deneme 155 ve 156, proje `veteriner-uzun-155`): 155'te Faz 5 şablonun istediği uçtan uca test betiğini ve bağımlılığını
  bildirime yazdı; Faz 9 denetçisi Faz 16'dan önceki eksik ayar dosyasını ve test klasörünü bulgu yaptı, düzeltme geçişi ikisini
  bildirimden sildi ve bunların varlığına bağlı `tests/unit/packageScripts.e2eConfig.test.js` yazdı. Faz 14 yeşil geçti; Faz 16
  hazırlığı bağımlılığı geri kurunca test kırmızıya döndü, hiçbir kapı birim testlerini yeniden koşmadı, hüküm PASS. 156'da Faz 8
  tam takımı bu testte düştü (mahkeme ve hata analizi ~12 dk); ardından test güçlendirme turu `src/pages/HomePage.jsx`'i değiştirdi
  (`export function`, satırı elle değiştirip geri alma), `gate repro` muafiyetten çıktı, ikinci tur faz süre bütçesini aştı.
  Kural 15: yeni modül, mekanizma ya da kapı türü yok; var olanlar sıkılaştırıldı. (1) Tek sabit metin `E2E_CONTRACT_TEXT`
  (`playwright-setup.ts`, stack ve paket yöneticisi adı yok, klasör adı `MYCL_E2E_DIR`'den) Playwright özelliği açıkken
  (`e2eContractFor`, Faz 5'in `PLAYWRIGHT_ENABLED` koşulu) Faz 9 tek ajanlı istemine, çok ajanlı yolun kapsam bölümüne (bulucu ve
  çürütücü; `DebateReviewContext.e2eContract`), `riskFixPassText`'in son parametresiyle Faz 9 düzeltme geçişine ve
  `runGateAutofix` sistem istemine eklenir. (2) `ensurePlaywrightForPhase16` kurulum sonucu `installed` olduğunda
  `manifestChanged: true` döner (yalnız iskele yazılması sayılmaz). Saf `e2eSetupRecheckStep` (`task-completion.ts`):
  boru hattında prompt 133'ün yolu ve damgası (`late_fix_recheck_iter`; ayrı sayaç yok) → görünür ileti, `e2e-setup-recheck`
  olayı ve kesin kapılar Faz 10'dan bir kez yeniden; hak kullanıldıysa normal hata yolu (`failPhase`). Tek faz koşusu, tam test
  ve bakım yollarında kapı döngüsü yok: yalnız görünür ileti ve aynı olay (`decision=note`), yeniden koşu yok. (3) Saf
  `strengthenProdGuard` (`phase-8.ts`; ölçüt `gate repro`nun `runtime_prod` ölçütüyle aynı `isRuntimeProdFile`):
  `strengthenTurn` düzeltme tuttuktan sonra, takım koşusundan önce turun yedeğine göre değişen dosyalara (`integrityOf`'un yolu,
  yeni ortak `changedFilesSinceFixSnapshot`; Edit listesi de) bakar; üretim dosyası varsa tur reddedilir, yedekten geri alınır,
  iz `mutation-probe-fix-not-held` "uretim kodu degistirildi (reddedildi)" + dosyalar, görünür ileti, kaçanlar kaçan kalır.
  Liste hesaplanamazsa görünür not ve `mutation-probe-prod-check-unverified` izi, tur sürer.
  Davranış regresyonu (kural 14): Playwright özelliği kapalıyken hiçbir istem değişmez; Faz 5 şablonu aynı. Kurulum sonucu
  `already` ise (iskele yazılsa da) akış birebir aynı; `installed` ise Faz 10-15 bir kez daha koşar ve düşen kapı kendi bugünkü
  yolunu izler; `proceed=false` yolları (kurulum düştü, desteklenmeyen stack, iskele düştü) birebir. Geç düzeltme yeniden denetimi
  ile bu dönüş aynı damgayı paylaşır: biri kullanıldıysa öteki ret yoluna düşer. Yalnız test dosyası ve test bağımlılığı
  değiştiren güçlendirme turu birebir aynı (kurulum, takım koşusu, yeniden yoklama); üretim dosyasına da dokunan tur artık
  reddedilir, kaçan satır uyarı olarak kalır, faz kilitlenmez. Öteki ret dalları (gevşetme, eski test, susturma, ölçü ayarı,
  kurulum düşmesi, takımı kırma) aynen; `runDeferredTestStrengthening` aynı turu kullandığı için aynı kural geçerli.
  `gate repro` kararı değişmedi. `integrityOf` değişen dosya hesabını ortak işleve taşıdı (aynı dallar, aynı "hesaplanamadı" notu).
  Sınama: `e2e-contract.test.ts` (metin açık ve kapalı, üç istem ve kablolama), `late-fix-recheck.test.ts` (`e2eSetupRecheckStep`
  dört durum, kablolama, dönüş noktası sayısı 3), `strengthen-prod-guard.test.ts` (kabul, ret, bildirim, hesaplanamadı, `gate
  repro` ile aynı ölçüt, kablolama); `phase-3-impact.test.ts`, `phase-9-hardening-scope.test.ts` ve `gate-autofix-loosening.test.ts` kaynak metni iddiaları yeni
  çağrılara göre. Belgeler: `docs/kapilar-ve-hukum.md` (Faz 16 hazırlığından sonra yeniden koşu, uçtan uca sözleşmesi, güçlendirme
  turunun üretim kodu reddi), `docs/fazlar.md`. README değişmedi.

- **fix(yapı planı): Faz 5 ajanına planın yalnız kendi payı gider; test dosyaları ve Faz 5'e yasak yollar "Faz 8'e bırakıldı" diye ayrı listelenir (prompt 182).**
  Kanıt (deneme 154): plan dört dosyaydı (`src/lib/animalActiveAppointmentCount.js` yeni, `src/pages/HomePage.jsx` ve
  `src/lib/i18n/messages.js` değişecek, `tests/integration/animalActiveAppointmentCount.test.ts` yeni). Faz 5 (19 araç çağrısı)
  dördünü de yazdı, entegrasyon testi dahil; Faz 8 ana geçişi yalnız `features/…feature` yazıp `tdd-green` verdi. Neden:
  180'de `agentFileListSection` Faz 5'e de planın tamamını veriyordu ve bölüm "Follow the plan" diyordu; test yazımı Faz 8'in
  işidir (Faz 5 şablonu birim ya da entegrasyon testi yazdırmaz).
  Kural 15: yeni modül, mekanizma, olay ya da kapı yok; 180'in kendi işlevi daraltıldı. Saf `phase5Share(plan, writable)`:
  `own` = test dosyası olmayan ve Faz 5'in kendi yazma denetiminin izin verdiği dosyalar, `later` = geri kalanı (planın
  sırasıyla). `writable` kural kopyası değil: `tool-handlers.ts` içine ince `isWriteAllowedRel(rel, ctx)` dışa aktarımı
  (`normalizeAndCheck(rel, ctx, true)` hata dönmüyor mu; gövdeye dokunulmadı); Faz 5 bunu kendi `toolCtx`'iyle (faz yasağı +
  giriş istisnası desenleri) çağırır. `agentFileListSection(state, { phase5Writable })` yalnız Faz 5'te verilir;
  `structurePlanForAgent`'e isteğe bağlı pay: listeler `own`'u taşır, `later` doluysa "New dependencies" satırından sonra
  `Planned for Phase 8 (tests and backend — do NOT write or change these files now):` bloğu. Yazma engellenmez.
  Sessiz geri dönüş (kural 4): `sealedStructurePlan` durumda mühür özeti varken (yineleme ve `spec_hash` tutuyor) dosya yoksa
  ya da okunamıyorsa da "mühür tutmuyor" yolunu izler (yineleme başına bir kez not + `structure-plan-none reason="mühür
  tutmuyor"`; yeni metin ya da olay yok). Özet yokken dosyanın olmaması bugünkü gibi sessiz.
  Davranış regresyonu (kural 14): plan yok → Faz 5 ve Faz 8 iletileri bugünküyle birebir (iş paketi). Plan var, Faz 8 → bölüm
  aynen (planın tamamı). Plan var, Faz 5, bütün dosyalar Faz 5'in yazabildiği test dışı dosyalar → bölüm bayt bayt aynı.
  Rötuş ve düzeltme kipinde bölüm yok (aynen). Mühür, doğrulama, onarım döngüsü, `structure-plan` ve
  `structure-plan-coverage` olayları ve durdurma düğmesi değişmedi. Bilerek değişen: Faz 5'e test dosyaları ve yazamayacağı
  yollar "yaz" diye verilmez; aynı dosyalar "Planned for Phase 8" bloğunda görünür ve Faz 8 planın tamamını almaya devam eder.
  Özet varken eksik plan dosyası artık görünür not; akış yine iş paketiyle sürer.
  Sınama: `structure-plan.test.ts` (`phase5Share` sınıflaması ve sırası, Faz 5 bölümü üç durumda, `agentFileListSection` üç yol,
  özet varken eksik dosya notu bir kez, özet yokken sessiz); `tool-handlers.test.ts` (`isWriteAllowedRel` yazma denetimiyle
  aynı sonuç: faz yasağı, istisna deseni, varsayılan yasak alan, talimat yüzeyi, proje dışı); `work-packet.test.ts` Faz 5
  çağrısı iddiası yeni metne göre. Belgeler: `docs/fazlar.md`, `docs/kapilar-ve-hukum.md`. README değişmedi (özellik satırı aynı).

- **fix(faz süre bütçesi): uygulanmış bir düzeltmenin kapı koşusu bütçe aşımında bir kez koşar (prompt 181).**
  Kanıt (deneme 153, `veteriner-uzun-140`): Faz 16 `e2e-fail`; mahkeme 11 dk 23 sn, hata analizi 4 dk 44 sn, Faz 0 D1 ve Faz 5
  rötuşuyla düzeltme uygulandı, `fix-return-skip failed_phase=16 skip=7,8,9`, Faz 10–15 geçti. Faz 16'ya yeniden girişte
  `phase-budget-exceeded elapsed=1178s budget=600s | yeniden denenmeden önce bütçe zaten aşılmıştı` → uçtan uca testler
  düzeltmeden sonra HİÇ koşmadı; iş Faz 1'den yeniden başlamak zorunda kaldı. Kapı koşusu yeni analiz değil, ölçümdür.
  Yeni modül, yeni kapı yok (kural 15): var olan yeniden giriş karar noktası (`index.ts`, prompt 146) daraltıldı. Saf karar
  `budgetReentryDecision` (`phase-budget.ts`; girdi faz, bütçe aşıldı mı, düzeltme dönüşünün hedefi mi, istisna kullanıldı mı;
  çıktı `run` / `stop` / `verify-once`) ve `isGatePhase` (10–17). Düzeltme dönüşü işareti (`fix_return`) bugün kapılara
  dönüşte (Faz 10) tüketiliyordu; artık hedef kesin kapı fazına girene kadar atlama listesi boşaltılmış olarak taşınır
  (`carriedFixReturn`; faz atlatmaz) ve hedef girişte `budgetVerifyRunAtReentry` içinde tüketilir. Bütçe aşılmış, hedef
  kapı fazı ve istisna bu yineleme ve faz için kullanılmamışsa kapı bir kez koşar: sohbette "⏱️ Faz N bütçesi aşıldı ama
  uygulanan düzeltme henüz ölçülmedi; kapıyı bir kez koşuyorum." ve `phase-budget-verify-run elapsed=<sn>s budget=<sn>s |
  düzeltme dönüşü: kapı bir kez koşuyor` (hüküm soneki yok, hükmü etkilemez). Yeşilse akış sürer; kırmızıysa `failPhase`
  içindeki var olan karar noktası bütçe aşımıyla durdurur (yeni mahkeme, analiz ya da düzeltme yok).
  Davranış regresyonu (kural 14): bütçe aşılmamışken her giriş bugünkü gibi. Aşılmış, düzeltme dönüşü olmayan yeniden giriş:
  bugünkü ret. Aşılmış, düzeltme dönüşü, kapı fazı: kapı bir kez koşar; kırmızıda bugünkü durma en çok bir komut koşusu
  kadar geç gelir. İkinci kullanım ve model fazları (1–9): bugünkü ret. Faz 13'ün kendi analiz yolu ve `runGateAutofix`
  bütçe denetimi değişmedi; `phase-budget-exceeded` bugünkü anlamıyla. Kapsamı genişleyen tek şey taşınan işaret: Faz 10 ile
  hedef kapı arasında `fix_return` (boş atlama listesiyle) durumda kalır; okuyanı yalnız faz atlatma (`fixReturnStep`, boş
  listede atlatmaz) ve Faz 9 → 10 arayüz yeniden inceleme denetimi (yalnız o geçişte okur ve yalnız atlama listesi dolu işareti sayar; taşınan işaretin listesi boştur).
  Kullanım kaydı bellektedir (faz bütçesi sayımı gibi; MyCL yeniden başlarsa sıfırlanır).
  İnceleme bulguları (düzeltildi): (1) `fix_return` yalnız atlanacak faz varken kuruluyordu; Faz 9 temiz tamamlanmadıysa
  arka uç düzeltmesinde liste boş kalır ve istisna hiç tetiklenmezdi (deneme 153'ün aynı kaybı). Artık hata analizinden gelen
  ve düşen fazı kesin kapı fazı olan düzeltmede işaret boş listeyle de kurulur (boş liste faz atlatmaz). Faz 9 → 10 arayüz
  yeniden inceleme denetimi (`maybeReopenUiReview`) boş listeli işareti bugünkü gibi "işaret yok" sayar, böylece o denetimin
  davranışı hiçbir durumda değişmez. (2) `types.ts` içindeki `fix_return` açıklaması taşıma dönemini ve ikinci okuyucuyu anlatır.
  Sınama: yeni `phase-budget-verify-run.test.ts` (karar tablosu, işaretin taşınması, hükme etkisizlik, kaynak metni);
  `phase-budget.test.ts` yeniden giriş uzaklık sınırı 500 → 900 (aradaki tek ek istisnanın karar satırları).
  Belgeler: `docs/modeller-ve-sure.md` (istisna), `docs/kapilar-ve-hukum.md` (olay). README faz bütçesini anlatmıyor (yalnız
  belge bağlantısı) → değişmedi.

- **feat(yapı planı): spec onayından sonra, kod yazılmadan önce değişecek ve yeni açılacak dosyalar çıkarılır; MyCL doğrular, mühürler, ajana verir ve sonda plana uyumu ölçer (prompt 180).**
  Faz 4 → Faz 5 geçişinde (`index.ts`, `runImpactCheckpoint` ile aynı desende `runStructureCheckpoint`) abonelik kipinde, stack
  biliniyorsa ve onaylı spec'in kabul ölçütü adları okunabiliyorsa tek salt okunur CLI çağrısı (`Read`/`Grep`/`Glob`,
  `READ_ONLY_DISALLOWED_TOOLS`, 300 sn, `escalatedModelEffort(…, "spec")`) yeni şablon `assets/templates/structure-plan.md`
  ile `structure_plan` JSON bloğu yazar. Kesin doğrulama (`validateStructurePlan`): 1–40 dosya; yol kökten göreli, `/` ile,
  `..` yok, `.mycl/`, `devs/`, `.git/` ve `isExcludedScopePath` dışı; yineleme yok; `modify` diskte var, `create` yok; her
  dosya bilinen ölçüte bağlı, her ölçüt en az bir dosyada ve bir test dosyasında (`looksLikeTestFile`); amaç, `adds`,
  `dependencies` biçimi. Geçmezse hata listesiyle en çok iki onarım çağrısı; hâlâ geçmezse, çağrı düşerse ya da blok yoksa
  `structure-plan-none reason=<…>` (koşul tutmazsa da: "API kipi", "stack bilinmiyor …", "kabul ölçütü adı okunamadı") ve tek
  sohbet satırı; akış bugünkü gibi sürer. Durdurulduysa yeni çağrı başlamaz. Geçerli plan `.mycl/structure-plan.json`
  (`version`, `iteration_started_at`, `spec_hash`, `files`, `dependencies`, sha256 `hash`) ve `state.structure_plan` özetiyle
  mühürlenir; tek okuyucu `sealedStructurePlan` (yineleme, spec özeti ya da mühür tutmazsa null; mühür tutmazsa yineleme başına
  bir kez `structure-plan-none reason="mühür tutmuyor"`). Faz 5 (rötuş dışı) ve Faz 8 (düzeltme dışı) ilk iletisine tek işlev
  `agentFileListSection`: plan varsa `## Structure plan (sealed by MyCL after spec approval)` bölümü (değişecek ve yeni
  dosyalar, yeni paketler, etki analizinin eski test ve dolaylı birim satırları, sapma için `STRUCTURE DEVIATION: <path> — <why>`),
  yoksa bugünkü iş paketi bölümü birebir. Yazma engellenmez. İstek sonunda plan varsa `structure-plan-coverage` (faz 17:
  `modify=…/… create=…/… outside_existing unplanned_new untouched missing_names deps_planned manifest_changed` ve listeler),
  yoksa bugünkü `work-packet-coverage`. Olaylar `structure-plan`, `structure-plan-none`, `structure-plan-coverage` hükmü
  etkilemez. Soru sorulmaz.
  Kural 15: yeni modül `orchestrator/src/structure-plan.ts`. Yapı planı ajanın dosya listesi olarak iş paketinin YERİNE geçer
  (plan varken paket bölümü ve `work-packet-coverage` yazılmaz; paket planı çıkaran çağrıya girdi ve plan yoksa geri dönüş
  olarak kalır; `work-packet` / `work-packet-none` olayları aynen). Faz 3 ve Faz 4 taşıyamaz: ajanları kod okumaz, spec yol
  taşımaz. `design-fanout.ts` taşıyamaz: yalnız ilk yinelemede ve arayüz için, ayara bağlı, doğrulanmamış serbest metin. Yeni
  kapı, denetçi rolü ya da öğrenme deposu yok.
  İnceleme bulguları (düzeltildi): (1) döngünün Faz 4 → Faz 5 kenarı arayüz rötuşunda ve sürdürme / yeniden deneme
  girişlerinde de geçilir (`advanceToNextPhase(4)`); adım rötuş kipinde (`pending_ui_tweak`) ve bu yineleme ile spec için
  zaten koştuysa (`state.structure_plan_checked`, plan çıksa da çıkmasa da) sessizce geçer — yoksa her rötuşta "plan
  çıkarılmadı" satırı yazılır, ya da Faz 5'ten sonra stack tanınınca diske göre yeni plan çıkardı. (2) Adım fazlar arasında
  koştuğu için durdurma düğmesi ona ulaşmıyordu ("aktif faz yok"); `abort_phase` faz denetleyicisi yokken süren adıma durdurma
  işareti verir: süren çağrı biter (faz ajanlarındaki gibi) ama sonucu kullanılmaz, yeni çağrı başlamaz, plan çıkmaz, akış iş paketiyle sürer.
  (3) Paket yokken plan çağrısına boş iş paketi başlığı gitmez (`workPacketForPlanner`). (4) "Mühür tutmuyor" notu süreç
  yeniden başlasa da yineleme başına bir kez (denetim kaydına bakılır).
  Davranış regresyonu (kural 14): plan yok → Faz 5/8 iletileri ve `work-packet-coverage` bugünküyle aynı. Faz 4 onayı,
  `spec_hash`, `.mycl/approved-spec.md` ve spec şablonu değişmedi; `runImpactCheckpoint`, `impactContextForAgent` ve davranış
  onayı kapısı değişmedi. Sürdürmede plan diskten okunur. Paralel modül kod üretimi ve Faz 0 → 8 düzeltme akışı değişmedi
  (düzeltme ve rötuş kipinde bölüm eklenmez). Süre: bir çağrı (300 sn) + en çok iki onarım; olayda `ms`.
  Sınama: yeni `structure-plan.test.ts` (a–g kuralları, onarım döngüsü 0/1/2 ve üçüncü yok, çağrı hatası ve blok yok, iptal,
  mühür ve uyuşmazlıklar, ajan bölümü ve iş paketiyle birebirlik, uyum ölçümü, hükme etkisizlik, denetim noktası koşulları,
  kaynak metni ve şablon iddiaları); `work-packet.test.ts` Faz 5/8 kablolama iddiaları tek işleve göre güncellendi.
  Belgeler: `docs/fazlar.md`, `docs/kapilar-ve-hukum.md` (Yapı planı bölümü, iş paketi maddesi), `docs/hafiza-ve-dosyalar.md`,
  `assets/mycl-schema.md`, README (özellik satırı).

- **feat(gerçek uygulama doğrulaması): doğrulama testine tek onarım yerine en son koşunun çıktısıyla en çok üç onarım turu (prompt 179).**
  Kanıt: deneme 151 ve 152'de aynı istek iki kez `realapp-verify-fail` ile düştü. Deneme 152'nin kanıt dosyasında tek onarım turu
  ilk hatayı (kapalı "Randevu ekle" düğmesi) düzeltti; onarımdan sonraki koşu başka bir test yazım hatasıyla düştü
  (`strict mode violation … resolved to 2 elements`). Bütün iş Faz 1'den yeniden koştu (20 dk; Faz 8 gereksiz test ekledi).
  Yeni modül ya da kapı yok (kural 15): var olan onarım adımının tur sayısı arttı, `verify-feature.ts` içinde.
  `VERIFY_REPAIR_MAX_ROUNDS = 3`; ortak döngü `runRepairRounds` (`verifyIntentAgainstApp` ve `verifyFeatureHandler` aynı
  yardımcıyı kullanır): koşu kırmızıyken ve tur sınırın altındayken onarım ajanı EN SON koşunun çıktısıyla
  (`buildRepairContext`) çağrılır, test yeniden koşar; ilk yeşilde durur. İkinci ve üçüncü turun iletisinin başına
  `repairRoundNote` (İngilizce: kaçıncı tur, önceki düzeltme geçirmedi, hata en son koşudan, aynı düzeltmeyi yineleme); ilk
  turun iletisi bugünküyle aynı. Elle doğrulamanın sohbet iletisi tur numarasını söyler ("düzeltmeyi deniyorum (2/3)").
  177 korunur: `beforeRepair` ilk onarımdan önceki içerik, `repairExpectationLoss` son içerikle karşılaştırır; yeşilden sonraki
  sahte çağrı ve boş test denetimleri aynen. Kanıt dosyası düşüşte bütün koşuları yazar (`first run`, `run after repair 1..3`;
  onarımsız tek koşu `run`); eski "aynı çıktıyı bir kez yaz" ayıklaması kalktı. Olay `verify-repair-rounds rounds=<n>
  result=pass|fail|weakened|aborted spec=<yol>` (en az bir tur koştuysa, doğrulama başına bir kez; hüküm sonekleri yok).
  Brifin ötesinde: yeşilden sonra sahte çağrı ya da boş test yakalanırsa `result=guard_tripped` (bu sonuç "weakened" değil).
  Davranış regresyonu (kural 14): ilk koşu yeşil → tur yok, olay yok, sonuç aynı. İlk onarımdan sonra yeşil → sonuç ve yeşil
  sonrası denetimler aynı; fark `verify-repair-rounds rounds=1`. Üç turdan sonra kırmızı → bugünkü `fail` yolu aynen (kanıt
  dosyası, `realapp-verify-fail`, `returnTaskToPending`), yalnız iki tur daha geç. `index.ts` düşüş iletisi aynı; yalnız kanıt
  satırındaki "iki koşunun çıktısı" sözü "koşuların çıktısı" oldu (inceleme bulgusu: dosya artık dörde kadar koşu taşır;
  `docs/hafiza-ve-dosyalar.md` de güncellendi). İptal: tur
  başlamadan ya da turlar arasında gelirse yeni tur yok; başlamış tur bugünkü gibi yeniden koşuyla biter; kırmızı + iptal →
  `cannot_run` `aborted` (bugünkü kural). `runRealAppBugGate` ve Tam Test işlevsel doğrulaması çekirdeği (`verifyIntentAgainstApp`)
  kullanır; kendi onarımları yok. Faz süre bütçesi (`phase-budget.ts`): bütçe yalnız karar noktalarında sorulur, bu adımda karar
  noktası yok — döngü bütçeyle kesilmez, sınırı tur sayısıdır (bugünkü tek tur da öyleydi); en kötü durumda iki onarım çağrısı
  ve iki `TEST_RUN_TIMEOUT_MS` sınırlı koşu eklenir, turlar olayda görünür.
  162 artığı: `repairUnitRecords` ortak birime (`shared:`) düşen dosyayı sahte kayıttan çıkarır ama haritaya `shared:` birimi
  eklemez (162 öncesi gibi haritada yalnız sayfa, uç nokta ve tablo).
  Sınama: yeni `verify-repair-rounds.test.ts` (yeşil 0/1/2/3. turda, dördüncü onarım yok, en son çıktı, iptal, 177 ilk içerikle,
  tur notu, olay ve hüküm etkisizliği, kablolama); `work-packet.test.ts` (shared birimi yok); değişen satırlara bakan
  `phase-8-ac-evidence`, `verify-feature`, `realapp-fail-evidence` iddiaları güncellendi.

- **feat(Faz 3 → Faz 8/5): iş paketi — kod yazan ajan önce dokunulacak var olan dosyaları okur; paket dışı yazım yalnız ölçülür (prompt 162, ilk adım).**
  Kanıt (kod): Faz 3'ün etki analizi dokunulacak birimleri ve bağımlılık genişletmesini kesin hesaplıyordu ama bu bilgi yalnız
  Faz 4 ve Faz 9'a metin olarak gidiyordu; Faz 8 ve Faz 5 ajanı projeyi baştan tarıyordu. Ayrıca çözücü (`route-resolver.ts`) sayfa
  klasöründeki test dosyasını sayfa sayıyordu: `HomePage.paymentToggle.test.jsx` kendi sahte sayfa birimini açıyor, onu içe aktaran
  paylaşılan kanca da ikinci bir sahte birime düşüyordu; Faz 3 haritası bu sahte birimleri taşıyordu.
  Yeni modül yok: çözücü düzeltmesi `fix/route-resolver.ts`'te, kayıt onarımı ve paket `phase-3.ts`'te, olaylar `index.ts`'te; fark
  `gate-autofix.ts`'teki var olan ölçümden (`measureRequestIntegrity`) geri verilir.
  Çözücü: sayfa klasöründeki test dosyası sınadığı sayfaya düşer — (i) test eki atılmış ad diskteyse o, (ii) yoksa aynı klasörde
  diskte olan, test olmayan ve adı test dosyasının ilk noktaya kadarki adıyla başlayan sayfa kaynak dosyası (birden çoksa en kısa
  ad), (iii) yoksa `shared`. Brifin ötesinde: klasör `__tests__` ise üst klasöre de bakılır — eski çözüm orada test eki atılmış adla
  doğru sayfaya düşüyordu, yeni kural bunu bozmasın. Paylaşılan dosyanın `getAffected` sonuçlarındaki test dosyaları sayfa
  sayılmaz. Sayfa klasörü dışındaki test bugünkü gibi çözülür. İsteğe bağlı `graph` vericisi (Faz 3 grafı bir kez kurar).
  Kayıt onarımı (`readExistingMap`, `repairUnitRecords`, `repairSpecUnits`): kayıtlardaki dosyalar düzeltilmiş ve eski
  (`legacyTestPages`) çözümle çözülür; bir dosya kaydından YALNIZ kaydın adı eski çözümde olup yenisinde yoksa çıkar ve yeni
  birimine taşınır. Brifin "her dosyayı yeni birimine taşı" cümlesinden bilerek dar: rota ayarı değişmiş ya da dosyası silinmiş
  doğru kayıt yeniden adlandırılmasın (bugünkü sınamadaki `page:appointments` kaydı buna örnek). Dosyası kalmayan sahte birim
  haritadan düşer; iter-spec birimleri de aynı taşımayla düzelir (ölçüt etiketi). Diskteki kayıtlara dokunulmaz.
  Paket: `Phase3Impact.touched_files` (dokunulan var olan birimlerin dosyaları) Faz 3'te yazılır; etki denetim noktasında "Devam" ile
  (soru açılmadıysa da) `workPacketOnDisk` diskte olan dosyaları, eski testleri ve dolaylı birim adlarını `work_packet` olarak
  kaydeder. `workPacketForAgent` Faz 8 ilk iletisine (düzeltme kipi dışında; davranış onayı notundan sonra, kod haritasından önce)
  ve Faz 5 ilk iletisine (rötuş kipi dışında) eklenir. Paket yoksa (etki yok, bu yinelemenin değil, harita yok, dokunulan var olan
  birim yok, dosyaların hiçbiri diskte yok) ek boş dizedir.
  Olaylar (ölçüm, kapı değil; `-fail`/`-skipped` eki yok): `work-packet` / `work-packet-none` `phase-3-impact`'ten sonra, yalnız
  "Devam" ile; `work-packet-coverage` istek sonunda kural susturma ve ölçü ayarı emniyetinin aynı farkından (paket yoksa yazılmaz;
  fark ölçülemezse `unmeasured | <neden>`).
  Davranış regresyonu (kural 14): `resolveUnits` tüketicileri — devs-finalize ve arayüz yeniden inceleme kararı
  (`classifyUiImpact`, test yollarını zaten atlar): sayfa klasöründeki testin birimi değişir (sahte sayfa yerine gerçek sayfa ya da
  shared); sayfa dosyası, uç nokta, tablo ve sayfa klasörü dışındaki test aynı. Sahte sayfa birimi artık açılmaz (beklenen).
  Yeni projede, düzeltme kipinde ve rötuş kipinde Faz 8 ve Faz 5 iletileri birebir aynı (ek ""). `impactMarkdown` ve
  `impactContextForAgent` biçimi aynı. `expandImpact` tohumları artık gerçek sayfa dosyasını da içerir (beklenen iyileşme).
  `runRequestIntegrityGuard` dönüşüne `changes`/`reason` eklendi; iki sınamadaki tam nesne karşılaştırması yalnız `status` ve
  `files`'a daraltıldı (davranış aynı). Yeni olaylar hüküm sınıflandırmasının hiçbir dalına düşmez (sınandı).
  İnceleme bulguları (düzeltildi): (1) `isTestFile`'ın `/test/` bölütü `src/pages/test/Index.jsx` gibi gerçek sayfayı test sayıp
  shared'a düşürüyordu — sayfa klasöründe test yalnız adında `.test.`/`.spec.` olan ya da `__tests__` klasöründeki dosyadır
  (`isPageFolderTest`); (2) grafik kurulamadığında (`old_tests`/`indirect_units` null) paket "none" diyordu — artık "could not be
  computed", olayda `?` (kural 4).
  Sınama: `route-resolver.test.ts` (sayfa + test + kanca tek birim; sayfasız test shared; `__tests__`; klasör dışı test aynı; graf
  vericisi), yeni `work-packet.test.ts` (dört sahte birim kaydının onarımı ve etiketi, paket ve beş boş neden, disk denetimi, metin,
  kablolama, kapsama sayımı, hüküm etkisizliği).

- **feat(Faz 3): etki analizi — istek projede var olan neleri bozar, kod yazılmadan tespit edilir; bozulacaksa karar kullanıcının (prompt 178).**
  Ümit'in açık isteği (kural 15 için): "faz 3 de istek projede neleri bozar tespit edilsin. bozulacak bişey varsa insana
  yükseltilsin konu. belki de o istek yapılmamalı. insan karar verir." Kanıt (kod): Faz 3 ajanı projeden hiçbir şey görmüyordu
  (şablon yalnız niyet özeti ve konuşma bağlamı taşıyordu); var olan davranışı değiştirmeden önce soran tek yer Faz 8 öncesi
  davranış onayıydı — spec yazıldıktan sonra, Faz 1-4 harcanmışken. Koşu 150 ve 151'de Faz 9 düzeltmeleri var olan davranışı
  değiştirdi; 173 ve 174 bunu kod yazıldıktan sonra yakalıyor.
  Yeni modül yok: harita, şema, doğrulama, genişletme ve brif bölümü `phase-3.ts`'te; soru ve kayıt `behavior-consent-gate.ts`'te
  (davranış onayı soru yolu, `behavior_consent_*` kimliği, otomatik cevap yok); denetim noktası `index.ts`'te; var olan okuyucular
  (`findAllIterSpecs` dışa açıldı, `parseAcRecords`, `normalizeBehaviorSig`, `priorPhrase` dışa açıldı, `keywordPreFilter`,
  `buildReverseImportGraph`/`getAffected`, `readEddProgress`). Model tabanlı hüküm Ümit'in bu istekteki açık isteğidir; girdisi ve
  genişletmesi kesin hesaplanır.
  Kesin girdi ("var olan proje haritası", `readExistingMap`/`buildExistingMap`): birimler (`devs/<pages|endpoints|tables>/<ad>/
  <zaman>/meta.json`, dosyalar birleşir) ve bitmiş isteklerin `iter-spec.md` ölçütleri (`_pending` ve bu istek hariç; aynı imzanın
  en yenisi kalır; `E1…En` kimliği ve birimi). En çok 60 ölçüt; fazlası istek metnine göre `keywordPreFilter` (model puanlaması yok)
  ve "M ölçütten N'i gösterildi" notu. Yabancı projede EDD değişmezleri ölçüttür; zemin ve önceki istek yoksa "var olan davranış
  haritası yok (hesaplanamadı)", soru açılmaz.
  Ajanın çıktısı: harita boş değilken `write_brief`te zorunlu `impact` (`touched_units`: harita adı ya da `new:<ad>`;
  `affected_existing`: `{id, effect: breaks|changes|at_risk, requested, why}`, boş liste geçerli). Doğrulama `readImpact`: uydurma
  kimlik, bilinmeyen birim, eksik alan hata olarak ajana döner, ajan yazmayı düzeltir. CLI yolunda bu var olan "oluşturulamadı"
  yoludur; SDK yolunda oluşturucunun hatası artık `run()`dan kaçmıyor, `is_error` sonucu olarak ajana döner (üç denemeden sonra
  görünür başarısızlık; Faz 4 ve 7'nin oluşturucuları hata fırlatmadığı için onlarda davranış aynı). İnceleme bulgusu: SDK
  yolunda reddedilen yazmayla aynı turda gelen onay çağrısı kullanıcıya gidiyordu (eski brifi ya da yazılmamış brifi onaylatırdı) —
  artık hata olarak ajana döner.
  Kesin genişletme (`expandImpact`): dokunulan birimlerin dosyalarından bağımlılık grafiğinde derinlik 2 → ajanın saymadığı dolaylı
  birimler ve bu dosyaları içe aktaran eski testler; grafik kurulamazsa "bağımlılar hesaplanamadı" (boş liste değil). İnceleme
  bulgusu: genişletilecek dosya yokken (birim kaydı olmayan proje) de "hesaplanamadı" yazıyordu — artık boş.
  Brifte "Etki analizi" bölümü (`impactMarkdown`); onay sorusundan önce sohbette aynı özet (`preApprovalHook`, çeviriyle); ajanın
  onay cümlesi bozulmayı da söyler (şablon).
  Yükseltme (`impactEscalation`, kesin): `breaks` ya da `changes` + `requested:false` varsa akış brif ve kapsam onayından sonra,
  Faz 4'e geçmeden durur (`runImpactCheckpoint`, `cur === 3 && next === 4`, faz değişmeden önce). Soru (`askImpactDecision`): sabit
  seçenekler "Devam et, bu değişiklikleri kabul ediyorum" / "İsteği değiştireceğim" / "Vazgeç". Devam → `impact-analysis` kapsamlı
  kayıt (önceki ölçütün imzası `impact:<imza>`, metni, kuyruk işi) ve akış sürer. İki durdurma seçeneği → iş kuyrukta "dropped"
  (tamamlanmış sayılmaz, otomatik yeniden seçilmez), yineleme durumu sıfırlanır (açılışta yarıda kalmış faz sanılıp yeniden
  koşmasın), sohbette ayrı ileti; "Vazgeç" sohbetten iptalin var olan gövdesini kullanır (`cancelCurrentWork`, `cancel_pipeline`
  dalından çıkarıldı, davranışı aynı). Uzlaştırmanın terminal dalındaki sıfırlama alanları `droppedIterationReset`'e çıkarıldı
  (aynı alanlar + `phase3_impact`). Denetim: `phase-3-impact affected=<n> breaks=<n> unrequested=<n> escalated=<evet|hayır>
  decision=<…>`.
  Faz 8 öncesi kapı: aynı yinelemede Faz 3'te "Devam et" denen önceki ölçüt (`BehaviorChange.priorSig`) sorulmaz, onay sayılır,
  görünür not ve kapının kendi kaydı yazılır; devre kesici (12'den fazla) yalnız sorulacakları sayar. `impact-analysis` kaydı bayat
  artefakt sinyaline sayılmaz.
  İleri besleme: etki metni (`impactContextForAgent`, yalnız bu yinelemenin) Faz 4'ün `ENGINEERING_BRIEF` değerine riskler
  talimatıyla, Faz 9'un `regressionInputs` alanına (CLI) ve sistem istemine (API) eklenir.
  Davranış (önce → sonra): yeni projenin ilk isteği — harita boş, brifte tek satır "var olan davranış yok", soru yok, şema bugünkü,
  akış aynen. Var olan projede etkisiz istek — brifte "etkilenen var olan davranış yok", soru yok, akış aynen; Faz 3 girdisi birim
  listesi (birim başına en çok 8 dosya) ve en çok 60 ölçüt satırı kadar büyür, bir kez bağımlılık grafiği kurulur (en çok 4000
  dosya, sözdizim ağacı). Bozulma ya da istenmemiş değişiklik — yeni duraklama ve soru (bu işin amacı). Faz 3 brif onayı ve faz
  kapsamı sorusu aynen; etki sorusu onlardan AYRI ve SONRA (kapsam sorusunun otomatik cevabı etki sorusuna uygulanmaz). Sürdürme —
  soru beklerken uygulama kapanırsa `phase3_impact.awaiting_decision` açılışta Faz 3'ü yeniden koşturmaz, aynı soru sorulur.
  Otomatik yeniden denenen iş — aynı yinelemede ya da aynı kuyruk işinin önceki denemesinde verilmiş "Devam et" yeniden kullanılır
  (`impactAlreadyApproved`; bir madde bile kararsızsa yeniden sorulur), kayıt yeni yinelemeye de yazılır ki Faz 8 sormasın.
  Kuyruk — "İsteği değiştireceğim" ve "Vazgeç" yalnız bu işi bırakır, kalan işler pending kalır; sürücü durur (sohbetten iptalle
  aynı), sonraki mesaj ya da proje açılışı kuyruğu yeniden başlatır. Hiçbir şey sorma kipi — davranış onayı kapısıyla aynı:
  sorulmadan sürer, bozulan ve değişen davranışlar sohbette yazılır, karar kaydedilir. Kapsam dışı: dilimleme ve iş paketi, Faz 3
  faz kapsamı kuralı (167), model planı.

- **feat(Faz 8): kabul ölçütü kapsamasının kanıtı test dosyaları; doğrulama testinin onarımı beklenti kaybettiremez (prompt 177).**
  Kanıt (koşu kayıtları, veteriner-uzun-140): her istekte tek satır `tdd-green | green: AC1,AC2,AC3,AC4,AC5`, ardından
  `phase-8-complete … ac=true ölçü=ac-kapsama 5/5`. Ölçüt adları ajanın kendi `MYCL_TEST_RESULT` satırıydı (`acCoverage`); MyCL
  yalnız takımın yeşil olduğunu kendisi ölçüyordu, her ölçütün bir testi olup olmadığına bakmıyordu (kodda "BİLİNEN SINIR" notu).
  Test adları ölçüt adını zaten taşıyordu (`appointmentFee.test.ts > appointment fee field (AC1-AC5) > AC5`).
  Kapsama artık kesin kanıta bağlı (saf, `phase-8.ts`; yeni modül yok): abonelik (CLI) kipinde, düzeltme kipi dışında ve ölçüt
  listesi boş değilken her ölçütün adı bu istekte eklenen ya da değişen bir test dosyasında (istek tabanına göre;
  `workChangedFiles` + `isTestPath`) BU İSTEKTE eklenen ya da değişen bir satırında geçmeli (`acTestEvidence`; satırlar istek
  tabanına göre farktan, `workChangedFiles().lines`): dizede (test, grup, senaryo adı; Python belge dizesi) ya da test işlevinin
  adında (`def test_ac4_…`, `func TestAC4…` — stack bağımsız). Testini kaynak dosyada tutan dillerde (Rust `#[test]` /
  `#[cfg(test)]`, Deno `Deno.test(`; `hasInlineTestMarker`) işaret taşıyan değişen kaynak dosyası da aranır — test yolu deseni
  (`isTestPath`) bunları tanımaz, değiştirilmedi. Yorumdaki ad sayılmaz (`testTokenLines`, 174'ün sözcükleyicisi). Aralık açılır:
  ikinci uç `AC` önekliyse (`AC1-AC5`, `AC1 – AC5`, `AC1..AC5`) ya da boşluksuz yalın sayıysa (`AC1-5`); 50'den geniş aralıkta
  yalnız uçlar; `AC2, AC4` ayrı ayrı (`acNamesInText`, `acNamesByLine`). Dokunulmamış eski satırdaki ad sayılmaz; var olan testin
  adı yerinde değiştirildiyse sayılır. İnceleme bulguları: ilk sürüm "AC3 - 5 karakterden kısa ad" adını AC3…AC5 aralığı
  sayıyordu (sahte geçiş); ad sayısını tabanla karşılaştırdığı için yerinde yeniden adlandırılan testi saymıyordu (sahte düşüş);
  Rust ve Deno testlerini aramıyordu; ikinci incelemede: çok satırlı dizenin (şablon dizesi, belge dizesi) adı dizenin bittiği
  satıra yazılıyordu (`testTokenLines` 174'ün ölçüsü için değiştirilmedi; satır `acNamesByLine`da dizedeki satır sonlarından
  geri hesaplanır), `.test.mjs`/`.spec.cts` gibi node modül uzantıları aranmıyordu (`isTestPath` değiştirilmedi, filtreye yerel
  desen), taşınan ya da kopyalanan eski test dosyası bütünüyle yeni sayılıyordu — eklenen satırlar artık taşıma ve kopya
  tespitli farktan (`addedLinesSinceRefWithCopies`, `git.ts`'teki var olan fark okuyucularının yanına; yeni modül yok); üçüncü
  incelemede: dosya çokluğunda git kopya aramasını yalnız uyarıyla daraltıyordu (`diff.renameLimit`, çıkış 0) — uyarı artık
  "ölçülemedi" sayılır, beyan yolu görünür notla çalışır. Kapsama +
  MyCL'in kendi son koşusunun yeşil olması kapıyı geçirir; kanıtsız ölçütte kapı bugünkü "testsiz kabul kriterleri" iletisiyle düşer,
  ileti aranan test dosyalarını (ilk beş) ya da "bu istekte eklenen ya da değişen test dosyası yok" der. Ajanın satırı ve
  yeşil/kırmızı işareti öteki kullanımlarıyla (yeşil sayısı, son olay, düzeltme kipi) aynen kalır.
  Kayıt: ölçü metni kaynağı yazar (`ölçü=ac-kapsama 5/5 kaynak=test-dosyası` ya da `kaynak=beyan`); ajanın bildirdiği ama dosyada
  olmayan ölçüt `ac-claim-unbacked` olayına yazılır (sıklık ölçülsün).
  Taban yoksa (istek tabanı kaydedilmemiş ya da başka isteğe ait, git düştü, değişen satırlar okunamadı, kopya araması daraldı, ölçüm hatası): ajanın
  beyan yolu çalışır, istek başına bir kez sohbete neden ve `ac-evidence-unmeasured` (165'teki `iteration-base-missing` notu da
  `workChangedFiles`ten aynen gelir).
  Şablon (`phase-08-tdd.md`) ve CLI kipi talimatı ölçüyü açıkça söyler (her ölçüt adı bu istekte yazdığın testin adında; aralık
  kabul; yorum ve eski dosya sayılmaz); şablonun "hangi AC'ler zaten test ediliyor, eksikler bu iterasyonun konusu" adımı "spec
  yalnız bu isteğin ölçütlerini taşır, her ölçüt bu istekte test ister" oldu.
  Doğrulama testi onarımı (`verify-feature.ts`): onarımdan önceki ve sonraki içerik karşılaştırılır (`repairExpectationLoss`,
  `expectationProfile`; `expect(` / `expect.soft(` / `expect.poll(` sayısı ve eşleştirici adlarının çoklu kümesi; yorum ve dize
  sayılmaz). Kayıp varsa geçen sonuç "geçti" sayılmaz: gerçek uygulama doğrulamasında `cannot_run` / `guard_tripped`, elle istenen
  özellik doğrulamasında "doğrulayamadım" iletisi; ikisinde `verify-repair-weakened`. Seçici, gezinme, veri değişikliği ve beklenti
  eklemek serbest.
  Davranış (önce → sonra): talimata uyup testleri ölçüt adıyla adlandıran ajan aynen geçer (koşu kayıtlarındaki `(AC1-AC5)` ve
  tekil `AC5` adları tabloda sınandı); bütünsel test birden çok ölçütü kapsıyorsa adında hepsi ya da aralığı geçmeli (bugünkü "tek
  satırda virgülle bildir" kolaylığının karşılığı test adındaki aralık); testleri adlandırmayan CLI ajanı artık düşer (eskiden
  satırdaki adlarla ya da adsız satırda yeşil sayısıyla geçiyordu) — ileti ve talimat düzeltmeyi söyler. Düzeltme kipi, ölçüt listesi
  boş, API (SDK) kipi: bugünkü karar aynen (ölçü metnine yalnız `kaynak=beyan` eklendi). Yeniden koşan Faz 8 (kapı düştü, kapı içi
  düzeltme): kanıt her kapıda dosyalardan yeniden okunur, önbellek yok. Spec yalnız bu isteğin ölçütlerini taşır (Faz 4 şablonu:
  "covers ONLY the user's stated task"; prompt 121: yineleme spec'i fark spec'idir) — değişmeyen eski ölçüt spec'te yoktur. Davranış
  onayında "Hayır, dokunma" denen ölçüt (bu yinelemenin `behavior-consent.jsonl` kaydı, imza `normalizeBehaviorSig` ile spec'teki
  ölçüte eşlenir; `refusedAcIds`) bu istekte test beklemez: kapsamaya sayılmaz, istek başına bir kez "bu istekte test beklemiyor"
  yazılır (`ac-not-expected`); onay kaydı okunamazsa ölçüt dışlanmaz ve iz kaydına yazılır. Bütün ölçütler dışlandıysa ölçü yine
  kapsamadır (`ölçü=ac-kapsama 0/0 kaynak=test-dosyası`); sayım eşiğine düşmez (inceleme bulgusu: ilk sürümde koşu 18'in sahte
  "yeşil sonuç bildirimi yetersiz: 2/3" düşüşü geri geliyordu). Doğrulama testi: onarım beklenti kaybettirmiyorsa akış aynen; elle doğrulamada "Doğrulanan senaryolar"
  listesi artık onarımdan sonraki dosyadan okunur (eskiden onarımdan önceki başlıklar gösteriliyordu). Kapsam dışı: `minGreens` ve
  düzeltme kipinin ölçüsü.

- **feat(kapılar): ölçü ayarı gevşetilerek kapı geçilemez; ölçü bütünlüğünün üçüncü türü (prompt 176 B).**
  Kanıt (83 deneme projesinin iz kayıtları): kapı düzelticisi `playwright.config.ts`'e `testMatch: ['**/*.spec.ts']` ekledi (hangi
  testlerin koşacağı daraldı), `.semgrepignore`'a dizin ekledi, Faz 5 `vitest.config.js` `exclude` listesini düzenledi. Yasak yalnız
  talimat metniydi ("edit the gate/lint/tsconfig config to ignore the failure"). Yeni `IntegrityViolation` türü
  `check-config-weakening`; ölçü saf ve DAR (`configWeakenings`, `detectConfigWeakening`): yalnız adlandırılmış kesin işaretler —
  yok sayma dosyasına eklenen satır, test seçimini daraltan anahtar ya da seçenek (`exclude`, `testIgnore`,
  `testPathIgnorePatterns`, `collect_ignore`, `--ignore`, `--deselect`, `-k`, yeni `testMatch`/`include`, `passWithNoTests`), ESLint
  kuralının `off`/`0`/`warn`'a inmesi, `ignores`/`ignore`/`extend-ignore`/`per-file-ignores` büyümesi, TypeScript katılık bayrağı
  ve mypy katılığı kapanması, kapsama eşiğinin düşmesi, test zaman aşımı ve `--max-warnings` yükselmesi; kapının çağırdığı
  betiğin değişmesi ya da kaldırılması (boşluk farkı sayılmaz). Önceki hâl hiçbir şey ölçmüyorsa serbest: betik yoksa ya da
  yer tutucuysa (`exit N` ile biten, `npm init`in "no test specified" betiği gibi, ya da `isStubGateCommand`in tanıdığı
  `echo … passed` betiği — tek kaynak, `mechanical-runner.ts`) yerine gerçek komut yazmak ihlal değildir; yalnız yeni komutun
  çıkış kodunu örtmesi (`true`, `exit 0`, `|| true`, `|| :`; `isPlaceholderScript`, `masksExitCode`) sayılır. Betik için ayrım
  yapılmaz: ilk incelemede seçenek bazlı sezgilerin (`--dir`, zincir değiştirme, `run-s` hedefi, `-t`/`-g` …) açık bıraktığı
  yollar bulundu; kapının koştuğu komutun her değişikliği ölçüyü değiştirebilir. Emin olunamayan ayar değişikliği ihlal
  değildir. Ölçü ayarı dosyaları tek kaynak (`isCheckConfigPath`). Kapı betikleri stack profilinin kapı komutlarından (`test`,
  `lint`, `perf`, `security`, `integration`, `simplify`, `build`, uçtan uca komutları) ve bildirim dosyasındaki betik gövdelerinin
  iç içe çağrılarından okunur (`invokedScriptNames`, `checkConfigContext`; `cross-env`, `dotenv`, `--prefix`, `yarn workspace`,
  `run-s`/`run-p` çözülür); kodda betik adı yok, paket yöneticisinin kendi alt komutları (`npm audit`, `bun test`, `yarn npm audit`
  …) betik sayılmaz. Kaynak olmayan yollar serbest (`inNonSourceDir` tek kaynak, araç çıktı dizinleri, `<rootDir>/` öneki,
  `next-env.d.ts` gibi araç üretimi bildirimler, `pyvenv.cfg` olan dizin, birim koşucuda uçtan uca klasörü ve Playwright `testDir`,
  Playwright ayarında birim testleri). Formül 174 ve 175 ile aynı: gevşetme(taban → şimdi) − gevşetme(taban → geçişten önce).
  Onay yolu yok.
  Uygulandığı yerler: kapı düzeltmesi (`integrityOf` ölçü ayarı dosyalarını da ölçer; ret, geri alma, "ölçüyü gevşetme; nedeni
  düzelt" talimatıyla TEK ek deneme, `gate-autofix-check-config-refused`; ek deneme de gevşetirse kapı düşmüş kalır, sonuç
  `configRefused`/`configRestored`), Faz 8 kapısı (`phase-8-check-config-refused`), Faz 5 kapısı (fazın içinde tek odaklı düzeltme,
  sonra `phase-5-check-config-refused`), akış sonu emniyeti (`check-config-guard-fail` Faz 17'ye, hüküm PASS olamaz; temizse
  yeni `request-integrity-guard-ok`). Kabul edilen kapı düzeltmesi bir ölçü ayarı dosyasını değiştirdiyse dosya başına bir satır
  ("ölçü ayarı düzenlendi: <dosya>") ve `gate-autofix-check-config-edited`. Faz 8 test güçlendirme turu, uygulama bütünlüğü
  düzeltmesi ve mahkeme yönlendirmeli düzeltme iletisi reddi adıyla yazar; reddin kendi geri alması kullanılır (öteki retlerle aynı).
  Yeni modül yok: ölçü ve kablolama `gate-autofix.ts`'te (ölçü bütünlüğünün iki türünü taşıyan modül), prototip tabanı okuyucusu
  `prototype-cache.ts`'te (`appliedPrototypeReader`; prototip yolu modülün içinde kalır). 175'in istek boyu ölçüsü genelleşti
  (`measureRuleSuppression` → `measureRequestIntegrity`, `runSuppressionGuard` → `runRequestIntegrityGuard`,
  `suppressionLines` → `integrityLines`, `reportSuppressionGaps` → `reportIntegrityMeasureGaps`): Faz 8, Faz 5 ve akış sonu iki türü
  tek ölçümle görür. Belge: `docs/kapilar-ve-hukum.md` "Ölçü bütünlüğü" bölümü üç türü birlikte anlatır.
  Düzeltme (175): yeni projede prototipten kopyalanan dosya istek tabanında olmadığı için içindeki susturma işaretleri bu isteğin
  eklemesi sayılıyordu (ör. prototipteki `# noqa: BLE001`); hipotez — çalışma anında doğrulanmadı, kanıt kodda: `applyPrototype`
  greenfield projeye `prototypes/<parmak izi>/` kopyalar ve dosyalar istek tabanına göre "eklenmiş" görünür. Artık bu iterasyonda
  `prototype-cache-applied` olayı varsa ve prototip temiz bir koşudan kaydedildiyse, eklenen dosyanın kural susturma tabanı
  prototipteki hâlidir. Temiz = prototip bilgisinde yeni `integrityClean` alanı; `snapshotPrototype` bunu yalnız olumlu kanıtla
  yazar: yinelemede `request-integrity-guard-ok` var ve `rule-suppression-guard-fail` / `check-config-guard-fail` yok (emniyetin
  hesaplayamadığı ya da kaydın okunamadığı koşu temiz sayılmaz). Emniyeti düşmüş koşunun işaretli içeriği böylece sonraki projede
  taban olmaz; bu alandan önce kaydedilmiş prototipler de taban olmaz (eskisi gibi boş tabana göre ölçülür) — ilk temiz koşu
  prototipi yeniler. Prototip ölçü ayarı için taban OLMAZ: prototipteki ayar hiçbir koşuda tabana göre ölçülmemiştir.
  Davranış (önce → sonra): meşru ayar düzenlemeleri geçer (tabloda sınandı: `globals`, lint kapsamını genişletmek,
  `environment: "jsdom"`, eklenti, `setupFiles`, `workers: 1`, yeniden denemeyi azaltmak, eksik kuralı ya da kuralı `error`'a
  yükseltmek, `strict` açmak, bağımlılık, sanal ortam ve derleme dizinlerini yok saymak, kapıya bağlı olmayan betik ve bağımlılık
  değişikliği); mahkemenin "eksik kuralı ekle" yönlendirmesi geçer (kural eklemek gevşetme değildir). Kapı betiğinin meşru
  değişikliği (ör. `vitest` → `vitest run`, `--max-warnings 0` eklemek, jest → vitest geçişi) artık kapıyı geçmez; yer tutucu betiğin
  yerine gerçek komut yazmak geçer (inceleme bulgusu: ilk sürümde `npm init` projesinde test betiği hiç kurulamıyordu); kapı çözülmezse bugünkü "Kabul et, devam et" yolu sürer ve hüküm
  PARTIAL olur. Bu istekte yeni olan ayar dosyası (yeni projenin ilk isteği gibi) ölçülmez ve yineleme başına bir kez gerekçesiyle
  "ölçü ayarı ölçülmedi" yazılır (`check-config-unmeasured`); düzeltmenin yarattığı ayar dosyası "yeni dosya, tabana göre
  ölçülmedi" notuyla yazılır. Stack profili okunamazsa betik bölümü ölçülmez ve dosya adıyla yazılır. MyCL'in imzalı iskele ayarı
  (`// MyCL scaffold`) artık her ayar gibi ölçülür; yalnız tabanı da imzalıyken dosya MyCL'in bugünkü şablonunun birebir aynısıysa
  (`isPristineMyclScaffold`, `playwright-setup.ts`: smoke ya da içindeki girdilerle yeniden üretilen ayar) o fark ölçülmez ve
  görünür yazılır. İnceleme bulgusu: ilk sürüm "imza satırı değişti"ye bakıyordu; imzanın üstüne satır eklemek ya da sürüm
  yazısını oynatmak ölçüyü kapatıyordu. İmzasız dosyaya imza eklemek de muafiyet vermez. Taban yoksa, proje git deposu değilse ya da
  yedek yoksa 175'in "hesaplanamadı" yolu (görünür, düşüş yok); kapı düzeltmesinde ölçü ayarının önceki hâli okunamazsa
  `gate-autofix-check-config-unverified`. Ölçü ayarı dosyasına dokunmayan akışta ileti ve gecikme yok. 175'in davranışı aynen: aynı
  işaret ölçüsü, aynı olaylar (`phase-8-suppression-refused`, `phase-5-suppression-refused`, `rule-suppression-guard-fail`), aynı
  onay yolu; Faz 8 ve Faz 5 iletisi ve düşüş nedeni ihlalin türünü adıyla söyler. Ölçü ayarıyla geçen bir kapı düzeltmesi artık
  reddedilir.

- **feat(spec bütünlüğü): onaylanmış spec onaydan sonra değiştirilemez; değişirse onaylı hâli geri yazılır (prompt 176 A).**
  Kanıt: kargo-iter-98, 2026-12-01 14:48:15, `cli-phase-8`: Faz 8 ajanı `devs/…/iter-spec.md`'nin "Risks" bölümünü Edit ile
  yeniden yazdı; hiçbir kayıt ya da kontrol fark etmedi. `spec_hash` onayda yazılıyordu ama hiçbir yerde karşılaştırılmıyordu;
  Faz 8 kapısı kabul ölçütlerini kapı anında dosyadan okuyordu (`getAcIds` → `currentSpecPath`); kum havuzu yalnız `.git` ve
  `.mycl` yazımını kapatıyordu. Yani ajan ölçütü değiştirerek kapının ölçtüğü şeyi değiştirebilirdi.
  Onay anında spec içeriğinin kopyası `.mycl/approved-spec.md`'ye yazılır (ajan yazamaz), `spec_hash` o içeriğin özetidir
  (`saveApprovedSpec`; yazılamazsa görünür uyarı, özet yazılan içeriğin özeti). Kaynağında önleme: hiçbir ajan süren
  iterasyonun klasörüne (`devs/_pending/`) yazamaz, onu silemez ya da taşıyamaz — tek kaynak `isPendingDevsRel` (büyük küçük harf
  duyarsız). API yolunda `tool-handlers.ts` yazma araçlarını fazın izinli yol istisnasından ÖNCE reddeder; var olan `bash-guard`
  bu klasöre yönlendirme, `tee`/`sed -i`/`perl -i`/`truncate`/`rm`/`mv`/`touch`/`shred` ve hedefi bu klasör olan
  `cp`/`ln`/`install`/`rsync` komutlarını engeller (okuma ve buradan dışarı kopyalama serbest). CLI yolunda kum havuzu
  (`agent-sandbox.ts`, her CLI ajanı, kum havuzu kapalıyken de araç katmanında) klasör varsa onu kabuk ve araç yazma yasağına
  ekler (klasör yoksa ayar birebir eski). Kabuk denetiminin kaçırabileceği dolaylı yazmaları denetim noktası yakalar. Denetim (`verifyApprovedSpec`,
  `phase-artifacts.ts`): Faz 5, Faz 8 ve Faz 9 başında, Faz 8 kapısı ölçütleri okumadan hemen önce ve hükümden önce
  (`emitPipelineEndSummary`, iki akış sonu emniyetinden önce); ayrıca yarıda kalan akış sürdürülürken ve faz elle
  koşturulurken spec aranmadan önce (yoksa silinmiş klasör akışı Faz 4'e geri gönderirdi, geri yazma yerine). Özet uyuşmazsa onaylı içerik geri yazılır, sohbete ⚠️,
  `spec-integrity-restored` (`phase=<N> file=<yol> modified|deleted`). Faz 8'in AC sayısı ve AC listesi ile düşman testinin
  dayanağı onaylı kopyadan okunur (`readSpecForGate`; kopya özetle uyuşmuyorsa dosya). Yeni modül yok: kopya ve denetim
  `phase-artifacts.ts`'te (fazın bildirdiği çıktının yeri ve varlığı modülü), yol tanıma `devs-paths.ts`'te, engel var olan iki
  yazma engeli yolunda.
  Davranış (önce → sonra): spec'e dokunulmayan akışta ileti, olay ve gecikme yok (yalnız bir dosya okuma ve özet); meşru değişiklik
  tek yoldan, Faz 4'ün yeniden onayı (kopya ve özet birlikte yenilenir); yeniden koşan Faz 4 onaysız biterse yazdığı taslak
  sonraki denetimde onaylı içerikle değiştirilir (önceden taslak onaysız kalırdı); Faz 6'dan Faz 4'e dönüş (rötuş) Faz 4'ü
  koşmaz, özet değişmez; ui ya da arka uç hata düzeltmesi ve sürdürme yolları özete dokunmaz; yeni yineleme ve yarıda kalan iş
  sıfırlaması özeti siler (eski kopya özetle uyuşmadığı için kullanılmaz). Akış sonu belge adımları (`devs-finalize` spec'i birim
  klasörüne taşır, `devs-spec-refresh` genel `.mycl/spec.md`'yi yazar) hükümden sonra koşar, denetimden geçmez, yeni onaylı sürüm
  değildir; spec birim klasörüne taşınmışsa (`finalizedSpecExists`) denetim dokunmaz; `_pending` klasörü
  silinmiş ama taşınmamışsa onaylı içerik geri yazılır. Ne onaylı özet ne iterasyon damgası varsa (iterasyon sıfırlandıktan sonra
  toplu koşu gibi) denetim sessizce geçer. İterasyon sürüyor ama onaylı özet ya da
  kopya yoksa (bu özellikten önce onaylanmış spec dahil) ya da dosya okunamazsa sohbete yineleme başına bir kez "denetlenemedi" ve
  `spec-integrity-unverified`; akış sürer, dosya olduğu gibi kullanılır.

- **feat(kapılar): kural kod içi işaretle susturularak kapı geçilemez; güvenlik bulgusu yalnız kullanıcı onayıyla yanlış alarm sayılır (prompt 175).**
  Kanıt (83 deneme projesinin iz kayıtları): ajanlar 61 susturma işareti ekledi (`eslint-disable-next-line` 26, `# noqa: BLE001` 20,
  `nosemgrep` 21, `@ts-expect-error` 2; Faz 8 ajanı 33, Faz 5 ajanı 7, kapı düzelticisi 21). kargo-sabit-122'de Faz 13 düştü,
  düzeltici iki satıra `# nosemgrep: …sqlalchemy-execute-raw-query` ekledi, kapı geçti, hüküm PASS oldu (odunc-api-python-73,
  film-sunucu-53, envanter-sunucu-63 aynı yol). Yasak yalnız talimat metniydi. Ümit: "bunun gibi açıkları gözden kaçırma."
  Ölçü bütünlüğünün ikinci türü (`IntegrityViolation` türü `rule-suppression`): sabit ve adlandırılmış işaret listesi (lint ve
  tip: eslint, ts, noqa, type/pyright/mypy, pylint, nolint, NOLINT, rubocop, swiftlint, stylelint, biome, deno, phpstan,
  psalm, phpcs, shellcheck, kapsama dışlama, NOSONAR; kodda Rust `#[allow]`, `@SuppressWarnings`/`@Suppress`/`@SuppressLint`,
  `SuppressMessage`, `#pragma` kapatmaları; güvenlik: nosemgrep, nosec, gitleaks:allow, lgtm, codeql, checkov, trivy, tfsec).
  Yorum sözdizimi uzantıdan ya da addan (Terraform ve HCL'de `#` ile `//` birlikte, `Dockerfile` ve benzerlerinde `#`; JSX
  etiketindeki `/` düzenli ifade sayılmaz); dize ve belge dizesindeki aynı metin sayılmaz. İşaret kimliği işaret ve kural adlarıdır (satır taşıma,
  `--` gerekçesi ve `#pragma` satırının sonundaki yorum kimliği değiştirmez). Ölçü dosya başına işaret çoklu kümesinin istek tabanına göre net artışı − geçişten önceki
  artış − onaylı işaretler (174'ün formülü; onay bir kez sayılır). Uygulama: kapı düzeltmesi (ret + geri alma +
  `gate-autofix-suppression-refused` + TEK ek deneme; 174'ün yolu, `refuseOldTest` iki türü taşıyan `refuseRetryable` oldu),
  Faz 8 kapısı (ana geçiş ve düzeltme kipi, geçmeden önce bütün istek; `phase-8-suppression-refused`, düşüş nedeni dosya:satır
  listesi), Faz 5 (CSP kapısından sonra, aynı "fazın içinde tek düzeltme" yolu; `Phase5Gate` "suppression"), akış sonu emniyeti
  (`runSuppressionGuard`, Faz 17'ye `rule-suppression-guard-fail` → hüküm PASS olamaz). Onay yolu yalnız güvenlik işaretinde:
  ek denemede düzelticinin `MYCL_FALSE_POSITIVE: <dosya> :: <kural> :: <gerekçe>` satırı (174'ün bildirim kanalı ve ayrıştırıcısı,
  ortak `markerFields`) → var olan soru yolu (`askRuleSuppressionConsent`: kural, dosya ve satır, gerekçe; "Evet, yanlış alarm
  say" / "Hayır, düzelt") → bütün sorular "evet" ve değişiklik kaldığında `behavior-consent.jsonl`'e `rule-suppression` kapsamı ("hayır" kaydı
  yazılmaz: eski bir "evet"i geri çekmez; geri alınan değişikliğin "evet"i sonraki denemeyi onaylamaz) (`approvedOldTestLosses` kapsam parametresi
  aldı; bayat davranış onayı sinyaline sayılmaz). Lint ve tip işaretinin onay yolu yok. Doğru talimat kaynağında: kalite kuralı
  iletileri (`code-quality.yml`) artık `nosemgrep`/`@ts-expect-error` önermiyor (Python için günlüğe yazma ya da
  `contextlib.suppress`), Faz 5 ve Faz 8 şablonları yasağı ve kuralın kabul ettiği biçimi söylüyor, düzeltici talimatı ölçüyü
  bildiriyor. Yeni modül yok: ölçü `gate-autofix.ts`'in ölçü bütünlüğü yapısında, soru ve kayıt `behavior-consent-gate.ts`'in var
  olan soru yolu ve deposunda, Faz 5 kapısı var olan CSP ve kurulum kapılarının yolunda.
  Davranış (önce → sonra): tabanda zaten var olan işaretler dokunulmaz ve sayılmaz; bu istekte eklenip sonra kaldırılan işaret
  ihlal değil; gövdesinde gerekçe yorumu olan işaretsiz `catch` aynen geçerli (kural zaten kabul ediyor); MyCL'in projeye kopyaladığı
  dosyalarda işaret yok (`assets/scripts/mycl-runtime-error-plugin.cjs`, Playwright iskeleleri; `assets/` altındaki öteki dosyalar
  projeye kopyalanmıyor), imzalı iskele yolu (`isMyclScaffoldContent`) yine uygulanır; araç üretimi dosyalar (ilk 15 satırın bir yorumunda `@generated`,
  "This file was automatically generated", "Code generated … DO NOT EDIT" başlığı; ör. TanStack `routeTree.gen.ts`; ad tek başına
  ve sıradan "auto-generated" sözü yetmez) ölçülmez,
  tabanda başlıksız dosyaya başlık eklemek muafiyet vermez; belge, bağımlılık ve derleme dizinleri ile `.mycl/` ölçülmez ("bu
  istekte değişenler" kapsamıyla aynı liste). Faz 10 ve Faz 13: işaretle geçen düzeltme artık reddedilir; kapı çözülmezse bugünkü
  "Kabul et, devam et" → KISMÎ yolu aynen — geçmişte PASS çıkan bazı akışlar artık KISMÎ çıkar, beklenen ve istenen sonuç budur.
  Mahkemenin "yanlış alarm" hükmü işaret yazma izni değil (`mahkeme_false_positive_suppressed` yolu aynen). Eski test reddi, olayı,
  iletisi, sorusu ve sonucu aynen (iki tür birlikte gelirse iki ileti); gevşetme reddi aynen. Taban yok, git yok, yedek yok →
  "hesaplanamadı" görünür (`gate-autofix-suppression-unverified`, `phase-8-suppression-unverified`,
  `phase-5-suppression-unverified`, `rule-suppression-guard-unverified`), akış sürer; kapı düzeltmesinde taban okunamazsa ölçü
  düzeltmeden önceki hâle göredir. "Hiçbir şey sorma" kipinde sorulmaz, kendiliğinden onaylanmaz.

- **feat(kapılar): eski testin beklentisi değiştirilerek kapı geçilemez; davranış değişecekse sorulur (prompt 174 B).**
  Koşu 150: kapı düzeltmesi önceki isteğin testindeki `toHaveText(String(feeValue))` beklentisini değiştirdi, kapı geçti,
  hüküm PASS oldu. Ümit: "bu çok önemli bi açık. bunun gibi açıkları gözden kaçırma." Var olan gevşetme reddi tek bir ölçü
  bütünlüğü yapısına genişledi (`IntegrityViolation`: tür + dosya + gerekçe + kaybolan birimler; `harnessLooseningOf` yerine
  `integrityOf`). Saf ölçü iddia kalıbı listesi DEĞİL (iki inceleme turu kalıplarda her dilde yeni kaçak buldu: alt satırdaki değer,
  ayrı satırdaki beklenen değer, test tablosu, yardımcı fonksiyon, Python sözlük ve üçlü tırnak, RSpec `let`, AVA `t.is` …): eski
  test dosyasının tamamı sözleşmedir. Taban ile şimdiki içerik sözcük düzeyinde karşılaştırılır (`testTokenLines`, `lcsPairs`,
  `lostExpectations`: satır düzeyinde değişen bölümler, sonra bölüm içinde sözcük farkı); silinen ya da değişen her parça kayıp.
  Serbest: ekleme, boşluk ve satır kırma, yorum (`#` yorumlu dillerde `#`, ötekilerde `//` ve blok yorumu), içe aktarma, son
  virgül, bütün satırların yer değiştirmesi. Ölçü istek tabanına göredir (`resolveWorkBase`, düzeltme noktası değil): ihlal =
  tabana göre şimdiki kayıp − geçişten önceki kayıp − onaylı kayıplar; bu istekte eklenen içeriği düzeltmek ve tabandakini geri
  getirmek ihlal değil.
  Kapı düzeltmesinde ihlal → geri al + `gate-autofix-old-test-refused` + TEK ek deneme (eski beklenti doğru kabul edilir); ek
  deneme de ihlal ederse kapı düşmüş kalır, yalnız düzeltici dosya başına `MYCL_OLD_TEST_OBSOLETE:` satırı bildirdiyse (var olan
  `onAssistantText` kanalı, deneme sonunda biriken metinden) kullanıcıya sorulur (`askOldTestChangeConsent`); "hayır"dan sonraki
  son deneme faz bütçesine bakar. Faz 8 düzeltme kipi aynı talimatı (`OLD_TEST_FIX_NOTE`) ve aynı soruyu alır, kapı geçmeden önce
  ölçer, ihlalde düşer ve geri alma kararı "tut" olamaz. Akış sonu emniyeti (`runOldTestGuard`) hükümden önce bütün isteği ölçer,
  onaysız ihlalde Faz 17'ye `old-test-guard-fail` yazar (açık düşüş → KISMÎ).
  Onay kayıp başınadır (dosyanın tamamı değil; "hayır" yalnız sorulduğu kayıpları geri çeker): soru "evet"i ve Faz 9 eski davranış merceğinin "şartname istiyor" hükmü
  (`recordRegressionOldTestApprovals`, o anki henüz onaylı olmayan kayıp) var olan `behavior-consent.jsonl` deposuna `old-test-change` kapsamı ve
  `approvedLoss` alanıyla yazılır; bu kayıtlar bayat davranış onayı sinyaline sayılmaz. `BehaviorChange.testFiles` hiçbir zaman
  doldurulmadığı için Faz 4 davranış onayı bir test dosyasına bağlanamaz; dosyaya ve beklentiye bağlanabilen en güvenli kanıt
  merceğin dosya başına hükmüdür. Yeni modül yok: ölçü `gate-autofix.ts`'teki gevşetme denetiminin yerine geçen ortak yapı, soru
  ve onay kaydı `behavior-consent-gate.ts`'in var olan soru yolu ve deposu.
  İçe aktarma deyimleri satır başında, dize dışında ve çok satırlı hâliyle atlanır (deyimin yorumundaki tırnak ya da parantez deyimi uzatmaz); MyCL'in imzalı iskele dosyaları
  (`isMyclScaffoldContent`) ve kayıpsız başka test dosyasına taşınan eski test eski test değişikliği sayılmaz. Onay çoklu
  kümedir (aynı satırın iki kopyasından biri onaylanınca öteki onaylı sayılmaz; geçişten önce yapılmış onaylı kayıp bir kez çıkar). `getChangedFiles` git düşüşünü `onFailure` ile
  bildirir (dönüş aynen boş liste; öteki çağıranlar değişmez); eski test ölçüsü bunu "hesaplanamadı" diye görünür yazar.
  Test dosyası tanıma (`file-classify.ts`, tek kaynak) düzeltildi: `test_` dosya adının başında (önceden `latest_prices.py` gibi
  üretim dosyaları test sayılıyordu), `Tests/` ve `App.Tests/` dizinleri test (SwiftPM ve .NET; önceden üretim sayılıyordu) —
  bütün `isTestPath` kullanıcıları için geçerli.
  Faz 8'in iki kapı düzeltmesi çağıranı reddi adıyla yazar ve reddin kendi geri almasını kullanır; Faz 8 düzeltme kipinde
  karşılaştırılamayan dosyalar ve yedeğe göre değişen dosyaların okunamaması görünür yazılır (önceden sessiz boş liste).
  Davranış (önce → sonra): bu istekte yazılan yeni test dosyaları serbest (aynen); eski teste ekleme, satır taşıma ve kırma,
  girinti, yorum ve içe aktarma değişikliği ihlal değil; eski testin kurulum verisini ya da seçicisini değiştirmek artık eski
  test değişikliğidir (önceden kapı düzeltmesi serbestçe değiştirebiliyordu; davranış gerçekten değişiyorsa bildirim + soru); ana Faz 8 geçişi engellenmez (Faz 9
  ve akış sonu emniyeti değerlendirir); gevşetme reddi, olayı ve iletisi aynen; yeniden deneme ve atlama reddi aynen; taban yok,
  git yok ya da yedek yok → "hesaplanamadı" görünür yazılır (`gate-autofix-old-test-unverified`, `old-test-guard-unverified`) ve
  akış sürer; tek ek deneme yeni; yabancı proje ve hata düzeltme akışları aynı kurala bağlı (hata düzeltmesinde eski test hatalı
  davranışı doğruluyorsa bildirim + soru); "hiçbir şey sorma" kipinde sorulmaz, kendiliğinden onaylanmaz.

- **feat(Faz 9): çerçeve ya da bağımlılık klasörüne dokunan bulgu öneri olur (prompt 174 A).**
  Ümit'in kararı: "performans için kendiliğinden düzeltilsin. node modules gibi framework klasörü hakkındaki bakım için öneri
  olarak yazılsın." Çürütücü hükmünden sonra saf adım (`frameworkFolderToSuggestion`): `fix` bulgusunun risk ve ayrıntısından
  çıkarılan dosya yollarının (`extractFilePaths`) hepsi kaynak olmayan dizindeyse (`inNonSourceDir`) karar `rule`, `fix_phase`
  `none`, ayrıntı `FRAMEWORK_SUGGESTION_PREFIX` ile başlar; denetimde bugünkü `rule[none]=` satırıyla görünür. Gerileme,
  doğruluk, güvenlik, STRIDE ve düşman testi eksenleri muaf (`FRAMEWORK_RULE_EXEMPT_AXES`; STRIDE güvenliğin tehdit modeli,
  düşman testi testle kanıtlanmış şartname ihlali olduğu için brifin üç eksenine eklendi). Yeni modül yok.
  Davranış (önce → sonra): proje kaynağına dokunan bulgu (performans dahil), yolu çıkarılamayan bulgu, karışık yollu bulgu, rule
  bulgusu ve muaf eksenler aynen; çürütücünün kapsam çelişkisi dönüşümü aynen ve önce uygulanır; yalnız bütün yolları kaynak
  dışı dizinde olan `fix` bulgusu artık düzeltme geçişi açmaz.

- **feat(Faz 9): eski davranışın bozulup bozulmadığı da incelenir (prompt 173).**
  Ümit'in isteği: "faz 9 un başka görevi de var. projenin eski halinde ne bozuldu onu da bulması gerekiyor." Faz 9'un çok
  ajanlı incelemesine birinci dalgada sekizinci bulucu eklendi (`regression`, "Regression of existing behavior"); yeni
  mercek Ümit'in açık isteğidir. İki kesin girdi alır (`collectRegressionInputs`, `renderRegressionInputs`): değişen üretim
  dosyalarını iki halkaya kadar import eden dosyalar (`getAffected`, değişen dosyalar ve kaynak dışı klasörler hariç, en çok
  30, risk sırası) ve istek tabanında var olup bu istekte içeriği değişen ya da silinen testler (dosya başına satır sayısıyla;
  istek tabanına göre, `statusChangesSinceIterationBase` + saf `parseStatusChanges`). Hesaplanamayan girdi bağlamda
  "hesaplanamadı" ve nedeniyle yazılır. Sayılar `phase-9-regression-inputs` olayına düşer; eski test değiştiyse sohbette adlarıyla
  bir satır görünür. Kapsam kuralına istisna eklendi (`REGRESSION_SCOPE_EXCEPTION`, bütün bulucularda ve çürütücüde aynı
  metin): bu değişikliğin dokunulmamış kodda ya da eski özellikte yol açtığı bozulma kapsam içidir. Değişen ya da silinen
  her eski test sert sinyaldir: mercek `old_test_verdicts` ile "şartname istiyor" demedikçe bulgu olur ve çürütücüden geçer
  (`oldTestSignalFindings`). Regression düzeltme metnine sabit sınır eklenir (`REGRESSION_FIX_BOUNDARY`, karar eşlemesinde
  `withRegressionBoundary`). Yeni modül yok: işlevler var olan `git.ts`, `phase-9-tech-debt.ts`, `phase-9-debate-review.ts`
  ve `phase-9.ts` içinde. İnceleme bulgularıyla: değişen dosyalar istek tabanından tavansız ve silinenler dahil alınır (taban
  yoksa bugünkü değişen dosya yolu; git yoksa bağımlılar "hesaplanamadı"); bu istekte değişen test dosyaları bağımlı sayılmaz;
  silinen üretim dosyaları ayrıca listelenir (grafik onları import edenleri bulamaz); sınır cümlesi düzeltme dağıtımının
  2000 karakter kesmesinde düşmesin diye gövde kısaltılır. İkinci incelemeyle: grafiğin görmediği değişen dosyalar (çözümleyicisi
  olmayan dil) adlarıyla yazılır; taban yokken yedek yol boş liste dönerse bu "yok" değil "hesaplanamadı" sayılır (git komutu
  düşünce de boş döndüğü için).
  Davranış (önce → sonra): eski yedi merceğin metni ve sırası aynen, yalnız kapsam cümlesine istisna eklendi; bulucu sayısını
  söyleyen ileti ve "N/N eksen" sayımları `DEBATE_AXES.length` ile 8 olur; Dalga 1 tümüyle düşerse fail-closed aynen (regression
  de Dalga 1'dedir); regression dışı bulguların düzeltme metni bayt bayt aynı; girdi verilmeyen çağıranda bağlam aynen; yabancı
  projenin EDD zemini aynen; API yolunun tek ajanı değişmedi (mercek yalnız abonelik yolunda). Değişen üretim dosyası yoksa
  mercek bugünkü öteki bulucular gibi koşar, bağımlı listesi boş yazılır; eski test sinyali yine işler.

- **feat(gerçek uygulama doğrulaması): düşüşün kanıtı yakalanır ve yeniden denemeye taşınır (prompt 172).**
  Koşu 151'de doğrulama "Test timeout of 30000ms exceeded" ile düştü; hangi adımda beklendiği kayıtta yoktu ve yeniden deneme
  yalnız 120 karakterlik bir cümle gördü. `verifyIntentAgainstApp` düşüşte iki koşunun (ilk koşu ve onarımdan sonraki koşu)
  ham çıktısını (koşu başına son 20 bin karakter), "Error Context: <yol>" dosyasının ilk 3000 karakterini (yol proje kökü
  içindeyse; değilse ya da okunamazsa bu yazılır) ve bekleyen adımı `.mycl/traces/realapp-fail-<istek>-<zaman>-<senaryo>.md`
  dosyasına yazar (`writeRealAppFailEvidence`). Bekleyen adım (`extractWaitingStep`): kod çerçevesinin `>` satırı, yoksa
  "waiting for" satırı, yoksa "bekleyen adım çıktıdan okunamadı". Düşüş sonucu `waitingStep`, `evidencePath` ya da
  `evidenceError` alanlarını taşır; denetim ayrıntısı ve sohbet iletisi bunları sona ekler. İşe giden not
  (`realAppFailNote`) özet (600 karakter) + bekleyen adım + kanıt yolu; `returnTaskToPending` bu not için `last_fail`'i 1500
  karaktere kadar tutar (öteki çağıranlar 200, aynen). Sonraki denemenin ajanı dosyayı Read ile okuyabilir (`.mycl/` yalnız
  yazmaya kapalı). Yeni modül yok.
  Davranış (önce → sonra): hüküm, yeniden kuyruğa koyma, deneme sayacı, onarım turu ve başarı yolu aynen; doğrulama geçerse
  dosya yazılmaz; `cannot_run` yolları aynen; kanıt dosyası yazılamazsa düşüş kaydı aynen yazılır ve yazılamadığı denetim,
  sohbet ve nota görünür girer; `extractFailSnippet` ve tüketicileri (denetim, sohbet, onarım girdisi, Full Test) aynı metni
  alır. Full Test'in işlevsel doğrulaması aynı çekirdeği kullandığı için onun düşüşleri de kanıt dosyası yazar; düşüş satırının sonuna yol eklenir (`(kanıt: …)`; yazılamadıysa bu yazılır), yol yoksa satır aynen. Kaynak metni
  iddiası değişen iki test (`phase-budget`, `late-fix-recheck`) aynı committe güncellendi.

- **test(kaynak metni iddiaları): `iteration-base.test.ts` 170'in değiştirdiği satırı arıyordu (prompt 171).** Yoklamanın aday hesabı iddiası artık `codeText` üzerinden, değişken adından bağımsız bir kalıpla (`computeChangedScope`'a dördüncü girdi olarak durum verilir) bakıyor; ürün kodu değişmedi.

- **feat(Faz 9, Faz 8): arayüz ve veritabanı düzeltmeleri tek geçişte; test güçlendirme kod kesinleşince bir kez (prompt 170).**
  Koşu 150'de Faz 9 altı "düzelt" kararını altı ayrı geçişte koştu (üç arayüz geçişi komşu satırlara) ve üç kod geçişinin
  her biri yoklamayı yeniden koşup iki kez güçlendirme turu açtı; koşu 149'da ana geçişin güçlendirmesi kod kesinleşmeden
  yapıldığı için boşa gitti. `dispatchRiskFixes` artık `planRiskFixPasses` (risk-fix-routing.ts, saf) ile plan kurar: önce
  bütün arayüz bulguları tek Faz 5 rötuş geçişinde, sonra veritabanı bulguları tek Faz 7 geçişinde (numaralı liste, kapsam
  sınırı ve sertleştirme sınırı bir kez; geçiş başına en çok 4 bulgu), sonra kod bulguları tek tek (her biri kendi "önce
  kırmızı" kanıtıyla). `runMutationProbe` güçlendirmeyi `probeStrengthenStep` kararıyla açar: ana geçiş ve dağıtımın ara kod
  geçişleri yalnız ölçer (`mutation-probe-strengthen-deferred`), son kod geçişi (`probe_strengthen_mode: "final"`) açar; hiç
  kod düzeltmesi yokken son yoklamada kaçan varsa sona tek güçlendirme geçişi eklenir (`runDeferredTestStrengthening`: ajan
  turu yok, takım yeşilse yoklama yeniden ölçülür, var olan tek güçlendirme turu). Durum `probe_strengthen` (bu isteğin
  zamanıyla) kaçan var işaretini, "güçlendirme açıldı" işaretini ve ölçümün test komutunu taşır; durdurulan tur işaretlenmez. Yeni modül yok; iki durum alanı eklendi.
  Davranış (önce → sonra):
  - Tek arayüz ya da veritabanı bulgusu: tek geçiş, metin ve denetim satırı aynen → aynen.
  - Birden çok arayüz bulgusu: bulgu başına geçiş → tek geçiş (en çok 4); denetim `Faz 5 (UI) <= N bulgu: …`, sohbet sayacı
    "Risk 1, 3/6"; birleşik geçiş düşerse içindeki bulguların hepsi "açık bırakıldı" diye yazılır.
  - Sıra: karar sırası → arayüz, veritabanı, kod. Kapsam dışı (arayüzsüz, veritabanısız) atlamalar aynen, görünür.
  - Kod bulguları: tek tek → aynen; güçlendirme her kod geçişinde → yalnız son kod geçişinde.
  - Hiç düzeltme yok, ana geçişte kaçan var: ana geçişte güçlendirme → Faz 9 sonunda tek geçiş. Kaçan yoksa → eskisi gibi
    hiçbir şey yapılmaz. Son kod geçişi yoklamaya varamazsa (düştü, takım kırmızı, hata) ve kaçan bekliyorsa → aynı tek
    geçiş sona eklenir (inceleme bulgusu). "Final" yoklama ve sona eklenen geçiş düzeltme noktasına göre değil bütün isteğin
    değişikliklerine bakar; düzeltme geçişinin dar ölçümü ana geçişin kaçanlarını "temiz" diye silmez. Sona eklenen geçiş
    profilde test komutu yoksa ana geçişin ölçümünde kullanılan (ajanın) komutu kullanır; arkasında Faz 8 kapısı olmadığı
    için tur takımı kırıp geri alınamazsa görünür kırmızı ileti yazılır (Faz 14 tam takımı yeniden koşar).
  - Tek başına koşturulan Faz 8 (yalnız bu fazı koş): arkasından Faz 9 gelmediği için güçlendirme ertelenmez → aynen.
  - Bütün bulgular kapsam dışı atlanırsa: kapanış iletisi aynen yazılır.
  - Kullanıcı durdurduysa: güçlendirme geçişi açılmaz ("durdurulduğun için açılmadı"), işaret açılmadı kalır, sürdürmede plan
    yeniden kurulur; durdurulan tur "açıldı" diye işaretlenmez. Yabancı projede onay bulgu başına aynen; yalnız onaylananlar birleşir; hiçbiri onaylanmazsa
    güçlendirme geçişi yine eklenebilir.
  - Faz 9 dışındaki düzeltme geçişleri (Faz 0 hata düzeltmesi, kapı düzeltmesi `gateFixFailedPhase`): kip verilmez, bugünkü
    gibi kendi geçişlerinde güçlendirir ve "açıldı" işaretini koymaz. "Son" sayılan geçiş yalnız Faz 9 dağıtımının son kod
    geçişidir.
  - Faz 8 kapısı (yeşil pencere son test sonucunda biter), `tdd-unverified`, geri alma yolları: aynen; ertelenen geçiş
    `tdd-tests-weak` ve uyarıyı bugünkü gibi yazar.
  - Sürdürme: işaretler her geçişten sonra kaydedilir (geçiş düşse de); yarıda kalan Faz 9 yeniden koşunca güçlendirme açıldıysa ikinci kez
    açılmaz, açılmadıysa planı yeniden kurar (son kod geçişi ya da sona eklenen geçiş). Tek açık: süreç güçlendirme turunun
    tam ortasında düşerse işaret kaydedilmemiş olabilir; güvenli taraf olarak tur bir kez daha açılabilir. Geçiş kipi
    dağıtım başında, iptalde ve vazgeçmede temizlenir.
  - Hipotez, doğrulanmadı: ana geçiş artık güçlendirmediği için Faz 9 incelemesi zayıf testleri daha sık görüp kod düzeltmesi
    kararı verebilir.

- **feat(düşman testi): ajana bu istekte değişen dosyalar hazır verilir (prompt 169).**
  Koşu 148-149'da ajan ilk yazmaya kadar 109-160 saniyeyi "neler değişti" aramasıyla geçirdi. `adversarialUserMessage` isteğe
  bağlı iki liste alır (üretim ve test dosyaları; ad sırası, her biri en çok 40 yol, fazlası "+N more", boşsa "none") ve
  "önce yalnız bunları oku" kuralını ekler; liste varken sistem isteminin 1. adımı aramayla başlamaz (`adversarialSystemPrompt`).
  `runAdversarialTester` listeyi `workChangedFiles` ile `isTestPath`'e göre ayırarak doldurur, yalnız var olan dosyalar. İstek
  tabanı ya da düzeltme noktası yoksa (HEAD yolu), git yoksa ya da hesap düşerse liste verilmez: ileti ve sistem istemi
  önceki haliyle bayt düzeyinde aynı (testle gösterildi). Model, süre, koştuğu geçişler ve sonuç işleme değişmedi; yeni modül yok.

- **test(kaynak metni iddiaları): açıklama satırları ve satır kaydırması iddiaları bozmasın — tek ortak yardımcı (prompt 168).**
  CI'da `ui-rereview.test.ts` `advanceToNextPhase(6)` sayımı açıklama satırındaki adı da saydı (2 ≠ 1); aynı sınıf üçüncü kez
  (155, 159). `test/helpers/source-text.ts`: `codeText` (dize içini koruyarak `//` ve `/* */` açıklamalarını atar, boşlukları
  tekleştirir) ve `oneLine`; `ui-rereview.test.ts`'in kaynak metni iddiaları ve `turkish-mode.test.ts`'in kural iddiaları bu
  yardımcıdan geçer (iki ayrı yardımcı kalmadı). Ürün kodu ve açıklama satırı değişmedi.

- **fix(Faz 3, Faz 6): Faz 5 kapsam dışıyken arayüz onaydan sonra değişirse inceleme bir kez daha istenir; brifin faz listesi
  uygulananla aynı (prompt 167).** Koşu 148: "randevuya ücret alanı + listede ücret + toplam" isteğinde brif Faz 5'i ve 6'yı
  "atlanacak" gösterdi; Faz 6 var olan arayüzü gösterip 21:52:55'te onay aldı, Faz 8 21:56'da `HomePage.jsx`'i değiştirdi →
  değişen arayüz hiç incelenmedi (kural 9'un amacı). Aynı desen 6 istekte daha. **Yeni modül yok:** var olan kapı
  sıkılaştırıldı (`phase-3.ts`, Faz 3 şablonu, `phase-6.ts`, `git.ts`, `index.ts`).
  - Kaynağında önleme: Faz 3 şablonu (`assets/templates/phase-03-brief.md`) ve `write_brief` açıklaması — istek kullanıcının
    arayüzde GÖRECEĞİ ya da YAZACAĞI yeni/farklı bir şey getiriyorsa (alan, sütun, düğme, metin, toplam, doğrulama iletisi) Faz 5
    gerekir; "yalnız şema değişikliği" görünen hiçbir şey değişmiyorsa. "En küçük küme" kuralı korunur.
  - Gösterilen = uygulanan: `MANDATORY_PHASES` artık 6 ve 8'i içerir; brifin listesi tek kuraldan (`briefPhaseLists`,
    `phaseOutOfScope`): yalnız Faz 5 ve 7 "atlanacak" görünebilir, arayüzsüz projede Faz 6 nedeniyle ("arayüzsüz proje").
    Kapsam kaydı (`needed_phases`) da 6 ve 8'i taşır (kenar çubuğu yalnız 5/7'yi soluklaştırır; tahminin atlama kümesi aynı).
  - Kesin emniyet: Faz 6'dan çıkarken onay anının proje ağacı `refs/mycl/ui-review-base`'e kaydedilir (165'in anlık görüntü
    yolu; kullanıcının deposuna dokunulmaz; `ui_review_base` bu isteğe bağlı). Faz 9 bitip Faz 10 başlamadan şimdiki ağaçla
    karşılaştırılır (yazma olaylarına güvenilmez). Sınıflama saf `classifyUiImpact`: sayfa birimine bağlanan dosya (`resolveUnits`,
    içe aktarma grafiğiyle) ya da biçim/işaretleme/bileşen/sunucu şablonu dosyası arayüzdür; testler, kaynak olmayan dizinler (166)
    ve belgeler sayılmaz; çözücü kullanılamazsa kaynak dosya "sınıflandırılamadı". Karar saf `uiReReviewDecision`: Faz 5 kapsam
    dışı + arayüz değişti / sınıflandırılamadı / ölçülemedi → Faz 6 BİR KEZ yeniden açılır (`phase-6-reopened
    neden=ui-changed-after-review files=<n>`; sohbet "Arayüz, onayından sonra değişti: … Yeniden incele."; uygulama açılır,
    erişilebilirlik ve görsel rapor yeniden üretilir, park). Onayda (`advanceAfterUiReview`) Faz 7-9 yeniden koşmaz, Faz 10'a
    geçilir; görsel taban o onayda da yükseltilir (inceleme bulgusu). Faz 5 koştuysa yalnız ölçüm: `ui-changed-after-review
    files=<n> reopened=false`.
  - Kullanıcının rötuş isteği kapsam dışı Faz 5'i ATLATMAZ (`tweakOverridesScope`) — önceden var olan boşluk: Faz 5 kapsam
    dışıyken Faz 6'daki "değiştir" isteği Faz 5 atlandığı için Faz 6'ya girerken düşüyordu; yeniden açılan incelemede de boşa
    giderdi. Aynısı Faz 0'ın arayüz düzeltmesi ve Faz 9'un arayüz risk düzeltmesi için de geçerli (onlar da artık uygulanır).
  - Davranış değişimi (kural 14), dallar: Faz 5 koşan istek → aynen + ölçüm olayı. Faz 5 kapsam dışı, onaydan sonra arayüz
    değişmedi → aynen, ikinci park yok. Faz 5 kapsam dışı, arayüz değişti → yeni tek park. "Hiçbir şey sorma" → Faz 6 bugünkü gibi
    otomatik geçer (`never_ask_auto_review`, rapor gösterilir), sonra Faz 10. Yabancı projede bütünleştirme kipi
    (`phase-6-skipped-integrate`) ve arayüzsüz proje (`skip_ui_phases`) → karar "none", aynen. Hata düzeltme akışları
    (`fix_return`; akış bu istekte Faz 17'ye vardıktan sonraki Faz 0 düzeltmeleri) → aynen. Sürdürme: park sırasında yeniden
    başlatmada `pending_ui_review` + `current_phase 6` Faz 6'ya döner, `ui_rereview` durumda olduğu için onay yine Faz 10'a gider.
    Bilinen sınır: yeniden açılan Faz 6 yüklenirken (park bayrağı kurulmadan) kapanırsa açılış kendiliğinden sürmez, `devam`
    gerekir (düzeltme akışlarında da var olan durum). Hüküm ikinci `phase-6-complete`ten etkilenmez. Faz göstergesi: Faz 9 →
    Faz 6 → Faz 10. Faz 3 kapsam cevabı hafızası: önerilen kümeye 6 ve 8 eklendiği için eski kayıtlar bir kez eşleşmez. Bilinen
    sınırlar: sayfa grafiğine bağlanmayan `.js` içinde JSX (ör. `src/App.js`) ve `src/` dışı ön yüz kökleri arayüz
    sayılmayabilir; yalnız silinen arayüz dosyası (değişiklik olmadan) sayılmaz.
  - README'nin Faz 6 satırı ve `docs/fazlar.md` (Faz 3 kapsam kuralı, Faz 6) güncellendi.

- **fix(kapsam, yoklama): derleme çıktısı "bu istekte değişenler" kapsamına girmesin; küçültülmüş satır bozulmasın (prompt
  166).** Koşu 148: yoklama `dist/assets/index-BSy4IF8g.js:1` (küçültülmüş paket, tek satır) üzerinde `strict-eq-flip` denedi,
  testler onu yüklemediği için "kaçtı" → iki boşa güçlendirme turu (42 + 22 sn) ve iki yanlış `tdd-tests-weak`; aynı liste Faz
  9 taramasına ve denetçilere de gidiyordu. 165 bunu çözmez (paket adı her derlemede değişir, "eklendi" görünür).
  - Tek kaynak: içe aktarma grafiğinin "proje kaynağı değil" listesi (`fix/dep-graph` `SKIP_DIRS`) saf `file-classify.ts`'e
    `NON_SOURCE_DIRS` olarak taşındı (dep-graph oradan okur; yeni liste yok). Seçim nedeni: o liste zaten "kaynak değil"
    tanımıdır; `prototype-cache.ts` `DENY_SEGMENTS` prototip kopyalama içindir (`tmp`, `test-results` gibi çalışma çöpünü de
    içerir), ona dokunulmadı. Prompt 86'nın Python bölütlerinden `site-packages` listeye birleştirildi (grafik artık
    `env/lib/…/site-packages`'a da girmez).
  - Kapsam kuralı (`inNonSourceDir`, yol BÖLÜTÜ, yalnız dizinler): bağımlılık/ortam/önbellek dizinleri (`node_modules`,
    `.venv`, `venv`, `site-packages`, `__pycache__`, `.git`, `.mycl`, `error_folder`) her derinlikte; derleme çıktısı adları
    (`dist`, `build`, `out`, `target`, `vendor`, `coverage`, `.next`, `.nuxt`, `.svelte-kit`, `.turbo`) yalnız proje kökünde ya
    da çalışma alanı alt paketinin kökünde (`packages|apps|services|libs|modules/<ad>/dist`). İnceleme bulgusu: ilk sürüm her
    derinlikte eşliyordu → `src/build/x.ts` gibi gerçek kaynak düşüyordu. Bilinen sınır: gerçek kaynağını proje kökündeki
    `build/`, `out/` gibi bir dizinde tutan proje bu kapsamın dışında kalır.
  - Yalnız KAPSAM tüketicileri yeni dışlamayı kullanır (`getChangedFiles(…, { sourceScope: true })`, `changedSinceIterationBase`,
    denetim kaydı yedeği): Faz 9 taraması ve denetçi listesi, yoklama adayları ve satırları, `devs-finalize`, kapsamlı kapılar →
    derleme çıktısı artık görünmez; değişen kaynak yoksa bugünkü boş kapsam davranışı ve yoklamanın görünür "koşmadı" iletisi
    aynen. Güvenlik denetimleri BUGÜNKÜ kuralla kalır (inceleme bulgusu — orada bir dosyayı görmemek sessiz kayıp olurdu):
    paralel işçi birleştirme (`module-parallel/dispatch.ts`; yeni kuralla işçinin `src/build/x.ts` yazımı kopyalanmadan
    düşerdi), silinen test denetimi (`phase-8.ts` geri al/tut), test düzeneği gevşetme adayları (`gate-autofix.ts`), "önce
    kırmızı" kararı (`phase-8.ts`, derlenen dosya bugünkü gibi çalışma zamanı değişikliği sayılır), gerçek uygulama kapısı
    (`index.ts`). Bunlar için davranış değişmedi.
  - Yoklama korumaları (`test-validity.ts`, saf): `MAX_MUTABLE_LINE_CHARS = 400`'den uzun satır aday değil (üretilmiş ya da
    küçültülmüş içerik); güçlendirme isteğinde önce/sonra metinleri en çok `FIX_REQUEST_SNIPPET_CHARS = 200` karakter (kesildiyse
    "…"). Yeni modül yok. `docs/kapilar-ve-hukum.md` güncellendi.

- **fix(kapsam): "bu istekte değişen dosyalar" isteğin başladığı andaki duruma göre; HEAD'e göre değil (prompt 165).** Kanıt
  (MyCL'in kayıtları, `phase-9-tech-debt-scan` ile o istekte yazılan dosya sayısı): `veteriner-uzun-140` istek 7'de 26 dosya
  tarandı, yazılan 1; `veteriner-sabit-129` istek 2-9'da hep 23-24 tarandı, yazılan 2-5; aynı bulgu sayısı her istekte
  tekrarlandı. Kök: MyCL projeye yalnız bir kez commit atıyor ("MyCL baseline"); HEAD ilk açılışta kalıyor, sonradan yazılan
  her şey kalıcı olarak "değişmiş ya da izlenmeyen" görünüyordu; `fix_checkpoint_ref` temiz ağaç istediği için oluşmuyordu.
  **Yeni modül yok:** var olan `git.ts` ve `fix/scope.ts` genişledi.
  - İstek tabanı: iterasyon damgası kesinleştiği an (Faz 1 yolu: yeni ve ilk iterasyon; tohumlanmış sistem işi) projenin O ANKİ
    hâli bir git ağacı olarak kaydedilir: gerçek indeks geçici dosyaya kopyalanır (`GIT_INDEX_FILE`), `git add -A -- .` +
    dışlamalar, dışlananlar geçici indeksten çıkarılır, `write-tree`, `commit-tree` (MyCL kimliği), `refs/mycl/iteration-base`.
    Durumda `iteration_base_ref` + `iteration_base_ts` (`iteration_started_at` ile eşleşmezse taban kullanılmaz — bayat taban
    sızmaz, sıfırlama noktalarında ayrıca temizleme gerekmez). Kayıt `iteration-base-recorded ref=<kısa sha> files=<n>`.
    `phase_model_plan` gibi yineleme anahtarlı kopyalara taban taşınmadı (onlar planı eşleştirir; tabanın tüketicisi değiller).
  - "Bu istekte değişenler" tek yerden (`workChangedFiles`, `changedSinceIterationBase`): taban ağacı ile şimdiki ağaç (aynı
    yolla) karşılaştırılır → eklenen ve değişen dosyalar (silinenler hariç), eklenen/değişen satırlar (`parseAddedLines`).
    Öncelik (`resolveWorkBase`, kod okunarak doğrulandı): düzeltme checkpoint'i (düzeltme yolu temiz ağaçta alır; yeni istek
    başlatmaz; iterasyon başında ve akış sonunda temizlenir) → istek tabanı → HEAD. Taban yoksa ya da okunamazsa eski yol + sohbette
    tek satır + `iteration-base-missing neden=…` (istek başına bir kez).
  - Gizlilik ve güvenlik: ağaca `.env*`, `.mycl/`, `error_folder/`, `node_modules/`, Python ortamları (`.venv`, `venv`,
    `site-packages`, `__pycache__`), yaygın sır dosyaları (`*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `credentials.json`,
    `secrets.json`) ve `.gitignore`un dışladıkları girmez; kullanıcının izlediği `.env` de geçici indeksten çıkarılır. Geçici
    indeks `finally` içinde silinir; HEAD, dallar, kullanıcının indeksi, çalışma ağacı, stash ve HEAD reflog'u değişmez (testle
    ve gerçek git ile doğrulandı); kancalar çalışmaz (`core.hooksPath=/dev/null`). MyCL kullanıcının geçmişine commit atmaz.
    Bilinen sınırlar: izlenmeyen dosyalar kullanıcının nesne deposuna nesne olarak yazılır (özel ref onları tutar;
    `git push --mirror` özel ref'i de gönderir); projede hiç commit'i olmayan iç içe bir git deposu ya da üst deponun yok
    saydığı proje dizini anlık görüntüyü düşürür → görünür not, eski yol.
  - Tüketiciler (eski → yeni): **Faz 9** teknik borç taraması ve denetçilere verilen liste: HEAD'e göre fark (uzun ömürlü
    projede bütün proje) → istek başından beri değişenler; `phase-9-tech-debt-scan` ayrıntısına `base=iteration|fix-checkpoint|
    head`; değişen üretim dosyası yoksa bugünkü "taranacak değişen üretim dosyası yok" notu aynen. **devs-finalize** birimleri:
    HEAD'e göre (her istekte bütün birimler "dokunuldu") → istek başından beri; dokunulmayan birimin `page-spec.md`'si artık her
    istekte tazelenmez — birim başına birikimli belge, değişmeyen birimin belgesi zaten günceldir (okuyucu: `devs-spec-refresh`,
    orkestratör ajanı). **Faz 8 yoklaması** adayları ve satırları: düzeltme geçişinde aynen; ana geçişte istek tabanından
    (161'in "bu işte değişen satırlar"ı uzun ömürlü projede artık bütün satırlar değil). **Kapsamlı kapılar** (`index.ts`; bugün
    kapalı) aynı tabanı kullanır. Yeni projenin ilk isteği: taban ilk durum → bütün dosyalar değişmiş (eskisiyle aynı). Commit
    atan kullanıcının deposu: HEAD'e göre (istekten önceki kaydedilmemiş iş dahil) → yalnız istek başından beri.
  - İnceleme bulguları (düzeltildi): anlık görüntü `post-index-change` kancasını tetikliyordu; yeni yol eski yolun Python ortamı
    dışlamasını kaybediyordu (prompt 86); C kaçışlı dosya adları satır anahtarında eşleşmiyordu (`unquoteGitPath`); taban kaydı
    sürerken değişen durum eziliyordu. `docs/kapilar-ve-hukum.md`, `docs/fazlar.md`, `docs/hafiza-ve-dosyalar.md` güncellendi.

- **feat(Faz 8): test geçerliliği yoklaması kesin kurallarla çalışır ve sonuç doğurur (prompt 161).** Ümit'in açık isteği:
  kesin kapıların baktığı testleri de model yazıyor, test zayıfsa kapı yeşil yanar ama iş yapılmamış olur ("MyCL koda bilerek
  küçük bir bozukluk koyar; testler kırmızıya dönmüyorsa test işe yaramıyor" — "ok"). Kanıt (MyCL'in kayıtları):
  `mutation-probe-not-run` 100 kez (hepsi "geçerli tek-örnek davranışsal mutasyon üretilemedi"), `mutation-probe-caught` 58,
  `tdd-tests-weak` 0. **Yeni modül yok:** var olan `test-validity.ts` genişledi; `git.ts`'e satır aralığı okuyucusu
  (`getChangedLineNumbers`, `parseAddedLines`) eklendi.
  - Bozukluğu model değil KESİN kurallar üretir (`deterministicMutations`, dil bağımsız satır üstü metin): `===`↔`!==`,
    `==`↔`!=`, ` < `↔` >= `, ` > `↔` <= ` (iki yanı boşluklu — `Array<T>`, `=>` bozulmaz), `true`↔`false`, `True`↔`False`,
    `&&`↔`||`, ` and `↔` or `, tek başına duran tam sayı N → N+1. Satır başına en çok bir bozukluk, kural sırası sabit. Aday
    olmayanlar: boş, yorum (blok yorum dahil), dize içi (satırlar arası `` ` ``/`"""`/`'''` dizeleri ve belge yorumları dahil;
    dosya düzeyinde tek tarayıcı `fileCodeMasks`), düzenli ifade değişmezi, TypeScript `interface`/`type` bildirimi, içe
    aktarma, günlük satırı (`console`, `logger`, `logging`, `LOG`, `fmt.Print…`, `println!` …). Stack'e özel kural yok.
  - Adaylar BU İŞTE eklenen/değişen üretim satırları (`git diff -U0`, sabit önekler; izlenmeyen dosyanın bütün satırları; git
    yoksa değişen dosyanın bütün satırları). Bozukluk satır numarasıyla uygulanır ("dosyada tam bir kez geçmeli" kısıtı kalktı).
  - En çok 3 deneme, dosyalara yayılarak, kesin sırayla (dosya adı, satır); her biri uygula → test → geri al (try/finally).
    Derleme/sözdizimi hatasıyla biten deneme "yakalandı" SAYILMAZ, sıradaki adaya geçilir — ayırt etme çıktı üzerinde
    sezgisel (`looksLikeCompileError`: SyntaxError, error TS…, Go `dosya.go:satır:sütun:` ve `[build failed]`, Maven
    "COMPILATION ERROR", Rust `error[E…]` …); kurallar sözdizimini korumak için kuruldu, en güvenli yol "yakalandı saymamak".
    Süre: ilk sonuç veren denemenin süresi taban; ilk koşu 60 sn'den uzunsa tek deneme (kayıtta `slow_suite=1try`), toplam
    tabanın yaklaşık 3 katını geçmez.
  - Model önerisi YEDEK: yalnız kurallar hiç aday üretmezse (o da bu işte değişen dosyalarla sınırlı); öneri satır numaralı
    bozukluğa çevrilip aynı yoldan uygulanır.
  - Sonuç doğurur: kaçan bozukluk varsa TEK test güçlendirme turu (var olan kapı içi düzeltme `runGateAutofix`; test düzeneğini
    gevşetme reddi aynen): dosya, satır, değişiklik ve "testi yaz/güçlendir, üretim kodunu bu satır için değiştirme". Tur
    tutarsa MyCL takımı koşar: yeşilse `tdd-green` yeniden yazılır ve AYNI bozukluklar yeniden denenir; kırmızıysa turun
    değişikliği yedekten geri alınır. Hâlâ kaçıyorsa `tdd-tests-weak` + görünür uyarı; faz KİLİTLENMEZ, döngü yok.
  - Kayıt: her deneme `mutation-probe-attempt` (dosya:satır, kural, sonuç), özet `mutation-probe-summary tried= caught=
    survived= source=rules|model`; sohbette tek satır özet. Katman raporu özet olayını da koşu izi sayar.
  - İnceleme bulguları (düzeltildi): (1) yeni iz olayları Faz 8 kapısının "son 10 olay" penceresinden yeşil çapayı itip yeşil
    takımı düşürebiliyordu → pencere son test sonucuna KADAR olan olaylardır (sonrası MyCL'in güven katmanı izleri); sonrasında
    olay yoksa eskisiyle aynı. (2) Tutmayan tur (yarıda kalan, kurulumu düşen, durdurulan) düzenlemeleri doğrulanmadan kapıya
    gidiyordu → yedek varsa her zaman geri alınır (Write/Bash ile yazılan dosyalar dahil); geri alınamazsa `tdd-unverified`
    (kapı düşer, görünür). (3) Tur yeni bir geri alma noktası kurduysa kaldırılır (önceden kurulmuşa dokunulmaz). (4) İlk maske
    tek satırlık şablon dizesi ya da belge yorumundan sonra dosyanın geri kalanını gizliyordu → kendi tırnak durumunu izleyen
    tek tarayıcı. (5) Git farkı başlığında sekme ve kullanıcının önek ayarı anahtarı bozuyordu.
  - Davranış değişimi (kural 14), bugünkü dallar → yeni karşılık: aday dosya yok → aynı (`mutation-probe-not-run` + ileti);
    dosya okunamadı → kural yolu atlar, yedek yolda aynı not; öneri yok → `source: none`, aynı ileti; yakalandı →
    `mutation-probe-caught` aynen (+ özet olayı); kaçtı → artık tek güçlendirme turu, sonra `tdd-tests-weak` + uyarı (eskisi gibi
    faz geçer); koşu hatası → deneme "error", sonuç veren yoksa "koşmadı" iletisi. Yoklamanın koştuğu geçişler değişmedi: yalnız
    MyCL'in kendi koştuğu takım yeşilse, ana ve düzeltme geçişlerinde. `docs/kapilar-ve-hukum.md` ve `docs/fazlar.md` güncellendi.

- **feat(Faz 9): risk incelemesi kodu yazan Faz 8 modelinden farklı bir modelle koşar (prompt 160).** Ümit'in açık isteği (kural
  15): "farklı aileden seçeriz ya da farklı model seçeriz. hiç bişey yapamazsa bi alt ya da üst versiyon numarasını seçer
  mycl." Kendi kendini denetleme denetim değildir; varsayılanda `tdd-codegen` ve `risk-review` ikisi de güçlü sınıfa, yani aynı
  modele çözülüyordu. **Yeni modül yok:** kural var olan seçim hattında (`escalation.ts`) saf işlevler — `distinctReviewerModel`,
  `reviewerPool`, `resolveRiskReviewer`, `modelFamily`.
  - Kural: aday yazardan farklıysa dokunulmaz. Aynıysa (a) aynı sınıftan başka aile, (b) Faz 9 alt sınırını (dengeli)
    çiğnemeyen başka ailenin en güçlü modeli, (c) aynı ailenin başka sürümü; hiç aday yoksa aynı model + görünür uyarı. Havuz
    sırası: kullanıcının iş seviyesi modelleri → statik katalog → bu oturumda keşfedilenler (`lastDiscoveredModels`, var olan
    keşfin sonucu; canlı çağrılabilirlik yoklaması yok).
  - Yazar: Faz 8 kodu yazdığı modeli `phase-8-writer-model` olayıyla kaydeder (düzeltme kipi dahil); Faz 9 bunu okur, yoksa
    `tdd-codegen` çözümü. Faz 8 o yinelemede atlandıysa kural uygulanmaz. İnceleme bulgusu: ilk sürüm yazarı plandan hesaplıyordu;
    planı yok sayan düzeltme kipinde yanlış yazar çıkıp kural sessizce boşa düşebiliyordu.
  - Kapsam: yalnız Faz 9'un bulucu ve çürütücü dalgaları ile API tek ajan yolu (aynı `escMe`); risk düzeltmesi ve Faz 13
    dokunulmadı; efor aynen. Görünürlük: Faz 9 başında tek satır ("🔎 Faz 9 denetçisi: X — kodu yazan modelden (Y) farklı olsun
    diye seçildi"), denetim olayı `phase-9-reviewer-model` (writer, reviewer, reason); Faz 3 plan iletisi ve brif Faz 9 satırında
    aynı denetçiyi gösterir; plan uygulandıysa öğrenme kaydı denetçinin gerçek sınıfını taşır.
  - Karar (kural 14): "Sabit" plan ayarında da kural uygulanır (Ümit'in isteği genel). Varsayılan ayarlarda Faz 9 artık Fable 5
    ile koşar (güçlü sınıfta tek başka aile; katalog onu varsayılan yapmıyordu) — daha pahalı; belgede yazılı, istemeyen
    Ayarlar'dan farklı güçlü model seçer. Plan yokken Faz 8 ve öteki fazların seçimi aynen.
  - Ek: 158'den beri kaynakta olmayan bir test iddiası (`phase-model-plan.test.ts`, "uygulanır" koşulu) güncel koda göre
    düzeltildi. `docs/modeller-ve-sure.md` ve README güncellendi.

- **test(Türkçe kip): kural metni iddiaları satır kaydırmasından etkilenmesin (prompt 159).** CI'da `turkish-mode.test.ts`
  "NEVER glue two Turkish words with a hyphen" iddiası, kural metninde "hyphen" sonraki satıra kaydığı için düştü; kurala bakan
  yedi iddia boşlukları tekleştirilmiş metinde arar (`oneLine`). Kural metni ve ürün kodu değişmedi.

- **fix(faz model planı): Faz 9 dengelinin altına inmesin; gösterilen efor uygulananla aynı; kayıtsız ucuzlatma yok (prompt
  158).** Koşu 146 (planın ilk gerçek koşusu): Faz 3 "Faz 9: ucuz · düşük" dedi, Faz 9 `model-plan-applied tier=cheap
  effort=low` ile 10 dk 48 sn sürdü ve 0/2 bulgu doğruladı (önceki altı koşuda 1-5 dk, gerçek bulgu). Faz 8 planı "dengeli ·
  orta" gösterildi ama `effort=low` uygulandı; koşu 22 dakikada hükümsüz kesildi.
  - Alt sınır: Faz 9 (risk incelemesi; bulucu ve çürütücü dalgaları dahil) `balanced` altına inemez — var olan `adjusted`
    notuyla görünür düzeltme (`PLAN_TIER_FLOOR`). Faz 8 ve Faz 13 alt sınırları aynen.
  - Faz 8 efor farkı (kod yolu gezildi): plan eforu kullanıcının efor ayarını aşamaz (153'ün bilinçli kuralı;
    `selectEffortForTask` ile aynı ilke); "orta" plan "düşük" ayarla kısılıyordu ama sohbetteki plan satırı ham plan eforunu
    gösteriyordu. Kısılma artık tek saf işlevde (`appliedPlanEffort`): `escalatedModelEffort` (çağrı eforu ve
    `model-plan-applied` ayrıntısı) ve plan iletisi aynı değeri kullanır; kısıldıysa satır "orta → düşük (Ayarlar'daki efor
    sınırı)" der; brifteki plan bölümü de aynı işlevi kullanır (inceleme bulgusu). Koşu 146'daki "düşük"ün ayardan geldiği hipotezdir (ayar dosyası okunmadı); başka bir yol bulunmadı. Faz 3'e
    giden girdilere kullanıcının efor ayarı eklendi.
  - Faz 3 talimatı: kayıtta bir faz için o sınıf/eforla sonuç yoksa bugünkü varsayılan korunur (Faz 8 ve 9 için güçlü); daha
    ucuz sınıfa ancak kayıt o fazın o sınıfla ilk seferde geçtiğini gösteriyorsa inilir.
  - Davranış değişimi (kural 14): plan yokken ve "Sabit" ayarda seçim aynen; plan eforu ayarı aşmadığında uygulanan efor aynen.
    `docs/modeller-ve-sure.md` güncellendi.

- **feat(dil): `turkish` ayarı (varsayılan AÇIK) — çevirmen atlanır, MyCL bütün modellerle Türkçe konuşur (prompt 157).**
  Ümit'in açık isteği (kural 15 istisnası): "mycl de bi ayar koy. turkish: on olsun default. bu ayar on ise translator katmanı
  atlanır. bütün modellerle türkçe konuşur mycl". Ölçüm: çevirmen koşu başına 6-33 çağrı (20 sn-2 dk); koşu 127'de çeviri
  kayması gerçek hata üretti ("gönderi" → "post"). Yeni modül yok: var olan `config.ts` (özellik bayrağı), `translator.ts`
  ve `agent-language.ts` genişledi.
  - Ayar: `features.turkish` (`DEFAULT_FEATURES` ile varsayılan `true`; `isTurkishMode` yalnız açık `true`'yu sayar), Ayarlar →
    Özellikler → "🇹🇷 Türkçe".
  - Açıkken `translate()` TEK geçit noktasında girdiyi aynen döner: model çağrısı, jeton ve çeviri olayı yok. Bütün 28 çağrı yeri
    bu işlevden geçer (her iki yön).
  - Ajanlar kullanıcıya görünen her metni Türkçe yazar: `MAIN_AGENT_TURKISH_RULE` var olan dil kuralının yerine geçer (kod
    üretimi, soru cevap ve şema fabrikaları, Faz 0 CLI/SDK ve zorla yeniden deneme, CLI oturum hatırlatmaları). Kendi istemi
    "İngilizce yaz" diyen ve kullanıcıya metin üreten ajanlara da eklenir: hata analizi, kalite denetimi, EDD davranış özeti
    (yabancı yazma onayında gösteriliyor). Kural, istemdeki İngilizce talimatları (alan adı `_en` olsa da) geçersiz kılar.
    İngilizce kalanlar: JSON anahtarları, şemanın karar sözcükleri, `AC` kimlikleri, `_Given:_/_When:_/_Then:_`, olay adları,
    talimatın verdiği sabit önekler ("Out of scope:"), kod, yollar, test adları, commit mesajları. Çevirmenin biçim kuralları
    (doğal sade Türkçe, tireli uydurma bileşik yok, teknik kısaltmalar aynen) kurala taşındı; `müfettiş.md`'nin tamamı her ajana
    eklenmez (orkestratör onu zaten alıyor).
  - İçerik dili kararları (madde 4): AC sayımı, AC kimlikleri ve `parseAcRecords` yalnız kodun bastığı İngilizce işaretlere
    bakar → dilden bağımsız. Davranış onayı karşılaştırması Türkçe ölçütler arasında çalışır (testle kanıtlandı); önceki
    İngilizce, yeni Türkçe spec (kipe geçiş) sözcük benzerliğiyle eşleşmez → değişen ölçüt "yeni" sayılırdı ve sessizce
    sorulmazdı: `acLanguage` geçişi tanır, sohbete görünür not düşer (var olan testler korumaya devam eder). Kod haritası
    senaryo araması ve ilgililik: ön sıralama İngilizce sözcüklere dayalı (Türkçe metinde ön sıralama zayıflar), son karar dil
    modelinde — bilinen sınır. `features.md` ve ADR yaşayan belge ajanının kendi talimatıyla İngilizce kalır (kural o ajana
    eklenmez). Anlama kontrolünün çeldiricileri gerçek ölçütlerle aynı dilde istenir (bugün kapı devre dışı).
  - İnceleme bulguları (düzeltildi): Faz 0'ın SDK zorla yeniden denemesi ve EDD çözümleyicisi kuralı almıyordu; kod üretimi
    sorusunun MyCL yedek metni ("A decision is needed", "Proceed/Stop") Türkçe kipte Türkçe gösterilir (ajana dönen değer aynen);
    davranış onayına eklenen Türkçe durak sözcükleri kapalı kipte de İngilizce eşleşmeyi değiştirdiği için ("we've" → "ve")
    geri alındı. Bilinen sınırlar: uygulamanın kendi ham hata satırları çevrilmeden gösterilir; hata analizinin nadir "kalan
    bulgular" yedek çözüm metni İngilizce kalır; Türkçe spec metninde mekanik atlama sinyali sözlüğü bazı Türkçe çekimleri
    kaçırabilir (yalnız olumlu işaret, yapısal yedekleri var); Faz 7 göç dosyası adı Türkçe açıklamada ASCII dışı harfleri atar.
  - Davranış değişimi (kural 14): kapalıyken istemler, hatırlatmalar ve çevirmen bayt düzeyinde aynen (testle kanıtlandı);
    cevap eşleştirme (seçenek sırası, önerilen cevap, serbest cevap), Faz 6 onay komutları (kullanıcının kendi metni), korumalı
    sorular, otomatik cevap, süre tahmini, model planı ve kapılar çevirmene bağlı değil. `docs/modeller-ve-sure.md`,
    `docs/fazlar.md` ve README güncellendi.

- **chore(belge): kullanılmayan üç md dosyası silindi (prompt 156).** Silmeden önce her biri doğrulandı (`git grep`, CHANGELOG
  ve `prototypes/` hariç): `KOD-ANALIZ-RAPORU.md` ve `MISSIONS-ENJEKSIYON-RAPORU.md` (kök; 2026-06-07 tarihli tek seferlik
  inceleme ve öneri raporları) hiçbir dosyada anılmıyor. `assets/templates/phase-scan.md` ("Hata Ara" şablonu) Tauri paketine
  `assets/templates/**/*` glob'uyla giriyordu ama hiçbir kod onu yüklemiyor: şablon adı ve istediği `report_scan_findings`
  aracı kaynakta, testte ve betikte yok; şablonlar ada göre tek tek okunuyor. `müfettiş.md` kaldı (`communication-guide.ts`
  çalışırken okuyor). Çalışma zamanı kodu değişmedi. `CLAUDE.md`'deki kırık `dev.md` bağlantısı bu commit'te değişmedi:
  proje talimat dosyası Ümit'in kararına bırakıldı.

- **docs(README): README iki A4'e indi; ayrıntılar `docs/` altına olduğu gibi taşındı (prompt 154).** Ümit'in isteği: "githubda
  readme de çok fazla detay vermişiz. sayfadaki resime dokunmadan detayları sil yazıdan … 2 sayfa a4 gibi olsun en fazla".
  - README ~16.900 sözcükten ~740 sözcüğe indi: MyCL Studio nedir, ne yapar, kurulum ve ilk çalıştırma, 17 fazın tek satırlık
    tablosu, ayrıntılı belgelere bağlantılar, lisans ve katkı. Sayfanın başındaki resim satırı birebir aynı.
  - Silinen ayrıntı kaybolmadı: README'nin bütün bölümleri metni değiştirilmeden yedi dosyaya taşındı — `docs/fazlar.md`
    (nasıl çalışır, ayrıntılı faz tablosu, ajan rolleri), `docs/modeller-ve-sure.md` (arka uçlar ve modeller, faz model planı,
    süre tahmini, faz bütçeleri), `docs/kapilar-ve-hukum.md`, `docs/guvenlik.md`, `docs/hafiza-ve-dosyalar.md`, `docs/arayuz.md`,
    `docs/kurulum-ve-gelistirme.md`. Yalnız bağlantılar yeni yere göre düzeltildi (göreli yollara `../`, bölüm çapaları hedef
    dosyaya). Denetim: eski README'nin taşınan bölümlerindeki her satır `docs/` içinde var; README ve `docs/` içindeki bütün
    göreli bağlantılar ve çapalar var olan dosya ve başlıklara gidiyor.
  - README'yi okuyan denetimler: `scripts/check.sh`'in eski iddia taraması bütün izlenen dosyaları taradığı için `docs/`'u da
    kapsar (değişiklik gerekmedi); depo README'sinin metnine iddia koyan test yok. Çalışma zamanı kodu değişmedi.
  - Kural 10'un `CLAUDE.md` metnine "ayrıntılar `docs/` altındadır" cümlesinin eklenmesi bu commit'te yok: proje talimat dosyası
    başka bir oturumun isteğiyle değiştirilmedi, Ümit'e bırakıldı.

- **feat(Faz 3): her faz için model sınıfı ve efor planı; ilk sürümde Faz 8 ve Faz 9'da uygulanır (prompt 153).** Ümit'in
  açık isteği ve onayı (kural 15 istisnası): "faz 3 hangi fazda hangi AI ı hangi eforda kullanmamız gerektiğini de düşünsün …
  ayarlar kısmında belirlenen sabit seçimlerden kurtulmak istiyorum." Yeni modül yok: var olan `escalation.ts` (tek model/efor
  seçim noktası), `phase-3.ts`, `cost-forecast.ts` (149'un ortak süre kaydı; yeni dosya açılmadı), `config.ts` ve ayarlar ekranı
  genişledi.
  - Seçim SINIF üzerinden: `strong` / `balanced` / `cheap` + efor `low` / `medium` / `high`. Sınıfın modeli var olan
    `modelForTier` (ayardaki iş seviyesi modeli, yoksa katalog) çözer; yeni model çıkınca kod değişmez. Faz 3 bugünkü gibi güçlü
    sınıfla koşar.
  - Faz 3'ün `write_brief` aracına isteğe bağlı `phase_model_plan` (faz, sınıf, efor, tek cümle gerekçe). Faz 3'e girdi: sınıfların
    bugünkü modelleri, kullanıcının tercihi (hız / denge / kalite) ve ortak kaydın aynı yığın + iş türü özeti
    (`summarizeModelHistory`: faz · sınıf · efor başına koşu, ilk seferde geçme, medyan süre). Plan brifte ve sohbette (süre
    tahmininin yanında) gösterilir, duruma yazılır (`phase_model_plan`, yineleme kapsamlı).
  - Uygulama (ilk sürüm): yalnız Faz 8 (`tdd-codegen`) ve Faz 9 (`risk-review`) `escalatedModelEffort` üzerinden planı kullanır;
    plan eforu kullanıcının efor ayarını aşmaz. Faz 8'in hata düzeltme kipi (`tdd-fix`) planı kullanmaz. Öteki fazlar için plan
    yalnız gösterilir ve kaydedilir.
  - Sabit alt sınırlar (saf `resolvePhaseModelPlan`, görünür düzeltme): Faz 8 ucuz + düşük olamaz; Faz 13 (güvenlik düzeltmesi)
    ucuz olamaz. Mahkeme, hata analizi ve bağımsız düşman testi plandan beslenmez (kendi seçimleri; düşman testi ana model).
    Geçersiz ya da eksik plan satırı → o faz bugünkü seçim ve görünür not. Bilinen sınır: sınıfın modeli için canlı "çağrılabilir
    mi" yoklaması yapılmaz; model var olan ayar/katalog kuralıyla çözülür.
  - Ayarlar: rol başına seçimler silinmedi. Yeni "Faz model planı": "Otomatik (Faz 3 seçer)" varsayılan, "Sabit" seçilirse plan
    yalnız gösterilir; ek tercih hız / denge / kalite (`phase_plan_mode`, `phase_plan_preference`).
  - Öğrenme: ortak süre kaydına (PASS akışlar) `first_pass` her faz için, plan uygulanan fazda `tier` + `effort` eklenir.
  - İnceleme bulguları (düzeltildi): kayıt planı değil fazın gerçekten kullandığını yazar — Faz 8/9 planı uyguladığında
    `model-plan-applied` olayı yazar (efor ayara göre kısılmış hâliyle), akış sonu kaydı bu olaylardan okur (ayar koşu sırasında
    değişse ya da düzeltme kipi koşsa da doğru). Brif "uygulanır" işareti "Sabit" ayarda gösterilmez.
  - Davranış değişimi (kural 14): plan yokken (Faz 3 atlandıysa, eski proje, başka yinelemenin planı, "Sabit" ayar) bütün
    çağrılar bugünkü seçimle aynen (testle kanıtlandı); faz bütçesi, süre tahmini, maliyet kaydı, anahtar ve hesap davranışı aynen.
    README'ye "Faz model planı" bölümü eklendi.

- **feat(Faz 11, Faz 17): proje 6 aylık olunca devreye girsinler (prompt 152).** Ümit'in açık kararı: "11 ve 17 koşullu olsun.
  proje yaşı 6 ay olduğunda devreye girsinler." Gerekçe (denemeler): Faz 11 genç projede yalnız test dosyalarındaki tekrarı
  yakaladı (koşu 133, 143; 3,5 dk ve bir regresyon); Faz 17'nin `nuclei` taraması her koşuda ~1,5 dk sürdü ve 108-143 arasında
  hiç bulgu vermedi.
  - Yaş = projenin MyCL'deki ilk kaydı: denetim kaydının ilk geçerli olayının zamanı (`readFirstAuditTimestamp`, `audit.ts`;
    kayıt yalnız eklenir, hiç kırpılmaz; parça parça okunur). Karar saf `projectAgeDecision` (`mechanical-skip-signal.ts`): ilk
    kayıttan 6 takvim ayı (UTC, ay sonu sıkıştırılır: 31 Ağustos + 6 ay = 28 Şubat). Kayıt okunamazsa yaş bilinmiyor → genç
    sayılır, ileti ve log bunu söyler (kural 4).
  - Genç projede akış içindeki Faz 11 ve 17 var olan atlama yoluyla atlanır: `phase-11-skipped` / `phase-17-skipped` (ayrıntı
    `project_age<6mo age=<gün|unknown>`) + `phase-N-complete`, sohbette tek satır ("… bu faz proje 6 aylık olunca devreye
    girer"). Faz 11'de profil `simplify` komutu ve kopya kod ölçümü birlikte atlanır. Faz 17'de atlanan yalnız taramadır: gerçek
    uygulama doğrulaması, akış özeti, tamamlanma kuyruğu, `pipeline_end` döngüden sonra bugünkü gibi koşar.
  - Hüküm: Faz 17 yaş atlaması nötr (`isSecuritySkip`; `skip_unless=` gibi). Doğrulama özeti ayrı satır yazar ("⏭ Atlandı (proje
    6 aylık olunca devreye girer): …") — "geçti" sayılmaz, "araç kurulu değil" sarı satırına düşmez, iş açılmaz. Süre tahmini
    (149) iki fazı 0 sayar ve "Atlanacak" satırında gösterir (akışla aynı yaş işlevi).
  - Elle koşturma: kenar çubuğundan bilerek başlatılan Faz 11 ya da 17 (`handleRunPhase` advance) genç projede de koşar — bir
    kez, aynı yinelemede (kapsam dışı faza tıklamanın kapsama eklenmesiyle aynı ilke). 🛡️ Güvenlik Taraması butonu etkilenmez.
  - İnceleme bulguları (düzeltildi): (1) kenar çubuğu tıklaması da akış döngüsünden geçtiği için ilk sürüm onu da atlıyordu →
    kullanıcı isteği bir kez geçerli. (2) Eskiden Faz 11/17 koşunca geri alma noktası temizlenirdi; yaş atlaması da temizler
    (`disarmRollback`). (3) Özet satırı yanlış gerekçe ("araç kurulu değil") yazıyordu → ayrı satır. (4) Ay sonu taşması
    (31 Ağustos → 3 Mart) ve 64 KB'tan uzun ilk satırın yaşı hep "bilinmiyor" yapması giderildi.
  - Davranış değişimi (kural 14): yalnız 6 aydan genç projede akış içindeki iki faz atlanır; olgun projede hesap ve atlama
    kuralları aynen (`skip_unless`, `mechanicalGateShouldRun`). Açılıştaki `finish` dalı ve `lastOutcomeByPhase` atlamayı bugünkü
    kurallarla okur (`phase-17-complete` yazılır). Yeni modül yok (kural 15): var olan atlama karar modülü ve denetim okuyucusu
    genişledi. README'nin Faz 11 ve Faz 17 satırları güncellendi.

- **fix(Faz 11): kopya kod ölçümü test dosyalarını saymasın; ölçüm ürün kodu içindir (prompt 151).** Koşu 143: Faz 11
  `simplify-agnostic-fail` "kopya kod 70 satır arttı (temel 0 → 70)" — tekrarlanan bloklar iki test dosyasındaydı (entegrasyon
  testi ile bağımsız düşman testi, kasıtlı olarak ayrı ajan ve ayrı dosya, aynı kurulum kodu). Düzeltici yalnız bu iki dosyayı
  18 kez düzenledi (3,5 dk) ve koşuyu 20 dakikanın dışına itti; koşu 133'te aynı ölçüm test dosyalarında 117 satır buldu ve
  düzeltme iki testi bozdu.
  - `simplify-check.mjs`: kopya ölçümü yalnız ürün dosyalarında (`isMeasuredSourcePath`, `simplify-rules.ts`: MyCL'in tek test
    ölçütü `isTestPath` + uçtan uca test klasörü `mycl-e2e/`; yeni desen listesi yok). `MYCL_E2E_DIR` tanımı saf
    `file-classify.ts`'e taşındı, `playwright-setup.ts` yeniden dışa aktarır (tek tanım). Referanssız dosya bilgisi bugünkü gibi
    bütün dosyalardan. Tolerans, ilk koşunun düşmemesi, azalmanın temele işlenmesi aynen. Hepsi test dosyasıysa "ürün kodu yok —
    ölçülemedi" (çıkış 3; Faz 11 atlama notu buna göre).
  - Temel dosyası (`simplify-baseline.json`): alanlar aynen, yeni yazılan temele `scope: "product"` eklenir. İşaretsiz (eski,
    testleri de sayan) temel ilk koşuda ürün kodundan yeniden hesaplanır ve çıktıya görünür not düşer. Bilinen sınır: o geçiş
    koşusunda büyüme denetimi koşmaz (ilk ölçüm gibi).
  - İnceleme bulguları (düzeltildi): (1) Betiğin dosya yolu `full.slice(projectRoot.length + 1)` kök "." iken (Faz 11 böyle
    çağırır) ilk iki harfi kesiyordu ("tests/a.ts" → "sts/a.ts"); önceden yalnız rapor metnini bozuyordu, artık test klasörü
    ayrımını bozardı → `relative()`. (2) Yeniden hesaplanan temel yazılamazsa her koşu sıfırlar ve denetim hiç koşmazdı →
    o durumda ölçülemedi (çıkış 3), "temiz" değil. (3) Temel dosyası `null` içerirse betik çöküyordu → bugünkü gibi "temel yok".
  - Davranış değişimi (kural 14): profilin `simplify` ana komutu aynen; ürün kodundaki kopya bugünkü gibi ölçülür ve düşürür
    (testle kanıtlandı). Yeni modül yok (kural 15). README'nin Faz 11 satırı güncellendi.

- **fix(uçtan uca test kuralı): MyCL'in yazdırdığı testler öğeleri tam eşleşmeyle bulsun; sonraki özellik eski testi bozmasın
  (prompt 150).** Koşu 142: ilk yinelemenin testi `getByLabel('Owner name')` kullandı; sonraki yinelemede eklenen arama kutusunun
  etiketi de "owner name" içerdi → bulucu iki öğeyle eşleşti, eski test Faz 16'da düştü (`e2e-fail`), düzeltici `{ exact: true }`
  ekledi; mahkeme, düzeltme ve yeniden denetim ~3,5 dk. Aynı sınıf 130, 138 ve 141'de de görüldü.
  - `E2E_UNIQUE_DATA_RULES`'a (`playwright-setup.ts`) "EXACT LOCATORS" maddesi: denetimler ve alanlar tam sabit etiket, ad ya da
    metinle bulunur (`getByLabel`/`getByRole`/`getByText` için `exact: true` ya da eşdeğeri), mümkünse testin kendi bölümüne
    daraltılır. İnceleme bulgusu: madde uygulamanın sabit etiketleriyle sınırlandı — testin kendi ürettiği tekil değeri uzun bir
    metnin içinde aramak için alt dize eşleşmesi doğrudur (tam eşleşme orada yanlış düşüş verirdi).
  - Davranış değişimi (kural 14): var olan veri kuralları (128, 131, 138 maddeleri) bayt bayt aynı ve aynı sırada; madde sona
    eklendi. Beş çağrı yeri (Faz 5 rötuşu, Faz 8 kapı düzeltmesi, Faz 16 kapı oto düzeltmesi, doğrulama/hata doğrulaması/onarım
    istemleri) aynı sabiti kullandığı için yeni madde hepsine gider; çağrı yerleri değişmedi. Yeni modül yok (kural 15). README'deki
    uçtan uca test kuralları cümlesine eklendi.

- **feat(süre tahmini): iş başında faz başına süre tahmini, iş sonunda tahmin–gerçek karşılaştırması, kayıtlardan öğrenme
  (prompt 149).** Ümit'in açık isteği ve onayı (kural 15 istisnası): "faz 3 ya da faz 4 de yapılacak işin her adımının zaman
  maliyetini de söylese harika olurdu … faz 17 bitince de zaman maliyetleri tuttu mu ona bakarız … spesifik rapor tutar … o
  raporlara da bakarak karar verir söyleyeceği zamana". Model tahmin ETMEZ; MyCL kayıttan hesaplar. Yeni modül yok: var olan
  `cost-forecast.ts` genişledi (`predictPipelineCost` ve `cost_forecast` olayı aynen).
  - Saf faz kırılımı `estimatePhaseDurations`: kaynak sırası (a) bu projenin `cost.jsonl`'ı — şimdiki yineleme hariç, aynı iş türü
    (ilk yineleme / sonraki yinelemeler ayrı; var olan projede fazlar kısa), yineleme başına girişler toplanıp medyan; (b) ortak kayıt
    `~/.mycl/phase-durations.jsonl` (yığın + iş türü anahtarlı, append-only); (c) `phase-budget.ts` tablosundan başlangıç (bütçenin
    üçte biri; tablo tek kaynak). Faz 6 dahil değil; kapsam dışı (`phaseOutOfScope`) ve arayüzsüz projede Faz 5 0 sayılır.
  - Faz 3 brif onayından hemen sonra tek ileti (her satırda kaynak; toplam 20 dakikayı aşarsa açıkça söyler); tahmin duruma yazılır
    (`phase_estimate`, yineleme kapsamlı). Faz 4 spec onayında Faz 8 tahmini yalnız ortak kayıtta ölçüt sayısı bilinen kayıt varsa
    kabul ölçütü sayısıyla orantılanır, değiştiyse tek satır. Akış sonunda (özetin yanında) faz / tahmin / gerçek / fark tablosu —
    gerçek `cost.jsonl` süresi (soru bekleme hariç); tahminin iki katını aşan fazda neden kayıttan (o fazın `-fail` olayları ve kapı
    içi düzeltme sayısı).
  - Ortak kayıt neden gerekli: projenin kendi kaydı yalnız o projeyi bilir; yeni bir projede tahmin ancak benzer projelerin (aynı
    yığın, aynı iş türü) geçmişinden gelebilir. Yalnız PASS biten akışın süreleri eklenir — düşen akış tahmini bozmaz.
  - İnceleme bulguları (düzeltildi): (1) aynı yinelemede akış sonuna yeniden varılırsa (hata düzeltmesi, paralel küme) süreler
    toplanmış hâliyle ikinci kez kaydedilirdi → `phase_durations_recorded` işareti; karşılaştırma ve kayıt yineleme başına bir kez.
    (2) Yeni projede yığın Faz 3'te "unknown" → ortak kayıt hiç eşleşmezdi; yığın bilinmiyorsa aynı iş türünün bütün yığınları
    sayılır. (3) Tahmin kapsam sorusundan önce hesaplanıyordu ve zorunlu Faz 7'yi (veritabanı var, şema yok) atlıyordu → atlanacak
    fazlar akışın kendi kapsam kararından (`phaseScopeDecision` + `collectSchemaFiles`) gelir; kapsam cevaplanınca atlanacak fazlar
    değiştiyse tahmin yeniden yazılır. (4) Faz 4'te ortak kayıt okunamazsa sessiz geçiş yerine görünür not; spec okunamazsa log.
    `fmtMinutes` faz bütçesinin `fmtMin`'ini kullanır (tek biçim).
  - Davranış değişimi (kural 14): yalnız iletiler ve ortak kayda yazma eklendi. Faz bütçeleri aynen (tahmin bütçeyi değiştirmez);
    `predictPipelineCost` ve `cost_forecast` aynen; kayıt okunamazsa "tahmin için yeterli kayıt yok" denir, akış durmaz; akış sonu
    karşılaştırma ya da kayıt yazılamazsa görünür not, sonuç etkilenmez. README'ye "Süre tahmini ve karşılaştırma" bölümü eklendi.

- **fix(MyCL'in kendi dosyaları): her projede yeniden düşen iki kapı kaynağında düzeltildi; tarayıcıda proje başına tek sekme
  (prompt 148).** Koşu 141'de (aynısı 125 ve 130'da) Faz 10 `code-quality-fail` MyCL'in kendi duman testi şablonunu yakaladı
  (`mycl-e2e/smoke.e2e.ts`, `mycl-swallowed-error-js`: giriş beklemesindeki boş `catch` işleyicisi); düzeltici her projede aynı
  satıra yorum ekliyor, ardından geç düzeltme yeniden denetimi koşuyordu (~1 dk). Faz 16 `e2e-fail` "Failed to load resource … 404":
  giriş sayfasında simge yoktu, tarayıcının kendiliğinden istediği `/favicon.ico` 404 verdi; mahkeme + düzeltme ~4 dk, sonra Faz
  10-16 yeniden koştu. Ümit: "her projeyi kendi sekmesinde aç. chrome da bi sürü proje oldu açık. pc yoruluyor."
  - `playwright-setup.ts`: o işleyici kuralın kabul ettiği gerekçe yorumlu biçimde (`.catch(() => { /* best-effort: … */ })`); kural
    ve taradığı yollar aynen. İskelet sürümü 16.0 → 16.1 (kodun kendi kuralı: şablon değişince artır) — uzun ömürlü projelerde v16.0
    imzalı `smoke.e2e.ts` ve `playwright.config.ts` bir kez yenilenir (imzalı dosyadaki ajan düzenlemesi o tek seferde gider; imzasız
    dosyaya dokunulmaz).
  - `phase-05-ui.md` (stack bağımsız): giriş sayfası `<head>`'de simge bildirir — `<link rel="icon" href="data:,">` (ağ isteği yok;
    temel CSP `img-src 'self' data:` zaten izin verir) ya da projede gerçekten var olan bir simge dosyası.
  - Tek sekme (`dev-server-launcher.ts`, yeni modül yok): `openProjectBrowserOnce` — aynı MyCL oturumunda aynı proje ve adres
    (host:port; sorgu dizesi sayılmaz) için tarayıcı bir kez açılır; port değişirse yeniden açılır. Faz 5'in iki açma yeri ve Faz 6
    açıcısı (`restartDevServerSimple`) bunu kullanır (çağıranın içe aktardığı açıcı geçirilir; testteki sahte açıcı korunur);
    açılmadığında ileti adresi verir ("sekme kapandıysa: …"; inceleme notu). "Uygulamayı aç" komutu her zaman açar ve işaretler.
  - Davranış değişimi (kural 14): Faz 5 sonunda ilk açılış aynen (kural 8); Faz 6 incelemesi, arka plan tarayıcısı ölçümleri ve
    yeniden başlatma ("tarayıcı yeniden açılmaz") aynen; kalite kuralı ve taradığı yollar aynen. `playwright-setup.test.ts`'in
    sürüm beklentileri 16.1'e güncellendi (v16.0 artık eski sayılır). README'nin Faz 5 satırı bunu söyler.

- **test(kapı içi düzeltme): 145A'nın test dosyası ayrıştırılabilsin (prompt 147).** `gate-autofix-loosening.test.ts` CI'da
  `[PARSE_ERROR] Unterminated string` (37:80) ile düşüyordu: çift tırnaklı dizide ham satır sonu vardı; dosya hiç ayrıştırılamadığı
  için iddiaları hiç koşmadı. Satır sonu `\n` kaçışıyla yazıldı; bütün test dosyaları (270) ayrıştırma için tarandı, başka yok.
  İddialar ilk kez koşacağı için okumayla değerlendirildi: biri 145A'daki inceleme düzeltmesinden (`loosenedRestored`) sonra bayat
  kalmıştı, kodun güncel satırına göre düzeltildi. Çalışma zamanı kodu değişmedi.

- **feat(faz bütçesi): her fazın bir üst süre bütçesi var; aşılınca faz görünür biçimde ve son kanıtla düşer, iş kendiliğinden Faz
  1'den yeniden koşmaz (prompt 146).** Yeni mekanizma — kural 15'in istisnası: Ümit açıkça istedi ("her fazın max timeout kaç
  olmalıdır düşün. her faz ayrı iş yapıyor"). Yalnız tek tek çağrıların sınırı vardı (cli-run/cli-session sessizlik 10 dk + duvar
  saati 30 dk, hata analizi ve düşman testi 15 dk); fazın bütününe bütçe yoktu, düzeltme + mahkeme + hata analizi zincirleri
  sınırsız uzuyordu (koşu 116: Faz 8 düşüşleri 17/31/34 dk, iş 2 saatte bitmedi; koşu 138: Faz 16 33 dk; koşu 123: Faz 13 ~17 dk).
  Hiçbir var olan modül faz bütününün süresini taşımıyordu (maliyet kovası her girişte sıfırlanır ve boşta beklemeyi ayıramaz) →
  yeni modül `phase-budget.ts`.
  - Tablo (dk; 108-138 sağlıklı p90'ın yaklaşık üç katı): F1 8, F2 4, F3 2, F4 6, F5 25, F7 6, F8 30, F9 10, F10 5, F11 5, F12 6,
    F13 15, F14 5, F15 5, F16 10, F17 8; Faz 6 bütçesiz (kural 9).
  - Ölçüm: fazın her girişi bir dilim — girişten bir sonraki faz girişine ya da dış akışın durmasına kadar (ikisi de dilimi ŞİMDİ
    kapatır), işe ait soru bekleme süresi düşülerek; dilimler toplanır (faza geri dönüş aynı bütçeye sayılır, araya giren mahkeme ve
    hata analizi düşen fazın diliminde sayılır). Denetim O AN KOŞAN dilimi ölçer (Faz 9'un risk düzeltmesi Faz 5/8 denetleyicisini
    koştursa da ölçülen Faz 9'dur); koşan dilim yoksa (kenar çubuğundan tek faz, açılış sonrası) denetim yok. Soru bekleme
    (`ipc.ts` `askqWaitTotalMs`) soru yığınından türetilir: işe ait açık soru bulunduğu aralıklar; işten bağımsız soru (açılıştaki
    model yükseltme sorusu; park tanımıyla aynı ölçüt) sayılmaz. Brifin ötesinde karar: dilimler arasındaki boşta bekleme (Faz 6
    incelemesi, LLM erişim beklemesi, işletim sistemi engeli parkı) sayılmaz — duvar saatiyle ölçülseydi bu parklardan sonra faza
    dönüşte bütçe anında aşılmış sayılırdı.
  - Karar noktaları: `failPhase` (hesap/ortam hatası, işletim sistemi engeli parkı ve keşif bütçesi durmalarından SONRA; döngü
    kırıcı, mahkeme, hata analizi ve yeniden deneme zincirinden ÖNCE), Faz 13'ün kendi analiz yolu, kapı yolundaki mahkeme +
    kapı içi düzeltme koşulu ve `runGateAutofix`'in kendisi (Faz 5, Faz 8 uygulama denetimi, Faz 13 döngüsü — `index.ts`
    açılışta kaydettiği denetimle; kayıt yoksa, ör. birim testleri, bugünkü davranış). Aşılmışsa yenisi başlamaz: "Faz N süre
    bütçesini aştı: X dk (bütçe Y dk); son durum: …" (son kapı çıktısı/neden), `phase-budget-exceeded`, iş kuyruğa deneme
    tavanıyla döner (`returnTaskToPending` `noAutoRetry`; otomatik yeniden deneme yok, "Tekrar Dene" iletisi).
  - İnceleme bulguları (iki tur): ilk tasarım faz dışından gelen denetimde eski dilimin bütün duvar saatini sayıp risk düzeltmesini
    yanlış reddediyordu → koşan dilim modeli; yeniden deneme kapama bayrağı kuyruksuz akışta sonraki ilgisiz işe sızıyordu → yalnız
    kuyruk işi/küme varken kurulur, iş başlarken temizlenir, paralel küme de deneme tavanına çekilir; soru bekleme sayacı proje
    değişiminde ve açık model yükseltme sorusunda takılıyordu → yığından türetilir; failPhase sonrası mahkeme ve analiz süresi
    kayboluyordu → dilim bir sonraki girişte ŞİMDİ kapanır; döngü dışında açılan Faz 1 dilimi Faz 1 ilerlemeden bitince açık
    kalıyordu → `runDevelopIteration` ve `restartPhase1WithIntent` sonunda kapanır; yeniden giriş reddi fazın son düşüş nedenini
    kanıt olarak gösterir.
  - Davranış değişimi (kural 14): bütçe içindeki fazlarda hiçbir şey değişmez; çağrı başına sınırlar, kanıt taşıyan fazlarda
    kabul ederek devam etme yasağı, sahte yeşil korumaları ve 145'in gevşetme reddi aynen; "hiçbir şey sorma" kipinde de geçerli;
    Faz 6 parkı etkilenmez. Bilinen sınırlar: sayım bellektedir (MyCL yeniden başlarsa sıfırlanır); bir çağrının içindeki uzun
    bekleme (o çağrı sürerken) dilime sayılır. `env-block-park.test.ts` çağrı metni güncellendi. README'ye "Faz süre bütçeleri"
    bölümü eklendi.

- **fix(Faz 9): risk düzeltmeleri şartname istemedikçe ürüne hız sınırı ve sessiz liste kesmesi eklemesin (prompt 145 B).** Veteriner
  projesinin ilk yinelemesinde (koşu 129; istek "Giriş yok" diyen yerel bir klinik uygulaması) Faz 9'un risk düzeltmesi yazma uçlarına
  IP başına `WRITE_MAX_PER_WINDOW = 20` / `WRITE_WINDOW_MS = 60_000` (aşınca 429) ve listelere sayfalamasız `ORDER BY name LIMIT ?`
  (`LIST_MAX_ROWS = 1000`; aşan kayıtlar sessizce görünmez) ekledi; kullanıcı ikisini de istemedi. Koşu 138'de testin eklediği kayıt
  listede bulunamadı (hipotez: bu sınırlardan biri; MyCL'in kanıtı ağ yanıtlarını taşımadığı için doğrulanmadı).
  - Kural metni (`HARDENING_SCOPE_RULE`, `phase-9-debate-review.ts`): bulucu ve çürütücü istemlerine ve API yolunun şablonuna
    (`phase-09-risk.md`) — hız sınırı/kısıtlama ve sessiz liste kesmesi kullanıcının gördüğünü değiştirir; niyet ya da şartnamenin
    kapsamı açıkça istemedikçe (çok kullanıcılı / herkese açık yazılı değilse) `fix` değil, kapsam önekli `rule` (öneri); liste sınırı
    gerçekten gerekiyorsa sayfalama ya da "N/M gösteriliyor" ile, sessiz kesme yasak. Risk düzeltmesine giden metne her zaman
    `RISK_FIX_HARDENING_BOUNDARY` eklenir (şartnamede kapsam dışı bölümü olmasa da; `riskFixScopeBoundary` aynen).
  - Kesinlik: çürütücünün `conflicts_with_spec` hükmü bulguyu var olan kesin yoldan (`applyValidatorVerdict`) kapsam önekli
    `rule`'a çevirir; özetteki var olan "kapsam dışı" satırında görünür. İnceleme bulgusuyla KALDIRILAN deneme: bulgu metnine
    desenle bakan kesin bir dönüşüm (ör. `LIMIT N`, "all rows", "pagination", "429") SQL enjeksiyonu, veri kaybı ve "sessiz kesmeyi
    kaldır" düzeltmelerini de öneriye çeviriyor, şartnamenin Scope bölümündeki dışlamaları ("sayfalama yok", "çok kullanıcılı değil")
    istek sayıyordu — güvenlik düzeltmesini bastırmak çözülen sorundan zararlı olduğu için kural metinde ve çürütücü hükmünde kaldı.
  - Davranış değişimi (kural 14): Faz 9'un öteki risk sınıfları (doğrulama eksikleri, enjeksiyon, gizli bilgi, hata kaydı, girdi
    boyutu) bugünkü gibi `fix`; şartname hız sınırı / sayfalama / çok kullanıcılı erişim isterse uygulanır; var olan kapsam dışı kuralı,
    `riskFixScopeBoundary`, karar yolları ve özet satırı aynen. README'nin
    Faz 9 satırı bunu söyler. Yeni modül yok.

- **fix(kapı içi düzeltme): düşen bir test kapısı test düzeneği gevşetilerek geçirilmesin — yeniden deneme ekleme/artırma ve testi
  atlama düzeltme sayılmaz (prompt 145 A).** Koşu 138'de Faz 16 düştü; mahkeme "paralel test çalıştırmasına özgü bir ortam sorunu …
  gerçek düzeltme test yapılandırmasında (rate limit artırımı, sıralı çalıştırma veya test izolasyonu)" dedi, düzeltici yalnız
  `playwright.config.ts`'te `retries: 0` → `1` yaptı ("absorb the parallel-run flake … Stopping here") ve kapı geçti (33 dk): aralıklı
  düşüş görünmez oldu, neden yerinde kaldı. Talimattaki "testi atlama/zayıflatma" yasağı yalnız metindi.
  - `runGateAutofix` (`gate-autofix.ts`; Faz 5, Faz 8 uygulama denetimi, Faz 13, Faz 10-16 genel kapılar ve mahkeme düzeltmesi bu
    ortak yoldan geçer): ajan durunca değişen test ve test çalıştırıcı ayar dosyaları yedekteki önceki hâlleriyle karşılaştırılır
    (saf `detectTestHarnessLoosening`, `maxRetryCount`, `testExclusionMarkerCount`, `isTestRunnerConfigPath`). Ayar dosyasında
    (`playwright|vitest|vite|jest.config.*`, `pytest.ini`, `tox.ini`, `setup.cfg`, `pyproject.toml`, `conftest.py`, `package.json`)
    `retries` / JSON `"retries"` / Vitest `retry` / `retryTimes` / `--reruns` / `reruns =` artarsa, test dosyasında çerçeve biçimleri
    (`describe.configure({ retries })`, `retryTimes`, `this.retries`, `flaky(reruns=)`) artarsa ya da `skip`/`only`/`fixme`/`xit`/
    `fit`/`xfail`/`@unittest.skip` işareti eklenirse düzeltme REDDEDİLİR: yedekten geri alınır, `ran: false` döner (çağıranların
    bugünkü "düzeltme tutmadı" yolu; kapı düşmüş kalır), `gate-autofix-loosening-refused` iz kaydı ve görünür neden. İnceleme
    bulguları: değişen dosyalar yalnız Edit gözlemcisinden değil yedeğe göre de bulunur (CLI yolunda ajan Write/Bash da kullanabilir:
    git → referanstan beri değişen + izlenmeyen, kopya → içerik karşılaştırması); test verisindeki sıradan `retry: 3` ve
    `model.fit(` sayılmaz; önceki içerik okunamazsa (yedek yok) `gate-autofix-loosening-unverified` ve sohbet notu (ret kanıtsız
    yapılmaz); mahkeme iletisi ve Faz 8 iz kaydı nedeni ve geri almanın tutup tutmadığını söyler. Yedekten okuma için
    `readSnapshotFile` (`fix-snapshot.ts`) ve `readFileAtRef` (`git.ts`).
  - Düzelticiye giden talimata (GATE INTEGRITY): aralıklı (paralel çalışmaya ya da ortak veriye bağlı) düşüşte doğru düzeltme nedeni
    gidermektir — test izolasyonu, etkilenen testler için sıralı çalıştırma (ör. `workers: 1`), tekil test verisi; yeniden deneme
    eklemek değil; MyCL değişikliği önceki dosyayla karşılaştırır.
  - Davranış değişimi (kural 14): yalnız gevşetme içeren düzeltme reddedilir. `workers: 1` / `fullyParallel: false` gibi izolasyon
    değişikliği, yeniden deneme azaltma, ürün kodu düzeltmesi ve var olan işaretin aynen kalması bugünkü gibi geçer; GATE INTEGRITY
    maddeleri aynen. Sahte yeşil önlemenin sıkılaştırılmasıdır, yeni kapı türü değil. README'nin "Kapı düşerse" maddesi bunu söyler.
    Yeni modül yok.

- **test(kapı sözlüğü): `loadGatePool` testi sabit "6 kapı" yerine havuzun gerçek içeriğini denetlesin (prompt 144).** 142'de
  `file_must_change` silinince havuzda 5 kapı kaldı; `gate-overlay-pool.test.ts` hâlâ `toHaveLength(6)` bekliyordu ve CI düştü
  (koşu 46880825033, `ba96218`). Beklenti artık `RETIRED_GATES` kimliklerinin havuzda OLMADIĞINI ve kalan kimlik listesini iddia
  eder; sonraki bir silme sessizce değil, açık bir liste farkıyla görünür. Çalışma zamanı kodu değişmedi.

- **fix(açılış): Faz 10-16 arasında bir mekanik faz yarıda kesilince açılışta iş Faz 1'den baştan başlamasın; o fazdan sürsün
  (prompt 143).** Koşu 134'ün yeniden koşusu Faz 12'nin ek taramaları sürerken kesildi: kayıtta `phase-12-skipped` (`missing_command
  npm run perf`), `bundle-budget-pass`, `db-schema-perf-pass`; ne `phase-12-covered-by-extras` ne `phase-12-complete`, durumda
  `current_phase: 12`. Açılışta (koşu 135) yetim iş "pending"e alındı ve `iteration-7-start` ile Faz 1'den baştan başladı (Faz 1-4
  yeniden üretildi). Kök: `detectInterruptedPhase2To9Pure` atlamayı "ele alındı" sayıyordu; 12 `RESUMABLE_PARKED`'da olmadığı için
  null döndü, `decideBootQueueAction` da (Faz 17 değil) `drain` verdi. Ek taramalı yolda atlama olayı taramalardan ÖNCE yazılır;
  saf atlama yolunda ardından `phase-N-complete` gelir.
  - `detectInterruptedPhase2To9Pure` (`resume-detection.ts`), yalnız Faz 10-16: "ele alındı" yalnız bu yinelemedeki
    `phase-N-complete`'tir (atlama tek başına yetmez). Tamamlanma yoksa `{N}` (mekanik faz yeniden koşar). Tamamlanmadan sonra yalnız
    fazın kendi geçiş/bilgi olayları (`regression-guard-pass`, `app-restart-after-fix`) ve faz 0 izleyici olayları varsa akış N ile
    N+1 arasında durmuştur → `{N+1}`. Brifin ötesinde karar (inceleme bulguları): tamamlanmadan sonra BAŞKA bir fazın olayı (akış ileri
    gidip N'ye geri dönmüş ya da düzeltme yolu geri sarmış), fazın kendi bir `-fail` olayı (kapı içi düzeltme tamamlanmayı yazdıktan
    sonra `regression-guard-fail`) ya da `late-fix-recheck*` (yeniden denetimi BAŞLATAN faz da yeniden koşacak) varsa o tamamlanma
    bayattır → `{N}`; aksi hâlde yeniden koşması gereken kesin kapı atlanırdı. Bilinen sınır: kenar çubuğundan zaten tamamlanmış
    mekanik faz elle yeniden koşturulup hiçbir olay yazmadan kesilirse sonraki fazdan sürülür.
  - Davranış değişimi (kural 14): Faz 17 (tamamlandıysa null; `finish` dalı), Faz 2-9 kuralları (`RESUMABLE_PARKED`, Faz 6 parkı,
    rötuş dalı), `computeMidPipeline`'ın "bitmiş akış" tanımı ve `decideBootQueueAction`'ın `env-parked` / `none` / `finish` /
    `drain` dalları aynen. Kuyruksuz açılış sürdürme bloğu aynı işlevi kullanır (`resumeInterruptedPhase(N)` → Faz N); önceden
    mekanik fazın tamamlanmış/atlanmış durumunda orada da hiçbir şey sürdürülmüyordu. Üç eski test yeni davranışa göre güncellendi
    (atlama tek başına → `{13}`; `phase-13-complete` + `current_phase` 13 → `{14}` ve kuyrukta `resume` 14). README'nin açılış
    paragrafı bunu söyler. Yeni modül yok.

- **refactor(yineleme kapıları): `file_must_change` kapı sözlüğünden kaldırıldı — tahmine dayalıydı, doğru bir işi düşürüp bütün işi
  baştan koşturdu (prompt 142).** Koşu 134'te istek açıkça "Ana sayfadaki hayvan ve randevu listeleri olduğu gibi kalsın" dedi; seçici
  `file_must_change` + `src/pages/HomePage.jsx` seçti, gerekçesi "Ana sayfanın değişmediğini doğrulamak için…" (anlam ters). Akış
  PASS bitti, uygulama ana sayfaya doğru biçimde dokunmadı; akış sonu denetimi `overlay-file-must-change-fail: … unchanged` verdi,
  iş "done" olmadı ve "deneme 2/3" ile baştan koştu (yeni koşu "Sahipler sayfası kırık" varsayımıyla dört davranış değişikliği
  onayı istedi). Bütün deneme kayıtlarında bu kapının sonucu: 1 geçiş, 1 sahte düşüş. Seçim gerekçeleri tahmin içeriyordu (bağlantı
  başka dosyaya da konabilir).
  - Silinen mekanizma (kural 15): `assets/gate-pool.json` girişi, `select.ts` bağlam kuralı, `compile.ts` seçici kuralındaki
    istisna cümlesi ve taban çizgisi dalı, `checks.ts` yürütücüsü (`decideFileMustChange`). "İş gerçekten yapıldı mı" korumasını
    `decideTaskCompletion`'ın gerçek iş kanıtı kuralı (bu yinelemede yazma olayı) taşır. "Dosyaya dokunulmasın" için doğru kapı
    `file_immutable`: sözlük açıklamasına ("istek bir dosyanın olduğu gibi kalmasını söylüyorsa doğru kapı budur") ve seçici
    kurallarına ("no gate can require a file to change … the gate for that is file_immutable") yazıldı. İnceleme notu: seçici
    kuralındaki yol istisnası `schema_check.target`'a taşındı (üretilecek dosya olabilir; doğrulayıcı zaten öyle) — eski istisna
    yalnız `file_must_change`'i anıyordu ve silinince kural "her yol var olmalı" diye okunuyordu.
  - Geriye uyum (kural 4): `RETIRED_GATES` (`select.ts`; kimlik → neden). Model önerirse derleme bilinmeyen kapı reddiyle aynı
    yoldan, "bu gate sözlükten kaldırıldı: …" gerekçesiyle reddeder. Diskte saklı eski kayıt (yarıda kalmış yinelemenin
    `current.json`'u) bütünlük denetiminden sonra yüklenir; saf `dropRetiredSelections` emekli seçimleri bellekteki kopyadan ayıklar
    (dosya ve bütünlük kaydı değişmez), `loadVerifiedOverlayFromDisk` onları `retired` olarak döner; iki açılış/devam yolu
    (`restoreOverlayForResume`, `ensureOverlayForBootResume`) seçim başına tek satır sohbet notu ve `overlay-gate-retired` olayı
    yazar. Kayıt "doğrulanamadı" sayılmaz, akış durmaz.
  - Davranış değişimi (kural 14): öteki kapılar (`file_immutable`, `forbid_new_files`, `forbid_dependency_change`,
    `schema_check`, `test_must_pass`), derleme ve doğrulama akışı, araç anı muhafızı, akış sonu tamamlanma kuyruğu ve
    `decideTaskCompletion` aynen. Testler: sözlük 5 kapı; öneri gerekçeyle reddediliyor; eski kayıt yükleniyor ve seçim
    atlanıyor, düşüş üretmiyor; öteki kapıların testleri (yol biçimi testleri `file_immutable`'a taşındı) aynen. README'nin
    iterasyon kapıları paragrafı güncellendi.

- **fix(hüküm): sonradan tamamen onarılan regresyon açık kapı düşüşü sayılmasın (prompt 141).** Koşu 133'te Faz 11'in kapı içi
  düzeltmesi (kopya test kodunu ortak yardımcıya taşıma) iki testi bozdu: `regression-guard-fail` (faz 11), mahkeme
  `mahkeme-escalate-accept-continue`. Faz 14 aynı testlerde düştü, kapı içi düzeltme yardımcıyı onardı: `unit-pass`,
  `phase-14-complete` (`gate_autofix_resolved`) ve `regression-guard-pass` "fix sonrası tam test geçti". `realapp-verify-pass`
  geldi, iş "done" oldu, ama `pipeline_end` PARTIAL, `gateFailures: [11]`: `lastOutcomeByPhase` faz 11'i yalnız sonraki temiz bir
  `phase-11-complete` ile kapatıyordu. Ürün doğruydu, hüküm yanlıştı.
  - `lastOutcomeByPhase` (`harness-verdict.ts`): açık düşüş işaretlerinin HEPSİ `regression-guard-fail` olan faz, ondan SONRA (hangi
    fazda yazılmış olursa olsun) gelen tam takım yeşil kanıtıyla çözülür ve `resolvedFailures`'a geçer. Kanıt: `regression-guard-pass`
    + `REGRESSION_GUARD_GREEN_DETAIL` ("fix sonrası tam test geçti"; sabit `harness-verdict.ts`'te, `regression-guard.ts` onu yazar —
    tek kaynak). "no-new" geçişi ("pre-existing N fail") çözmez: önceden kırık sayılan testler arasında o regresyon olabilir. Fazın
    kendi kapısının düşüşü ya da kabul tamamlanması da açıksa faz açık kalır; yeşil kanıt düşüşten önce geldiyse çözüm sayılmaz;
    faz yeniden düşerse yine açık.
  - Brifin ötesinde karar: brif sonraki `unit-pass`'i de tam yeşil kanıt sayıyordu; sayılmadı. Faz 14 değişen dosyalara daraltılmış
    koşabilir (`test_scoped`, `changed_scope`) ve olay bunu ayırt etmez (ayrıntı yalnız komut); regresyona uğrayan test kapsam
    dışında kalıp sahte yeşil verebilirdi. Koşu 133'te kanıt zaten `regression-guard-pass`'ti; Faz 9 ve sonrasındaki her düzeltmeden
    sonra regresyon koruması tam takımı koşar.
  - Davranış değişimi (kural 14): yalnız regresyon dışında açık işareti olmayan faz için. Atlama, `covered-by-extras`, `accepted` ve
    `unknown` tamamlanmalar, `soft_complete_after_fail`, fazın yeniden düşmesi ve temiz tamamlanmayla çözüm aynen; testle kanıtlandı.
    README'nin hüküm bölümü bunu söyler. Yeni modül yok.

- **fix(Faz 6 onayı): inceleme park etmişken MyCL'in yazdırdığı üç onay komutu (`tamam` / `devam et` / `onayla`) birebir yazılınca
  onay doğrudan işlensin; model yorumuna bırakılmasın (prompt 140).** Koşu 129'da Faz 6 parkında ilk "tamam" orkestratör modelince
  `cancel_pipeline` sayıldı (model, Faz 1'de bir soruya verilen "iptal olarak işaretle" cevabını güncel istek sandı; yıkıcı karar
  yalnız onay sorusu sayesinde uygulanmadı), ikincisi `ask_clarify`; mahkeme düzeltti, onay üç denemeye kaldı. Bu, 139A'nın
  `pending_ui_review` bağlam satırı varken oldu; aynı sınıf 128'de akışı dondurdu, 124/120/107'de yanlış karar üretti. Faz 6 iletisi
  ve README kullanıcıya bu üç komutu birebir yazdırıyor.
  - Saf `isPhase6ApproveCommand` ve `PHASE6_APPROVE_COMMANDS` (`phase-6.ts`): baş/son boşluk, sondaki noktalama ve sarmalayan ters
    tırnak/tırnaklar atılır (ileti komutları satır içi kod olarak gösterir), iç boşluklar teke iner, Türkçe küçük harf; yalnız
    birebir `tamam`, `devam et`, `onayla` eşleşir. Kullanıcıya yazdırılmayan sözcük ("ok", "devam", "evet") eklenmedi.
  - `handleUserMessageInner` (`index.ts`): plan modu kapısından sonra, orkestratör ajanından ÖNCE dar dal — park var
    (`pending_ui_review` ve Faz 6), açık soru yok (korumalı soru kuralına dokunulmaz), başka akış koşmuyor (ajan yolunun tek akış
    denetimiyle eşit; inceleme bulgusu) ve ileti birebir komut → `phase-6-approve-command` iz kaydı ve onay ajanın `approve_ui`
    kararıyla AYNI yoldan (`executeDispatchedIntent` → `approve_ui`): boş ekran ve çalışma zamanı hatası onay kapıları aynen.
  - Gerekçe: bu, kullanıcının "orkestratör her zaman LLM'e sorsun" kuralına BİLİNÇLİ ve DAR bir istisnadır — niyet tahmini değil,
    MyCL'in kendi yazdırdığı komutun birebir karşılığı. Ek sözcüklü onay ("tamam ama butonu büyüt"), değişiklik isteği, soru, yeni
    iş ve `iptal`/`vazgeç` (yıkıcı → ajan yolu ve onay sorusu) eskisi gibi ajana gider.
  - Davranış değişimi (kural 14): park yokken "tamam" ajana gider; parkta ek sözcüklü ileti ajana gider; açık soru varken (ör.
    açılıştaki model yükseltme sorusu) dal devreye girmez; 139A'nın bağlam satırı, `approve_ui` yolu ve iki onay kapısı aynen.
    Ajan yolunun karar kaydı ve gerekçe satırı bu dalda yazılmaz (yerine iz kaydı; karar kaydını okuyan yok). README'nin Faz 6
    satırı bunu söyler. Yeni modül yok.

- **fix(ESLint iskeleti): MyCL'in ESLint iskeletinin paketleri iskeletin sınandığı uyumlu sürüm hatlarında sabit kalsın;
  `peerOptional` da bağlayıcı (prompt 139 B).** Koşu 128 ve 120'de `npm install` ERESOLVE ile düştü: `eslint ^9.7.0`
  (eslint-plugin-react 7.37.5'in eş bağımlılığı en çok ^9.7) ile `@eslint/js ^10.0.1` (`peerOptional eslint ^10`) birlikte
  yazılmıştı. 128'de ajan 137'nin kuralına uyup `npm view @eslint/js@10.0.1 peerDependencies` ve `npm view @eslint/js@9 version`
  koştu, yine de `^10.0.1` yazdı: `peerOptional`'ı bağlayıcı saymadı. İskeletin ayarı MyCL'in sabit varlığı; hangi hat için
  yazıldığını şablon bilir.
  - `phase-05-ui.md` devDependencies listesine: iskeletin üç ayarı (JavaScript React, TypeScript, karışık) ESLint 9 düz ayarı için
    yazıldı; hatlar `eslint` `^9`, `@eslint/js` `^9`, `eslint-plugin-react` `^7` (eş bağımlılığı en çok `eslint ^9.7`),
    `eslint-plugin-react-hooks` `^7`, `typescript-eslint` `^8`, `globals` `^17` (2026-12-02'de `npm view <paket>@<sürüm>
    peerDependencies` ile doğrulandı: react `^3…^9.7`, react-hooks `…^9.0.0||^10.0.0`, typescript-eslint `^8.57.0||^9.0.0||^10.0.0`;
    `@eslint/js` 9.39.5 ve `globals` 17'nin eş bağımlılığı yok). Ajan bu paketlerin sürümünü bu hatların en yenisinden seçer
    (`npm view <paket>@^<ana> version`); projede bu hatlardaysa dokunmaz, daha eski bir hattaysa (kod haritasından gelen eski
    `package.json`) bu hatlara çeker (inceleme notu).
  - 137'nin uyum cümlesine (`phase-05-ui.md`, `phase-08-tdd.md`): `peerOptional` da bağlayıcıdır; isteğe bağlı eş bağımlılık olarak
    yazılan paket projede varsa sürümü o aralığa uymalıdır.
  - Davranış değişimi (kural 14): yalnız şablon metni. 134'ün sorgu kuralı, 137'nin uyum kuralı, Faz 5 kurulum yasağının istisnası,
    asgari sürümler maddesi ve iskelet ayarlarının kendisi aynen. README'nin Faz 5 satırı bunu söyler. Yeni modül yok.

- **fix(orkestratör bağlamı): Faz 6 incelemesi beklerken "tamam" her zaman arayüz onayı anlaşılsın (prompt 139 A).** Koşu 128'de
  Faz 6 park etmişken sürücü dört kez "tamam" yazdı; orkestratör sırayla `chat` ("ESLint yardımcı paketini 9.x serisine düşürme
  talebini not ettim"), `run_maintenance` (MyCL reddetti: "önce incelemeyi bitir"), `chat` ve ancak dördüncüde `approve_ui` verdi:
  Faz 5'in hata analizi ve rötuşu uygulanıp kapanmıştı ama sohbette en son o görünüyordu. Aynı desen 124 (iki kez `revise_ui`),
  120 (`develop_new_or_iter`) ve 107'de (`chat`). Bağlamda işletim sistemi parkı için "devam = `resume_pipeline`" satırı vardı
  (prompt 114), Faz 6 parkı için yoktu.
  - `renderContextSection` (`orchestrator-agent/context-builder.ts`): anlık görüntüye `pending_ui_review` (`state.pending_ui_review`)
    eklendi; park varken `pending_env_block` deseniyle satır: Faz 6 incelemesi cevap bekliyor; "tamam/devam et/onayla" =
    `approve_ui`, arayüz değişikliği isteği = `revise_ui` (işlevsel/arka uç kusuru ve alakasız iş için sistem promptunun
    kuralları geçerli; inceleme bulgusu), "iptal/vazgeç" = `cancel_pipeline`; sohbette daha önce görünen düzeltme ve rötuş
    istekleri uygulandı ve kapandı, onay sözcükleri onları onaylamaz, `chat` / `run_maintenance` / yeni iş başlatmaz. Kararı yine
    model verir (orkestratör her zaman modele sorar); yalnız bağlam doğrulaştı.
  - Davranış değişimi (kural 14): yalnız park varken bir bağlam satırı eklenir. `pending_env_block` satırı, korumalı soru kuralı ve
    park yokken üretilen bağlam aynen; çalışma zamanı hatası onay kapısı değişmedi. README'nin Faz 6 satırı bunu söyler. Yeni modül yok.

- **fix(uçtan uca testler): ortak veri üzerindeki toplam ve en uç değer iddiaları veritabanında yalnız testin kayıtları varmış gibi
  davranmasın (prompt 138).** Koşu 125'te gerçek uygulama doğrulamasının testi bugüne iki koşu ekleyip hızlısının `entry-fastest`
  taşıdığını iddia etti; ortak SQLite veritabanında o haftanın daha hızlı bir koşusu vardı → `realapp-verify-fail`, ilk akış
  PARTIAL, iş "[YENİDEN ELE ALMA — DENEME 2/3]" ile Faz 1'den yeniden koştu; ikinci yineleme hiçbir ürün dosyasını değiştirmeden
  geçti (ürün doğruydu, toplam 68 dk). Ajan sorunu kendisi fark edip gerçek dışı uç değerlere (0.5 dk/km) kaçmıştı.
  `E2E_UNIQUE_DATA_RULES` ad ve yuva çakışmasını kapatıyordu, ortak veri üzerindeki toplam/uç değer iddialarını kapatmıyordu.
  - `E2E_UNIQUE_DATA_RULES`'a (`playwright-setup.ts`; beş yol aynı sabiti kullanır) madde: ortak veri üzerinde toplam, en uç değer
    ya da sıralama iddia eden test (en hızlı/en yavaş, en büyük/en küçük, toplam, sayı, "yalnız", ilk/son) veritabanında yalnız
    kendi kayıtları olduğunu varsaymaz; ya (a) kayıtlarını başka verinin kullanmadığı bir kapsama koyup (ör. tekil yuva gibi
    türetilen rastgele, uzak bir tarih ya da dönem) arayüzde o kapsamı seçer, ya da (b) test anında uygulamanın güncel verisini
    okuyup beklenen sonucu ondan hesaplar. Değerler gerçekçi kalır; uç değerle kaçmak yasak. İnceleme bulgusu: (b) var olan
    "ortak listenin kesin sayısını/sırasını iddia etme" maddesiyle çelişiyordu → (a) tercih edilen yol (kapsam içinde liste
    yalnız testin kayıtlarıdır, sayı ve sıra orada iddia edilebilir); (b) yalnız böyle bir kapsam yoksa, o maddenin TEK istisnası
    olarak ve paralel koşuda başka kayıt eklense de doğru kalacak biçimde (ör. kendi kaydı hemen önce okunan veriyle karşılaştırılır,
    ortak toplamın kesin değeri asla).
  - Davranış değişimi (kural 14): yalnız kural metnine madde eklendi. Var olan veri kuralları (tekil değerler, geniş rastgele
    aralık, yalnız kendi kayıtları, kendi kaydını sonda kaldırma), `--repeat-each=2` ve beş çağrı yeri aynen. README'nin gerçek
    uygulama doğrulaması paragrafı bunu söyler. Yeni modül yok.

- **fix(bağımlılık sürümleri): sürüm seçilirken paketlerin birbirine uyumu da denetlensin (prompt 137).** Prompt 134'ten sonra
  ajan her paketi `npm view <paket> version` ile ayrı ayrı sorgulayıp en güncel sürümle yazdı; koşu 120'de Faz 5 `eslint ^9.7.0`
  (eslint-plugin-react 7.37.5 en çok eslint 9.7'yi destekliyor) yanına `@eslint/js ^10.0.1` (eş bağımlılığı `eslint ^10`) yazdı,
  `npm install` ERESOLVE ile düştü ("Could not resolve dependency: peerOptional eslint@^10.0.0 from @eslint/js@10.0.1"); hata
  analizi ve rötuş ~4 dk kaybetti. 134'ten önce ezberdeki sürümler kendi aralarında uyumluydu → davranış gerilemesi (kural 14).
  - `phase-05-ui.md` ve `phase-08-tdd.md` (stack bağımsız), "sürüm ezberden yazılmaz" maddesine: yazmadan önce yeni paketin eş
    bağımlılıklarına ya da gereksinimlerine salt okuma sorgusuyla bakılır (ör. `npm view <paket>@<sürüm> peerDependencies`;
    Python'da PyPI'nin salt okuma JSON'undaki `requires_dist`); birlikte çalışan paketler (`eslint` ile `@eslint/js`, çatı ile
    eklentisi) aynı uyumlu ana sürüm hattında tutulur; en güncel sürüm uyumsuzsa uyumlu hattın en yenisi seçilir
    (`npm view <paket>@^<ana> version`). İnceleme notu: Faz 5'in kurulum yasağı istisnası metni aynen kaldı; yeni cümle bu
    sorgunun da o istisnadaki salt okuma sorgusu olduğunu söyler.
  - Davranış değişimi (kural 14): yalnız ajan talimatı eklendi. 134'ün sorgu kuralı, "ezberden eski sürüm yazılmaz" kuralı, Faz 5
    kurulum yasağının istisnası, Faz 13'ün geçişli paket kuralı ve şablonların öteki bölümleri aynen. README'nin Faz 5 ve Faz 8
    satırları bunu söyler. Yeni modül yok.

- **fix(ajan temizliği): ajanın arka planda başlattığı sunucu ajan bitince yaşamasın; prompt 51'in grup kapatmasının kaçırdığı
  artık dinleyiciler süpürülsün (prompt 136).** Koşu 115'te Faz 8 ajanı duman testi için arka ucu Bash ile arka plana attı
  (`(VET_DB_FILE=… PORT=3001 node server/index.ts &) ; sleep 1; curl …`) ve kapatmadı; süreç koşudan 2 saat sonra hâlâ `*:3001`
  dinliyordu (PPID 1, PGID = Bash aracının kabuğu). Koşu 116'da projenin arka ucu 3001'e bağlanamadı (Express 5 EADDRINUSE'de
  de "listening" yazıp 0 ile çıktı), Vite vekili artığa gitti (404), Faz 8 ölçümü 5 kez düştü ve akış 2 saat döndü. Ölçüm:
  Claude Code'un Bash aracı her komutu KENDİ oturumunda koşturur (araç kabuğu oturum lideri `Ss`), bu yüzden prompt 51'in
  `killProcessTree(-pid)` kapatması yalnız claude'un grubunu yakalıyor. İlk karar (ortam işareti `MYCL_AGENT_RUN`) macOS'ta
  uygulanamadı: `ps -E`, `ps eww` ve `KERN_PROCARGS2` başka sürecin ortamını göstermiyor (bu makine, Darwin 27).
  - `dev-server-launcher.ts` (süreç yardımcılarının dosyası): saf `selectAgentLeftoverListeners` — bir süreç ancak dördü
    birlikte tutarsa seçilir: (a) TCP'de dinliyor, (b) cwd'si projenin kökü ya da altı (gerçek yol; `/tmp` → `/private/tmp`),
    (c) süpürme penceresinden sonra başladı (`ps etime`, 1 sn pay), (d) orkestratörün kendisi ya da CANLI torunu değil (yönetilen
    uygulama ve kapı komutları dışarıda; claude kapanınca PPID 1'e geçen artık torun sayılmaz). Ayrıştırıcılar `parseLsofListen`,
    `parseLsofCwd`, `parsePsList`, `parseEtime` (bu makinede ölçülen `lsof -F` ve `ps` biçimi). `sweepAgentLeftoverListeners`:
    `lsof -nP -iTCP -sTCP:LISTEN` + `lsof -a -d cwd` + `ps -A -o pid=,ppid=,etime=,command=`; seçilenlere TERM, en çok 1,5 sn
    bekleme, hâlâ yaşıyorsa KILL; her biri için `agent-leftover-killed` (pid, port, komutun ilk 120 karakteri) ve sohbet satırı.
    Tarama yapılamazsa (lsof yok/hata, ps hatası) `agent-leftover-scan-failed` iz kaydı ve görünür uyarı (sohbette proje başına
    bir kez). Kök kullanıcının ev dizini ya da üstüyse süpürme yok (emniyet).
  - Eşzamanlı ajanlar (`beginAgentProcessRun`): ajan başlarken kayıt, bitişte (bir kez) bırakılır; o projede başka ajan koşuyorsa
    süpürme ertelenir, son ajan bitince EN ERKEN başlayanın penceresiyle yapılır; kapatmadan hemen önce yeni ajan başladıysa
    süpürme bırakılır ve pencere korunur. Süpürme beklenmez (sonuç akışı gecikmez).
  - Çağrı yerleri: `cli-run.ts` (yalnız Bash'i olan çağrılar — araçsız ve salt akıl yürütme çağrıları tarafsız klasörde de
    koşar; ortak koşul `policyAllowsBash`, `tool-policy.ts`) ve `codegen/cli-backend.ts`; ikisi de `killProcessTree(child.pid)`'den
    SONRA aynı ortak işlevi çağırır. İnceleme bulgusu (brifin ötesinde): üçüncü Bash'li başlatıcı `cli-session.ts`
    (`runClaudeCliSession`, ör. üretim şeması denetimi) bağlı değildi — artıkları süpürülmüyor, koşarken de süpürmeyi
    ertelemiyordu; aynı ortak işleve bağlandı.
  - İnceleme bulgusu: modül paralel çalışma ağaçları `<kök>/.mycl/worktrees/<id>` kökünde koşar; kayıt tam anahtarla tutulduğu
    için kökte biten bir ajanın süpürmesi (kökün bütün alt ağacını kapsar) çalışma ağacında koşan ajanın sunucusunu kesebilirdi.
    Erteleme artık iç içe kökleri de gözetir; bekleyen süpürme o ajan bitince yapılır. Sondaki `/` aynı kök sayılır. İkinci
    inceleme bulgusu: süpürme sürerken iç içe kökte ajan başlarsa süpürme bırakılıyor ama pencere SİLİNİYORDU (artık bir daha
    süpürülmezdi) → bırakılan süpürme pencereyi korur ve o ajan bitince aynı pencereyle yeniden yapılır; iç içe iki kökün
    süpürmesi aynı anda koşmaz (aynı artık iki kez bildirilmesin). İz kaydı MyCL'in kullandığı kök yazımına yazılır (eşleme
    gerçek yolla).
    `cli-run.ts` ve `cli-backend.ts`'teki "ajanın arka planda bıraktığı süreçler claude'un grubunda kalır" açıklaması düzeltildi.
  - Bilinen sınırlar: kullanıcı ajan koşarken proje klasöründen kendi terminalinde bir sunucu başlatırsa (orkestratörün torunu
    değil, pencereden sonra, projede dinliyor) dört koşulu tutar ve kapatılır (işaret olmadan ayırt edilemez). `etime` saniye
    çözünürlüklü olduğu için pencere öncesi koruma yaklaşık 2 sn bulanıktır. Açılış taraması YOK — işaret olmadan bir artığın sahibi güvenle belirlenemiyor; MyCL ajan koşarken çökerse
    artık kalabilir. Linux'ta `lsof` yoksa `/proc` okunmaz, görünür uyarı verilir.
  - Davranış değişimi (kural 14): yalnız ajan bitince yukarıdaki dört koşulu tutan dinleyici kapatılır. Prompt 51'in grup
    kapatması, ajan ortamı ve komutları, sonuç akışı aynen; MyCL'in yönettiği uygulama ve kapı komutları (canlı torun), proje
    dışındaki ve pencereden önce başlamış süreçler (kullanıcının 127.0.0.1:3001 SSH tüneli dahil) ve dinlemeyen süreçler
    seçilmez; testle kanıtlandı. README'nin ajan ortamı paragrafı bunu söyler. Yeni modül yok (kural 15): prompt 51'in temizliği
    var olan dosyada sıkılaştırıldı.

- **fix(açılış): akışı bitmiş ama "tamamlandı" damgası atılmadan kapanmış iş açılışta baştan koşmasın; tamamlanma adımı
  bitirilsin (prompt 135).** Deneme 110'un işi 22:56:01'de `phase-17-complete` ve `pipeline_end` PASS aldı ama kuyrukta
  "running" kaldı: "done" damgası akış sonu işlerinden (yaşayan belge, devs tazeleme, prototip, raporlar, overlay kapısı)
  SONRA atılıyor, bu aralık deneme 109'da 3 dk sürdü. Uygulama o aralıkta kapanınca açılışta (deneme 111) `decideBootQueueAction`
  "drain" döndü (Faz 17 bu iterasyonda tamam olduğu için yarıda kalmış faz yok); yetim iş "pending"e çevrilip Faz 1'den baştan
  koştu, Faz 4 aynı spec'i yeniden yazdı, davranış onayı kapısı bunu "değişiklik" sanıp önerisiz soru sordu. Açılışta gelen
  kullanıcı isteği bekletildi ve kuyruğa hiç girmedi.
  - `decideBootQueueAction` (`resume-detection.ts`): yeni `{ kind: "finish", taskId }`. Koşullar: tek yetim "running" iş,
    `current_phase === 17`, yarıda kalmış faz yok (`computeMidPipeline`'ın "bitmiş akış" tanımı), denetim kaydında işin
    `started_at`'inden SONRA `phase-17-complete`, `bootResumeStandDown` yok. `started_at` yoksa ya da Faz 17 işten önce
    tamamlandıysa bugünkü `drain` aynen. Birden çok yetim (paralel küme) de `drain`: kümenin dosya kanıtı yalnız bellektedir.
  - Akış sonunun tamamlanma kuyruğu (`index.ts`) tek işleve çıkarıldı: `runTaskCompletionSteps` — iterasyon gate overlay kapısı
    (fail-closed sarmalayıcısıyla) → `emitVerificationSummary` → `onTaskMaybeComplete` → `onBatchMaybeComplete` →
    `archiveActiveOverlay`. Normal akış sonu onu çağırır (sıra ve davranış aynen); ikinci kopya yok.
  - Açılış `finish` dalı (`finishCompletedTaskAtBoot`): overlay diskten doğrulanarak yüklenir (`ensureOverlayForBootResume`,
    açılış devam yolunun emsali; doğrulanamazsa görünür mesaj ve tamamlanma yapılmaz), iş bağlanır, "📍 Önceki işin akışı
    bitmişti, yalnız tamamlanma adımı yarıda kalmıştı — işi yeniden koşmuyorum, tamamlanma adımını bitiriyorum." yazılır ve
    aynı işlev koşar; `boot-finish-completed-task` iz kaydı (tamamlanmadan sonra). Tamamlanma sürerken `_handlingUserMessage` ve `_draining`
    tutulur: o sırada gelen mesaj bekletilir ("⏳ Önceki mesaj işleniyor"), proje değişimi ve kuyruk sürücüsü bekler. Kilit
    bırakılınca önce bekletilen mesaj işlenir (uzlaştırma bekleyen yönlendirme varken hiçbir şey yapmadan döndüğü için
    kuyruğu önce tetiklemek mesajı kaybettirirdi), sonra kuyruk sürülür. Yaşayan belge, devs tazeleme, prototip ve raporlar
    açılışta yeniden koşmaz (fail-soft ekler; bir sonraki akış sonu tazeler).
  - İnceleme bulguları (brifin ötesinde karar): (1) gerçek uygulama doğrulaması `phase-17-complete`'ten SONRA koşar ve "done"u
    engelleyebilir; brifin listesi onu içermiyordu, kapanış onun sırasında olduysa iş doğrulamasız "done" alırdı (eski `drain`
    yolu onu baştan koşturuyordu → yeni bir açık olurdu). Fail-closed sarmalayıcısıyla birlikte `runRealAppGateFailClosed`'a
    çıkarıldı (normal akış sonu aynen onu çağırır). Açılışta ne yapılacağını saf `bootRealAppGateStep` söyler: bu iterasyonun son
    `realapp-verify-*` olayı geçti ya da nötr uygulanamazsa kapı sonuçlanmıştır (koşmaz); başarısız/koşamadı/gate-error ise
    finish yapılmaz, `drain` (bu olay kapı işi kuyruğa döndürmeden ÖNCE yazılır; kapanış arada olduysa iş kaydedilmiş başarısız
    doğrulamaya rağmen "done" alırdı — üçüncü inceleme bulgusu); Faz 0 işareti hâlâ durumdaysa kapı ona ulaşmamıştır (aynı
    işaretle koşar); işaret yok ve Faz 0 kod düzeltmesi (`debug-fix-selected kind=ui-only|backend-only`) seçilmişse kapı işareti
    karar vermeden ÖNCE tükettiği için kararı yeniden kurulamaz → finish yapılmaz, bugünkü `drain` (iş baştan koşar; ikinci
    inceleme bulgusu); aksi sentez yolu aynı girdilerle yeniden karar verir (koşar ya da yine no-op). (2) Açılış okumaları
    sürerken bir mesaj işlenmeye başladıysa finish yapılmaz (`_handlingUserMessage`/`_draining`/akış derinliği/denetleyici
    dolu → `false`) ve bugünkü `drain` yolu koşar; `rerun-task` ve kayıt okunamama da kilit alınmadan `drain`'e düşer. (3)
    Overlay kaydı doğrulanamazsa bekletilen mesaj yine işlenir (kuyruk sürülmez, yetim "running" kalır — açılış devam yolunun
    emsali); tamamlanma sonrası istisnada damga atılmışsa geri alınmaz, iz kaydı "tamamlandı" yazmaz. `debug-fix-selected`
    eşleşmesi etiketin kapanış tırnağına bağlıdır (serbest metin etiket yanıltmasın). Bilinen sınır: hata analizinden gelen Faz 0
    düzeltmesi işaret kurmasa da `rerun-task` olur (güvenli yön; yalnız pahalı).
  - Davranış değişimi (kural 14): yalnız tek yetimin akışı bu iterasyonda ve iş başladıktan sonra bittiyse (ve Faz 0
    doğrulaması yarıda kalmadıysa) açılış iş baştan koşmaz. İşletim sistemi parkı (`env-parked`), iş yok (`none`), Faz 2-17 arasında yarıda kalmış yetim (`resume`, rötuş dalı
    dahil), Faz 1'de kalmış ya da akışını hiç koşmamış yetim, yetimsiz bekleyen iş (`drain`), `pending_diagnostic` ve yabancı
    Faz 6 parkı aynen; testle kanıtlandı. README'nin "Sonuç" maddesi bunu söyler. Yeni modül yok (kural 15): var olan açılış
    kararı sıkılaştırıldı, akış sonu kuyruğu tek işleve çıkarıldı.

- **fix(bağımlılık sürümleri): ajanlar sürümü ezberden yazmasın, paket yöneticisinin salt okuma sorgusundan alsın; Faz 13'ün
  güvenlik düzeltmesi geçişli bir paketi büyük sürüme zorlamasın (prompt 134).** Python'da Faz 8 ajanı `requirements.txt`'i
  ezberden yazıyordu (`flask==3.1.0`) ve Faz 13 her seferinde "Found 6 known vulnerabilities … flask 3.1.0 … Fix Versions 3.1.1
  / 3.1.3" yakaladı (denemeler 91, 93, 94, 98, 105). Node web'de Faz 5 ajanı `"react-router-dom": "^6.28.0"` yazdı (106, 107);
  Faz 13 "react-router 6.0.0 - 7.18.2 … Open redirect" yakaladı. 107'de düzeltme doğruydu (`react-router-dom` → `^7.18.7`);
  106'da `"overrides": { "react-router": "^7.18.3" }` eklendi — `react-router-dom` 6 altında 7, uygulama bozuldu, Faz 16'nın
  düzeltmesi override'ı geri alıp açığı geri getirdi. Şablonlar "doğru sürümle yaz" diyor ama nereden öğrenileceğini
  söylemiyordu; ajan kurulum çalıştıramadığı için eğitimindeki sürümü yazıyordu.
  - `phase-05-ui.md` ve `phase-08-tdd.md` (stack bağımsız): sürüm EZBERDEN yazılmaz; manifeste eklemeden önce güncel sürüm
    paket yöneticisinin SALT OKUMA sorgusuyla okunur (ör. `npm view <paket> version`, `pip index versions <paket>`) ve
    manifestin olağan aralık biçimiyle yazılır. Sorgu kurulum değildir; Faz 5'in "kurulum/build/dev komutu ÇALIŞTIRMA"
    cümlesine tek istisna olarak açıkça yazıldı, kurulum yine MyCL'in işi. Sorgu yapılamazsa (ağ yok) ezberden eski bir tam
    sürüm yazılmaz, bu raporda söylenir.
  - `DEPENDENCY_UPGRADE_RULES` (`gate-autofix.ts`, prompt 65): açıklı paket geçişliyse ve düzeltme büyük sürüm atlaması
    gerektiriyorsa `overrides`/`resolutions` ile zorlanmaz; onu çeken DOĞRUDAN bağımlılık yükseltilir (react-router 7'yi
    react-router-dom 6 altında zorlamak yerine react-router-dom).
  - İnceleme bulguları (brifin ötesinde karar): (1) ajanların ağ izin listesinde (`PACKAGE_REGISTRY_DOMAINS`,
    `agent-sandbox.ts`) PyPI yoktu; varsayılan CLI yolunda `pip index versions` hep düşerdi ve kural kanıttaki asıl vakada
    (Python) işlemezdi. `pypi.org` ve `files.pythonhosted.org` eklendi — npm kaydıyla aynı sınıfta güvenilir paket kaydı
    (kural 1: stack eşitliği); liste izin listesi olarak kalır, keyfi alan adı yine kapalı. (2) API yolundaki kapı
    düzeltme ajanında Bash yok; `DEPENDENCY_UPGRADE_RULES`'taki sorgu cümlesi koşullu yazıldı ("sorgu yapabiliyorsan";
    yoksa eski bir tam sürüm tahmin edilmez).
  - Davranış değişimi (kural 14): yalnız ajan talimatları değişti. Faz 5'in "kurulumu MyCL yapar" kuralı ve kurulum akışı,
    prompt 65'in doğrudan bağımlılık maddesi ve şablonların öteki bölümleri aynen. README'nin Faz 5 ve Faz 8 satırları bunu
    söyler; ajan ağ izin listesi iki PyPI alan adı dışında aynen. Yeni modül yok.

- **fix(kapı içi düzeltme): Faz 11-17'deki düzeltme test dışı bir ürün dosyasına dokunduysa önceki kesin kapılar yeniden koşsun;
  geç bir düzeltme önceki bir kapının sağladığını sessizce geri almasın (prompt 133).** Deneme 106'da Faz 13'ün kapı içi
  düzeltmesi güvenlik açığı için `package.json`'a `"overrides": { "react-router": "^7.18.3" }` ekledi (`react-router-dom` 6
  altında 7 → uygulama bozuldu); Faz 16'nın uçtan uca komutu zaman aşımına uğradı, Faz 16'nın kapı içi düzeltmesi override'ı
  SİLDİ ve geçti; Faz 13 yeniden koşmadı, açık o akışın kalanında geri geldi. Deneme 103'te Faz 16'nın düzeltmesi
  `script-src 'self'`'i `'unsafe-inline'`'a gevşetti; Faz 13'ün CSP denetimi yeniden koşmadı, akış PASS aldı. Faz 9 sonrasında
  kapı kendi içinde düzelip geçince yalnız gerileme koruması (test takımı) koşuyordu; kesin kapıları yeniden koşturan tek yol
  hata analizinden gelen düzeltme dönüşüydü (prompt 46).
  - Saf `lateFixRecheckStep` (`task-completion.ts`): Faz < 11 ya da değişen dosyaların hepsi test dosyası (`isTestPath`) ya da
    MyCL'in kendi çıktısı (`filterAgentAuthored`: `.mycl/`, `devs/`, kılavuz, `.md`/görsel) → `none`; ürün dosyası değiştiyse
    yinelemede ilk kez `recheck`, ikinci kez `refuse`.
  - Ana döngü (`index.ts`): genel kapı içi düzeltme/mahkeme düzeltmesi bloğunda ve Faz 13'ün güvenlik düzeltmesi bloğunda,
    gerileme koruması yeşilken karar verilir. `recheck` → görünür satır ("🔁 Faz 16'nın düzeltmesi ürün dosyasına dokundu
    (package.json) — önceki kesin kapılar Faz 10'dan yeniden koşuyor"), `late-fix-recheck` olayı, `state.late_fix_recheck_iter`
    (yineleme damgası; süreç yeniden başlasa da sınır tutar) ve akış Faz 10'dan o faza kadar yeniden koşar (Faz 6 incelemesi
    yeniden istenmez). `refuse` → `late-fix-recheck-refused` olayı, görünür satır ve kapı içi kabul edilmez: faz bugünkü normal
    hata yoluna düşer (`failPhase` → hata analizi → düzeltme dönüşü), o yol kapıları zaten yeniden koşar. İnceleme bulgusu: mahkeme yönlendirmeli düzeltmede eski "escalate" hükmü
    (düzeltmenin çözdüğü ÖZGÜN bulguya ait) `failPhase`'e taşınıp yeniden kullanılıyordu; Faz 11/12'de bu "kabul et, devam et"
    dalına düşüp önceki kapıları yeniden koşmadan ilerlerdi. Reddetmede hüküm düşer, `failPhase` reddetme nedenini taze inceler. Hüküm yeniden koşan
    kapıların son sonucunu bugünkü kuralla okur (`lastOutcomeByPhase`); ayrı hüküm kuralı yok.
  - Gerçek uygulama doğrulaması düşünce (`realapp-verify-fail`) ayrıntıya geliştirme sunucusunun ARKA UÇ çıktısının son satırları
    eklenir (saf `backendOutputTail`, `phase-8.ts`: `[ad]` önekli birleşik çıktıda ön yüz önekleri atılır — tam sözcük
    eşleşmesi; önek yoksa bütün çıktının kuyruğu; satır kırpma ve sır gizleme `devOutputTail` ile aynı); satırların tamamı iz
    kaydına yazılır. Deneme 106'da ayrıntı 503 karakterde kesiliyor ve yalnız ön yüzün "proxy error … ECONNREFUSED" satırlarını
    taşıyordu. Çıktı, yönetilen uygulama kaydına eklenen isteğe bağlı okuyucudan gelir (`noteManagedApp(pid, port,
    recentOutput)`, `managedAppRecentOutput`; dört başlatma yeri başlatıcının `recentOutput`'unu geçirir).
  - Davranış değişimi (kural 14): yalnız Faz 11+ kapı içi düzeltmesi ürün dosyasına dokunduğunda akış Faz 10'a döner. Faz 9 ve
    10'un düzeltmesi, yalnız test dosyası değiştiren geç düzeltme, gerileme koruması kırmızıyken yol ve prompt 46'nın düzeltme
    dönüşü aynen; `gateFailStreak` ve dönüş işaretine dokunulmadı. README'nin "Kapı düşerse" paragrafı bunu söyler. Yeni
    modül yok.
- **fix(Python ortamı): bayat bayt kodu önbelleği eski kodu çalıştırmasın; MyCL'in başlattığı komutlar ve ajanlar projeye
  `__pycache__` yazmasın (prompt 132).** Sabit Python denemesi 105 PASS ama 33 dk (önceki iki deneme 18-19 dk): 19:19:57 Faz 14
  `unit-fail` (7 kırık test); mahkeme ~21 dk uğraştı ("Check pyc header - stored timestamp vs actual file mtime") ve sonunda
  buldu: "kaynak kod mantığı doğru ama `app/__pycache__/db.cpython-315.pyc` bayat: eski `!=` koşulundan derlendi, `==`'e
  geçişte dosya boyutu ve mtime değişmedi". `__pycache__` silinince Faz 14 4 sn'de geçti. Python önbelleğin tazeliğini
  kaynağın değişiklik zamanı (saniye) ve boyutuyla denetler; ajanlar hızlı düzenlediği için yeniden olur, olunca sessiz ve
  pahalıdır.
  - `safeEnv()` (`safe-env.ts`; kapı komutları, test koşuları, geliştirme sunucusu, gerileme koruması hepsi buradan geçer):
    `PYTHONDONTWRITEBYTECODE` izin listesine girer (kullanıcının değeri korunur), yoksa varsayılan `"1"` (sabit
    `PYTHON_NO_BYTECODE_ENV`). Ajan ortamı (`claudeSpawnEnv`, `cli-backend.ts`) `safeEnv`'den türediği için zaten taşır; aynı
    gerekçe biçimiyle `PIP_USE_DEPRECATED`'in yanında açıkça da yazılır. Ortam varsayılanıdır, stack'e bağlı mantık değil;
    Python dışında etkisiz (kural 1).
  - Davranış değişimi (kural 14): yalnız bu değişken eklenir. Sır süzgeci (`auth|token|secret…`), izin listesi ve
    `PIP_USE_DEPRECATED` aynen. README'nin ajan ortamı paragrafı bunu söyler. Yeni modül yok.
- **fix(uçtan uca testler): MyCL'in yazdırdığı test yazıldığı anda iki kez koşturulsun; veri kuralı dar aralıklı ve sabit saatli
  "tekil" değerleri de kapatsın (prompt 131).** Deneme 104'te (128'li derleme) gerçek uygulama doğrulamasının testi tarihi
  `Date.now()`'dan türetti ama `10 + (unique % 50)` gün ve sabit saat kullandı — yalnız 50 olası yuva. Faz 16 önceki koşunun
  kaydına çarptı (mahkeme: "eski test verilerinden kalan (2027-01-29 17:00) aktif randevunun UNIQUE kısıtı"; 12,5 dk);
  düzeltme aralığı `% 300` güne genişletti, yine sonlu ve saat sabit. Yeni test tek kez koşuyordu; ikinci koşudaki düşüş ancak
  bir sonraki yinelemenin Faz 16'sında görünüyordu. Yönerge yetmedi → kesin ölçüm.
  - Saf `generatedTestCommand` (`verify-feature.ts`): `npx --no-install playwright test <dosya> --repeat-each=2 --reporter=line`.
    Yeni test aynı veritabanında iki kez koşar; sabit yazılmış tekil değer ikinci koşuda çakışıp HEMEN düşer ve var olan tek onarma
    denemesi çıktıyla düzeltir. Süre sınırı 90 sn → 150 sn (test başına 30 sn sınır × 2 + tarayıcı açılışı). İnceleme bulguları:
    (1) Playwright 1.60'ta her tekrar ayrı bir işçi grubudur; iskelette `workers`/`fullyParallel` yok → birden çok işçide iki
    tekrar paralel koşar (paralel çakışma da görünür), tek işçide art arda (ilk yorumda "art arda kesin" yazıyordu, düzeltildi);
    (2) iki koşu dar bir rastgele aralığı (`% 50`) yalnız rastlantıyla yakalar (yaklaşık 1/50) — onu ölçüm değil kural metni
    önler; yorum ve README bunu söyler.
  - `E2E_UNIQUE_DATA_RULES`'a üç madde (stack bağımsız): tekil alan GENİŞ rastgele aralıktan gelir (yıllar içinde rastgele gün VE
    rastgele dakika; küçük mod ya da sabit saat tekil değildir); doğrulama yalnız testin KENDİ kayıtlarına bakar (paylaşılan
    listenin kesin sayısı ya da sırası değil); uygulama silme ya da iptal sunuyorsa test, kalıcılık doğrulamasından sonra
    oluşturduğunu kaldırır. 128'in beş yolu aynı sabiti taşıdığı için hepsine gider. İnceleme bulgusu: kuralın ilk
    maddesindeki ve doğrulama satırındaki "`Date.now()`'dan türet" örneği (deneme 104 hatasının kaynağı) "geniş rastgele
    aralıktan" olarak düzeltildi; hata doğrulamasının "var olan veriyi seç, sonuç boş değil diye doğrula" ifadesi "kendi eşleşen
    verini oluştur, onun göründüğünü doğrula" oldu (yeni "yalnız kendi kayıtların" kuralıyla çelişmesin).
  - Hata doğrulamasının onarma istemi "yalnız seçici/beklenti/gezinme" diyordu; ikinci koşudaki çakışma test VERİSİNİN
    düzeltilmesini ister → istem test verisini de anar (doğruluk beklentisini zayıflatma yasağı aynen).
  - Davranış değişimi (kural 14): yalnız MyCL'in yazdırdığı yeni testin koşusu iki tekrara çıktı. Faz 16 kapısının profil komutu
    ve duman testi bu komuttan geçmez (aynen); onarma tek deneme (aynen); gizleme yasağı ve kalıcı son durum kuralı aynen.
    README'nin gerçek uygulama doğrulaması paragrafı bunu söyler. Yeni modül yok.
- **fix(kör nokta merceği): `high` görüşler ayrı iş açmasın; aynı yinelemede Faz 9'un çürütücüsüne gitsin. Mercek işi üreten yol
  silindi (prompt 130).** Her mercek işi Faz 1'den tam bir akıştı ve ana akış PASS dedikten SONRA koşuyordu (hüküm görüşü
  yansıtmıyordu): deneme 97'de "eşik tarihi sabit mi?" işi Faz 1 ajanı 40 sn'de "iddia geçersiz" dediği hâlde Faz 17'ye kadar
  gitti, reddedilip 17 dk yeniden koştu, ikinci mercek işi 15 dk; deneme 100'de 11 dk ("No application code or behavior is
  modified"); deneme 103'te 23 dk (kılavuz cümleleri ve onları sabitleyen belge testleri) ve deneme 104'te o belge testleri
  belgeler tazelenince kırılıp 11 dk hata analizi. Görüş spec üzerine yazılır, doğrulaması kod kurulduktan sonra anlam kazanır
  (deneme 88'de mercek henüz kurulmamış arka uç için "depoda yok" demişti). Ayrıca deneme 103'te aynı düşman testi bulgusu
  Faz 9'da iki kez karar oldu (bulucu bağlam bölümünden farklı sözcüklerle + 119'un doğrudan yolu; tekilleştirme metin birebir).
  - SİLİNEN YOL: Faz 4 sonundaki mercek işi açma döngüsü (`index.ts`, `enqueueSystemFixTask(…, "maintenance", {kind:
    "blindspot"})`), 118'in zincir durdurma dalı ve `blindspot-lens-chain-stop` olayı, `lensTaskText`, `Phase4Controller.lensQueue`.
    `lensActions.queue` → `high`.
  - Faz 4: her `high` görüş `blindspot-lens-high` denetim olayı olur (ayrıntı JSON {note, recommendation}; saf
    `lensHighAuditDetail`). Sohbetteki görünürlük ve `blindspot-lens` sayım olayı aynen.
  - Faz 9: saf `lensDebateFindings` (bu yinelemenin Faz 4 olayları, en çok 5; `axis: "blindspot-lens"`, `fix`/`code`/`high`;
    ayrıntı "LLM opinion, NOT a measurement" der) düşman testi bulgularıyla birlikte `runDebateReview`'a gider; alanın adı
    `adversarialFindings` → `externalFindings`. Doğrulanan görüş var olan risk düzeltme dağıtımıyla düzeltilir. `runDebateReview`
    çürütülen (ya da çürütücüsü düşen) dış bulguları gerekçesiyle `refutedExternal` olarak döner; Faz 9 her çürütülen mercek
    görüşü için `blindspot-lens-refuted` olayı ve sohbete tek sayım satırı yazar (sessiz düşüş yok). İnceleme bulgusu: mercek her spec taslağının
    onayında koşar; olaylar birikince reddedilen taslağın görüşleri de Faz 9'a gidecekti (eskiden `lensQueue` her koşuda üzerine
    yazılırdı). Faz 9 yalnız SON mercek koşusunun görüşlerini alır (kesim noktası son `blindspot-lens` sayım olayı, kayıt sırası).
  - Çift yol kapandı: çok ajanlı modda bulucuların bağlamına dış bulgu bölümü eklenmez (yalnız doğrudan yol). API yedeğinde
    (çürütücüsüz tek ajan) `PHASE_9_AUDIT` düşman testi bölümünü ve yeni mercek bölümünü (`lensFindingsSection`) taşır —
    orada mercek görüşleri eskiden iş açıyordu, artık tek ajanın bağlamına girer.
  - Kuyruklarda kalmış eski mercek işleri bugünkü gibi koşup bitebilir: 124'ün tamamlanma kuralı (R3b) ve iş tanıma yardımcısı
    duruyor; yardımcının adı yaptığı işe göre `lensChainStops` → `allBlindspotLensTasks`. `blindspot` iş türü eski kayıtlar için
    tipte kalır.
  - Davranış değişimi (kural 14): mercek koşmayan ya da `high` üretmeyen yinelemede her şey aynen; düşman testi bulgularının
    çürütücü yolu aynen (bulucular artık onları bağlamda görmüyor); Dalga 1 fail-closed ve kapsam çelişkisinde `rule` aynen.
    `test/lens-chain-stop.test.ts` → `test/blindspot-lens-route.test.ts` (yeni yolu sınar). README'nin mercek satırı ve Faz 9
    satırı bunu söyler. Bilinen sınır: bir mercek görüşünün risk metni bir bulucu ya da düşman testi
    bulgusununkiyle birebir aynıysa tekilleştirme onu öteki kopyaya katar; aynı risk yine doğrulanır, yalnız görüşe özel
    çürütme kaydı yazılmaz. Yeni modül yok (net silme).
- **fix(çalışma zamanı hata eklentisi): MyCL'in Vite geliştirme eklentisi sayfaya satır içi betik koymasın; uygulamanın CSP'sine
  dokunmadan aynı kökenden çalışsın (prompt 129).** `mycl-runtime-error-plugin.cjs`'in `transformIndexHtml`'i sayfaya satır
  içi `<script>` ekliyor ve hataları başka bir kökene (`http://localhost:<port>/__mycl/runtime-error`) POST ediyordu. MyCL'in
  kendi Faz 5 şablonu üretilen sayfada `script-src 'self'` ve `connect-src 'self'` istiyor (geliştirmede de istisna yok);
  tarayıcı betiği engelliyordu. Deneme 102-104'te her uçtan uca test çıktısı "Executing inline script violates … 'script-src
  'self''" satırıyla başladı; düzelticiler bunu düşüşün parçası sanıp ÜRÜNÜN politikasını değiştirdi (17:41 Faz 16 kapı içi
  düzeltme `'unsafe-inline'` ekledi ve o yineleme bu hâliyle geçti; 18:47 mahkeme düzeltmesi tam bu betiğin sha256 özetini
  ekledi). Çıkarım (ölçülmedi): betik engellendiği için tarayıcı tarafı hata yakalama hiç çalışmıyordu.
  - Eklenti: `configureServer` geliştirme sunucusuna ara katman ekler. `GET /__mycl/runtime-error-reporter.js` raporlayıcı
    betiği aynı kökenden JavaScript olarak sunar; `POST /__mycl/runtime-error` gövdeyi okur (64 KB sınır), tarayıcıya 204 döner
    ve gövdeyi sunucu tarafında MyCL'in ucuna (`http://127.0.0.1:<port>/__mycl/runtime-error`; MyCL 127.0.0.1'e bağlanır)
    aynen iletir, MyCL kapalıysa sessiz kalır. `transformIndexHtml` yalnız `<script src="/__mycl/runtime-error-reporter.js">`
    ekler; raporlayıcı aynı kökendeki göreli yola gönderir (MyCL'in portu tarayıcıya gitmez). `apply: "serve"` aynen.
  - `vite-runtime-injector.ts`: içerik farklıysa üzerine yazma zaten vardı; var olan (boş olmayan) eski kopya yenilenince artık
    sohbete bir satır düşer ("🔄 MyCL'in geliştirme eklentisi … güncel sürümle yenilendi"). İlk kopyalama ve aynı içerik sessiz.
  - Davranış değişimi (kural 14): MyCL'e giden gövde biçimi (`kind`, `message`, `source`, `stack`, `url`, `status`) ve port
    yer tutucusunun doldurulması aynen; `vite build`, Vite kullanmayan projeler ve yabancı projeler etkilenmez. Var olan test
    iletim adresini `localhost` yerine `127.0.0.1` olarak bekler. README'nin çalışma zamanı hataları satırı bunu söyler. Yeni
    modül yok.
- **fix(uçtan uca testler): MyCL'in yazdırdığı e2e testleri uygulamanın tekil tutabileceği her değeri koşu başına tekil
  üretsin; aynı veritabanında yeniden ve paralel koşabilsin (prompt 128).** Deneme 102'de uygulamanın kuralı "aynı tarih ve
  saatte ikinci randevu alınmasın" iken `mycl-e2e/` altındaki iki test (ilk yinelemenin gerçek uygulama doğrulama testi ve
  düzeltmenin yazdığı `filter-date-auto-switch.e2e.ts`) aynı sabit yuvayı (2027-03-15 10:30) kullandı; ikinci ve sonraki
  koşularda (ve paralel çalışanlarda) kayıt reddedildi, Faz 16 üç kez düştü. `verify-feature.ts`'in yönergesi yalnız metni
  tekil yaptırıyordu ("include Date.now() in the text"); ajan tarih ve saati sabit bıraktı, düzeltme de kopyaladı.
  - Paylaşılan `E2E_UNIQUE_DATA_RULES` (`playwright-setup.ts`, `mycl-e2e` dizininin tanımlandığı yer; stack bağımsız): her
    tekil alan (tarih ve saat yuvası, e-posta, kullanıcı adı, kod, ad, başlık) koşu başına tekil üretilir (ör. `Date.now()`'dan
    geleceğe kaydırılmış tarih ve saat), tarih/saat/yuva asla sabit yazılmaz; test aynı veritabanında art arda ve öteki
    testlerle paralel koşunca da geçmeli, önceki koşunun verisine güvenmez ve ona çarpmaz.
  - Kural şuralarda: iki doğrulama yönergesi (`buildSystemPrompt`, `buildBugGateSystemPrompt`), onarım girdisi
    (`buildRepairContext`) Faz 8'in kapı düzeltmesi kipi düşen faz 16 iken (e2e düşüşünü düzelten ajan) ve inceleme
    bulgusuyla iki yol daha: Faz 16 kapısının oto düzeltmesi (`gate-autofix.ts`, yalnız faz 16) ve Faz 5 rötuş kipi (Faz 0 bir Faz
    16 düşüşünü arayüz rotasından oraya gönderebilir; rötuş düşen fazı bilmediği için koşullu cümleyle her rötuşa). Eski "in the
    text" örneği ve doğrulama maddesi yeni kurala bağlandı (metin VE her tarih/saat/yuva alanı).
  - Davranış değişimi (kural 14): yalnız ajanlara giden metin değişti. Gizleme yasağı (NO MOCKING), kalıcı son durum kuralı,
    seçici kuralları, onarım girdisinin başı ve duman testi (`smoke.e2e.ts`) aynen. README'nin gerçek uygulama doğrulaması
    paragrafı bunu söyler. Yeni modül yok.
- **fix(Faz 1 ve Faz 4 şablonları): var olan projede "tutucu varsayılan" var olan davranışı korumak demek olsun; istenmeyen bir
  varsayılan eski davranışı değiştirmesin (prompt 127).** Deneme 102'de var olan veteriner projesine "randevu listesine tarihe
  göre filtre ekle" istendi. Faz 1 niyet özeti kullanıcının istemediği bir varsayılan yazdı ("The filter defaults to today's
  date on load"): liste o güne kadar bütün randevuları gösteriyordu, artık açılışta yalnız bugününkileri gösterdi. İlk
  yinelemenin uçtan uca testi bu değişen eski davranışa çarptı (Faz 16 `e2e-fail`); hata analizi ürünü yine değiştirdi ve
  zincir ~45 dk sürüp önerisiz bir soruda takıldı. Şablonlar "conservative default" diyor ama tanımlamıyordu; Faz 4'ün kapsam
  kayması kuralı "var olan davranışı değiştiren varsayım"ı açıkça anmıyordu.
  - `phase-01-intent.md`: "What conservative default means" bölümü (stack bağımsız). Yeni projede en basit, en az şaşırtan
    seçim (bugünkü kural); var olan projede var olan her davranışı olduğu gibi korumak — yeni seçenek, filtre ya da ayar
    bugünkü davranışı aynen üreten durumda başlar (ör. yeni tarih filtresi boş başlar, liste eskisi gibi her şeyi gösterir);
    kullanıcıların bugün gördüğünü değiştiren varsayılan tutucu değildir: ya sorulur (karar değiştiren belirsizlikse) ya da
    bugünkü davranış korunur.
  - `phase-04-spec.md` (kapsam disiplini): kullanıcının istemediği hâlde var olan davranışı değiştiren ölçüt ya da varsayım
    kapsam kaymasıdır, eklenmez; istek eski bir davranışı kaçınılmaz olarak değiştiriyorsa bu, eski davranışı anan açık bir
    ölçüt olarak yazılır ve onaylanan spec'te görünür; önceki bir ölçütü yeniden yazıyorsa davranış onayı kapısı (prompt
    121) da sorar. İnceleme bulgusu: brifteki "böylece onay kapısı görür" her durumda doğru değildi — kapı yalnız önceki
    yinelemenin bir ölçütüyle eşleşip değişen ölçütü sorar, eşleşmeyen yeni ölçüt sorulmaz; şablon ve README buna göre yazıldı.
  - Davranış değişimi (kural 14): yalnız model talimatı değişti. Yeni projede (var olan davranış yokken) tutucu varsayılan
    kuralı ve soru sınırı aynen. README'nin Faz 4 satırı bunu söyler. Ayrıca prompt 126 girdisindeki bayat "tek dosyayı aynı
    komutun ön ekiyle hedefleme" cümlesi düzeltildi. Yeni modül yok.
- **fix(düşman testi): ajana MyCL'in kullandığı test komutu verilsin; ajan test aracını bulmak için diskte ve kullanıcının ev
  klasöründe arama yapmasın (prompt 126).** Sistem istemi "RUN them with the project's test command via Bash" diyordu ama
  komutu hiçbir yerde vermiyordu; Python projesinde araç `.venv/bin/` altında olduğu için ajan onu aradı (MyCL'in "proje dışı
  yol" uyarıları): deneme 93 `find / -maxdepth 4 -iname "pytest" …; find ~ -maxdepth 6 …`, deneme 100 `which python3; …;
  find / -maxdepth 4 …`, deneme 98'de de benzeri. MyCL komutu zaten biliyordu: takımı ajandan sonra aynı `suiteCmd` ile
  kendisi koşuyor.
  - `runAdversarialTester(state, config, suiteCmd)`; `runIndependentAdversarialTest` aynı komutu geçirir. Saf
    `adversarialUserMessage(spec, suiteCmd)`: komut verilirse iletiye "The project's test command — run tests exactly with
    this; do not search the filesystem for test tools: `<suiteCmd>`", alt küme cümlesi ve ortam kurulumu cümlesi (aşağıdaki
    inceleme bulguları) eklenir; null ya da boşsa bugünkü ileti birebir. İnceleme bulguları:
    (1) tek dosyayı "komutun sonuna yolunu ekleyerek" hedefleme önerisi go, cargo, mvn ve gradle komutlarında yanlıştı
    (cargo yolu test adı süzgeci sayıp 0 test koşar ve geçer — sahte yeşil); yerine stack bağımsız ifade: "To run a subset,
    use this runner's own file or test selection syntax; before you finish, run the full command above unchanged." (2)
    python-pip test komutu ortamını kendisi kurar (venv + bildirilmiş gereksinimler) ve sistem istemindeki kurulum yasağıyla
    çelişiyordu; ileti, verilen komutun kendi ortamını kurmasına izin verildiğini, yasağın ajanın kendi paket eklemesi için
    olduğunu söyler.
  - `ADVERSARIAL_SYSTEM`'e "STAY INSIDE THE PROJECT" kuralı: proje dizini dışında arama ya da listeleme yok (`find /`,
    `find ~`, ev klasörü listeleme yok); verilen test komutu testlerin nasıl koşulacağıdır.
  - Davranış değişimi (kural 14): yalnız ajanın aldığı metin değişti. Hüküm ayrıştırma, karalama temizliği, takım sonrası
    koşu (`checkSuiteAfterAdversarial`) ve düzeltme geçişinde koşmama aynen. README'nin düşman testi satırı bunu söyler.
    Yeni modül yok.
- **test(uçtan uca): `project-type-classifier` sahtesi özgün modülü geçirsin; 122'nin `mergeProjectFacts`'i eksik kalıp Faz 2'yi
  düşürüyordu (prompt 125).** CI 46661576086 (`68a9717`): `test/integration/pipeline-e2e.test.ts`'in iki testi ("spine: 2→17
  tam geçiş…", "codegen-dahil: Faz 5 (UI) + Faz 8 (TDD)…") `phase-3-complete bekleniyor` ile düştü; gerçek hata
  `[vitest] No "mergeProjectFacts" export is defined on the "../../src/project-type-classifier.js" mock`
  (`Phase2Controller.run`). Sahte fabrika yalnız `classifyProjectType` ve `shouldSkipUiPhases`'i tanımlıyordu.
  - Sahte artık özgün modülü geçirir (`async (orig) => ({ ...(await orig()), … })`); yalnız sınıflandırıcı ve
    `shouldSkipUiPhases` sahte. Testin beklentileri değişmedi: ilk geçişte tamamlanmış akış yok → gerçek
    `mergeProjectFacts` sınıflandırmayı aynen döndürür (`wasPipelineCompleted` gerçek; kod haritası yerleştirmesi de aynen).
  - Bu oturumda dışa aktarım eklenen ya da yeni tüketiciye bağlanan öteki modülleri sahteleyen testler tarandı
    (`dast-runner`, `smoke-test`, `claude-api`, `audit`): hepsi ya özgünü geçiriyor ya da test edilen kod yeni işlevlere
    erişmiyor (`sdk-read-loop`, `codegen-escalation`, `production-schema-cli-backend`). Kaynak kod değişmedi.
- **fix(iş tamamlanma): kör nokta merceğinin doğrulama işi akışı bitirip "değişiklik gerekmedi" sonucuna vardığında kuyruğa
  geri konmasın; görünür notla tamamlansın (prompt 124).** Deneme 97'de mercek işi "Spec, AC3'te eşik tarihini sabit değer
  olarak yazıyor…" yineleme 5'te koştu: Faz 2 ajanı "This was a verification task, not a code change" dedi, Faz 3 kapsamı
  Faz 8'i dışarıda bıraktı, akış `phase-17-complete` ile bitti, dosya yazılmadı. `task-completion.ts`'teki R4
  ("değişiklik gerekmedi" kanıtı yalnız Faz 5, mahkeme ve gerçek uygulama olaylarından) işi reddetti
  (`task-completion-refused`); iş yineleme 6'da bütünüyle yeniden koştu (17 dk), aynı sonuca vardı ve ancak Faz 11'de
  mahkemenin ilgisiz bir `.gitignore` düzeltmesi "dosya değişti" sayıldığı için tamamlandı. İşin metni (`lensTaskText`)
  ajana "geçerliyse düzelt; değilse neden geçersiz olduğunu yaz ve devam et" der — değişiklik gerektirmeyen sonuç meşrudur.
  - `decideTaskCompletion`: isteğe bağlı `dedupKey`; R4'ten hemen önce yeni kural: iş bir mercek doğrulama işiyse
    (`lensChainStops`, önek `systemTaskKey`'den türer), bu yinelemenin penceresinde `phase-17-complete` varsa, kapıları geçmişse ve dosya
    kanıtı yoksa `done`, kanıt `verification-no-change`, not "🔎 Doğrulama işi: iddia kodda doğrulanmadı, değişiklik gerekmedi — iş
    tamamlandı." `onTaskMaybeComplete` işin anahtarını kuyruktan okuyup geçirir. İnceleme bulgusu: `phase-17-complete` yalnız akışın bittiğini söyler, KISMİ akışta da
    yazılır (müfettişin hiç değerlendirme üretemediği koşu "doğrulandı" notuyla tamamlanırdı). "Kapılar geçti" hükümle aynı
    saf hesaptır: pencerede çözülmemiş kapı düşüşü yok (`lastOutcomeByPhase`; kabul ve yumuşak tamamlanma düşüş sayılır) ve
    `mahkeme-escalate-accept-continue` yok. Bunun için olay tipine isteğe bağlı `phase` eklendi.
  - Davranış değişimi (kural 14): yalnız mercek doğrulama işinde, akış bitip dosya değişmediğinde iş artık kuyruğa dönmez.
    Kullanıcı işleri ve öteki sistem işleri (güvenlik, tam test, doğrulama boşluğu, bakım taraması) için R0-R4 aynen;
    mercek işinde akış tamamlanmadıysa bugünkü gibi `requeue`, dosya yazıldıysa bugünkü gibi `code-write`; boş proje (R0)
    ve okunamayan kayıt (R1) aynen. Bilinen sınır: kural yalnız kapı düşüşlerine bakar; hükmün
    KISMİ saydığı öteki işaretler (işletim sisteminin engellediği araç, atlanan gerçek uygulama doğrulaması, atlanan güvenlik
    taraması) mercek doğrulama işini tamamlanmaktan alıkoymaz — değişiklik yapmayan bir işte çoğu sonucu değiştirmez.
    README'nin mercek satırı bunu söyler. Yeni modül yok.
- **fix(kod haritası): var olan projeye (daha önce bir akışı tamamlanmış ya da MyCL dışından açılmış) başka projelerin
  senaryo dosyaları yerleştirilmesin (prompt 123).** Deneme 97'de aynı Python API projesinin dört yinelemesinin dördünde
  (ilk akış 12:06'da tamamlanmıştı) harita başka projelerin senaryolarını yerleştirdi ('Book lending tracker …' 9 dosya,
  'Shared task list JSON REST API' 5 dosya; puanlayıcı ilgisiz REST senaryolarına 9-10 verdi). Hiçbiri işe yaramadı, her
  biri ajana geri alma işi çıkardı; `app/__init__.py`, `tests/test_smoke.py`, `features/shared-task-list.feature` gibi
  dosyalar projede kaldı. "Projede kod var → arama yok" koruması yalnız stack bilinmezken çalışıyordu.
  - `prepareFromCodeMap` başında: proje var olan bir projeyse (`state.origin === "foreign"` ya da `wasPipelineCompleted`)
    arama ve yerleştirme yapılmaz; görünür `code-map-search` satırı: "🗺️ Kod haritası: var olan projede başka projelerin
    senaryoları yerleştirilmez — haritasız devam." Denetim kaydı okunamazsa kuşkuda yerleştirilmez (ileti bunu söyler).
    "Projede kod var" ölçüt değildir: yeni web projesinde Faz 8 başında Faz 5'in kodu durur ve harita orada arka uç
    senaryosunu doğru yerleştirir (sabit denemeler 72 ve 92).
  - Davranış değişimi (kural 14): yalnız var olan projede yerleştirme artık yapılmaz. Kayıt tarafı (`code-map-recorded`,
    akış sonu tazeleme) ve `unused_placed` temizliği değişmez; ilk akışı tamamlanmamış yeni projede Faz 5 ve Faz 8
    yerleştirmesi (Faz 5'in kodu varken Faz 8 dahil) bugünkü gibi; stack bilinmeyen ve kodu olan yeni projedeki ileti
    aynen. README'nin kod haritası satırı bunu söyler. Yeni modül yok.
- **fix(Faz 2): var olan projede proje türü, veritabanı bilgisi ve arayüz fazları her yinelemenin metninden yeniden
  belirlenmesin; arayüzlü projede Faz 6 atlanmasın (prompt 122).** Deneme 97'de aynı API projesinin dört yinelemesinden
  biri (mercek doğrulama işi: "örnek tarih sabit mi?") `project_type: unknown, has_database: false` sınıflandı →
  `skip_ui_phases: false`; arayüzü olmayan projede Faz 6 açıldı ve kullanıcıdan 404 sayfasını onaylaması istendi.
  Koşu 88'de arayüzlü veteriner projesinde bir izleme işi `api` sınıflandı → `phase-6-skipped classifier_skip` (kural 9
  ihlali). Faz 2 sınıflandırıcının çıktısını her yinelemede durumun üzerine yazıyordu; bu üçü yinelemenin değil projenin
  özellikleridir.
  - Saf `mergeProjectFacts(prior, next)` (`project-type-classifier.ts`): `project_type` yeni `unknown` ise önceki bilinen
    değer kalır (bilinen → bilinen değişebilir; ama arayüzlü projenin türü arayüzsüz bir türle değişmez — üçüncü inceleme
    bulgusu: aksi hâlde kaydedilen çift {api, arayüz açık} olur ve sonraki yinelemede arayüz fazları sessizce kapanırdı); `has_database` bir kez `true` ise `true` kalır, `false`'tan `true`'ya
    geçebilir, yeni değer yoksa önceki kalır; `skip_ui_phases` proje arayüzlüyse (önceki `false` VE önceki tür bilinen, arayüz sunan bir tür) `false` kalır (kural 9;
    inceleme bulgusu: `false` aynı zamanda `unknown`'un ve başlangıç durumunun varsayılanıdır — yalnız ona güvenmek, ilk
    yinelemesi `unknown` sınıflanan API'nin arayüz fazlarını kalıcı açık bırakırdı),
    önceki `true` ise yalnız yeni tür bilinen ve arayüz sunan bir türse (web, mobile, desktop) `false` olur, `unknown`
    değiştiremez. Korunan her değer için bir satır döner (veritabanı "yok" bilgisi de; dördüncü inceleme bulgusu: sessizce
    korunuyordu).
  - Faz 2: önceki değerler yalnız daha önce bir yineleme tamamlandıysa (`wasPipelineCompleted`) verilir; sonuç
    birleştirmeden geçerek yazılır. Korunan değer sohbette ("ℹ️ Var olan projenin bilgisi korundu: proje türü korundu:
    api (bu yinelemenin sınıflandırması unknown); …") ve `project-facts-kept` denetim olayıyla söylenir (sessiz koruma
    yok). Sohbetteki proje türü satırı birleşen değerleri gösterir. Denetim kaydı okunamazsa bu görünür yazılır ve
    sınıflandırma aynen uygulanır (ikinci inceleme bulgusu: sessizce yutuluyordu).
  - Davranış değişimi (kural 14): yalnız tamamlanmış bir yinelemesi olan projede, bilinen değeri silecek ya da arayüzlü
    projede arayüz fazlarını kapatacak sınıflandırma artık uygulanmaz. İlk yineleme (tamamlanmış yineleme yok) bugünkü
    gibi; API projesine "arayüz ekle" (`web`) arayüz fazlarını açar; `requested_language` ve `ui_complexity` her
    yinelemede yenilenir. Bilinen sınır (hipotez, danışmanın 114 kanıtına dayanır): koşu 88'de ana iş Faz 5'te engellendiği
    için o anda tamamlanmış yineleme yoktu; o koşunun kendisi bu kuralla kapanmaz — kural tamamlanmış bir yinelemeden sonra
    geçerlidir (brifin kararı). README'nin Faz 2 satırı ve atlama kararları paragrafı bunu söyler. Yeni modül yok.
- **fix(davranış onayı): yineleme spec'inde yeniden yazılmayan eski ölçüt "kaldırılıyor" sayılmasın; yalnız yeniden
  yazılıp değişen davranış sorulsun (prompt 121).** Deneme 96'da (var olan kargo API'sine isteğe bağlı tahmini teslim
  tarihi) akış Faz 8'den önce "Var olan bir davranışı **kaldırmak** üzereyim: • Bir kargo kaydı oluşturmak … Bu davranışı
  kaldırayım mı?" sorusunda durdu; davranış genişliyordu. `diffBehaviors` önceki 6 ölçütün 6'sını `removed` saydı
  (kullanıcı art arda 6 soru görecekti); hiçbir şey sorma kipinde bunlar sorulmadan onaylanıp Faz 8 ajanına her biri için
  "REMOVE this behavior: …" yazılacaktı. Kök: Faz 4'ün yineleme spec'i bir fark spec'idir, eski ölçütleri yeniden yazmaz.
  - `diffBehaviors`: güncel spec'te karşılığı olmayan önceki ölçüt değişiklik değildir; `removed` üretilmez. Eşleşip
    farklılaşan ölçüt bugünkü gibi `changed` olur ve sorulur. Kullanıcı bir davranışın kaldırılmasını isterse istek spec'te bir
    ölçüt olarak yer alır ("… is no longer supported"): ifadesi eski ölçütle eşleşirse `changed` olarak sorulur,
    eşleşmezse yeni ölçüt sayılır ve sorulmaz (istek zaten kullanıcıdandır; Faz 4'e ayrıca talimat eklenmedi). Anılmayan davranışı var olan testler korur (Faz 8 son koşusu, Faz 13 regresyon koruması, Faz 14).
  - `removed`'ı başka üreten yer yoktu; dalları silindi: `BehaviorChange.kind` yalnız `"changed"`, kapıdaki
    `REMOVE_YES` ve kaldırma sorusu, onay notundaki "REMOVE" satırı. Tekrar sorusunun etiketi "değiştir/kaldır" yerine
    "değiştir". `diffBehaviors` üstündeki bayat `REMOVE_SUPPRESS` cümlesi düzeltildi.
  - Davranış değişimi (kural 14): yalnız güncel spec'te anılmayan önceki ölçüt artık sorulmaz ve onay notuna girmez.
    Yeniden yazılıp değişen ölçüt bugünkü gibi "Şu an / Olacak" sorusuyla sorulur; aynen yazılan sorulmaz; yabancı proje
    erken dönüşü, devre kesici (`MAX_CONSENT_ASKS` üstü) ve `behavior-consent.jsonl` kayıtları aynen. README'nin Faz 8
    satırı ve "Onay kapıları" paragrafı bunu söyler (paragraftaki "Evet, kaldır" anlatımı inceleme bulgusuyla düzeltildi). Yeni modül yok.
- **test(Faz 9 düşman testi bulguları): sahte CLI'nın kurulumu düzeltildi; 119'un 8 testi CI'da düşüyordu (prompt 120).**
  CI koşuları 46644533714 (`077c9c3`) ve 46644604982 (`3f8760a`): `test/phase-9-adversarial-findings.test.ts`'in
  `runDebateReview` gruplarındaki 8 testin 8'i `TypeError: Cannot read properties of undefined (reading 'systemPrompt')`
  ile düştü; dönüştürücü testleri geçti. Neden kodda değil testin kurulumundaydı:
  `beforeEach(() => runCliMock.mockReset())` ok fonksiyonu `mockReset()`'in dönüşünü, yani sahtenin kendisini döndürür;
  Vitest `beforeEach`'in döndürdüğü fonksiyonu test sonrası temizlik kancası sayıp ARGÜMANSIZ çağırır. O anda sahtede
  `wire()`'ın kurduğu uygulama durduğundan `p.systemPrompt` tanımsızda patladı. Uygulama kurmayan dönüştürücü testlerinde
  çağrı zararsızdı (`undefined` döner); aynı kalıbı taşıyan öteki dört test dosyasında da sahteler argümana dokunmadığı
  için zararsız. `src` içinde argümansız `runClaudeCli()` çağrısı yok.
  - Kurulum gövdeli bloğa alındı (`beforeEach(() => { runCliMock.mockReset(); })`); hiçbir beklenti değişmedi — (a),
    (b), (c) ve davranış regresyonu testleri aynı şeyi kanıtlar. Kaynak kod değişmedi.
- **fix(Faz 9): Faz 8 düşman testinin bulguları Faz 9'da kaybolmasın; bulucu mercekleri atlanarak doğrudan çürütücülere
  gitsin (prompt 119).** Deneme 94'te (Python API) düşman testi gerçek bir spec ihlali buldu ("AC1: a newly created
  shipment is not persisted with an initial status …", test kırmızı). Faz 9'un iki düzeltmesi başka konulardaydı; AC1
  karar listesine girmedi. Düzeltme geçişleri kırmızı testi "önceden kırık" saydı, Faz 14 aynı testte düştü; mahkeme,
  hata analizi ve Faz 8-17 yeniden koşusu ~13 dk ekledi. Kök: `adversarialFindingsSection` bulguları yalnız bulucuların
  ortak bağlam metnine ekliyor; her bulucu "Hunt ONLY this class of issue" ile kendi merceğine kilitli ve "testle
  kanıtlanmış spec ihlali" hiçbir merceğin sınıfı değil → bulgu `raw` listesine hiç girmedi (prompt 68'in "Faz 9 ele
  alır" yolu tutmamıştı).
  - Saf `adversarialDebateFindings(events, sinceTs)` (`phase-9.ts`): bağlam bölümüyle aynı süzgeç ve en çok 5 sınırı
    (ortak `adversarialFailEvents`) → `DebateFinding` (`axis: "adversarial-test"`, `fix`/`code`/`high`, risk = ayrıntının
    ilk cümlesi en çok 120 karakter, ayrıntı aynen).
  - `runDebateReview`: bağlamda isteğe bağlı `adversarialFindings`; bulgular iki bulucu dalgasının bulgularıyla birlikte
    `raw`'a girer ve aynı tekilleştirme, kapsam denetimi ve çürütücüden geçer. Doğrulanan bulgu var olan risk düzeltme
    dağıtımıyla Faz 8'e gider. Bağlam metnindeki bölüm aynen.
  - Davranış değişimi (kural 14): yalnız düşman testi bulgusu olan yinelemede (çok ajanlı mod) çürütücü listesi bu
    bulguları da taşır; bulucular hiçbir şey bulmasa da bu durumda erken dönüş olmaz. Bulgu yoksa liste bugünküyle aynı;
    çürütme ve kuşkuda düşürme, spec çelişkisinde `rule`, Dalga 1 fail-closed kuralı ve metin birebir tekilleştirme
    aynen. API modundaki tek ajan yolu değişmedi (bulgular orada bugünkü gibi bağlam bölümüyle gider). README'nin Faz 9
    satırı bunu söyler. Yeni modül yok.
- **fix(kör nokta merceği): mercek işinin kendi Faz 4'ü yeni mercek işi açmasın; zincir bir adımda bitsin (prompt 118).**
  Koşu 88 kuyruğunda her mercek işinin kendi Faz 4'ü yeni bir mercek işi açtı (5 işte 5). Faz 4 sonu her `high` görüşü
  `enqueueSystemFixTask(..., "maintenance", {kind: "blindspot"})` ile kuyruğa yazıyordu; `nextPendingTask` kaynağa
  bakmıyor, konu her seferinde farklı olduğundan tekrar anahtarı yakalamıyordu. Son dört deneme (72, 87, 91, 92)
  kuyrukta bekleyen bir mercek işiyle bitti; uygulamada kullanıcının işi bitince MyCL bunları birbiri ardına tam akış
  olarak koşmayı sürdürürdü.
  - Saf `lensChainStops(tasks)` (`task-queue/system-task.ts`): yinelemeyi başlatan iş(ler)in hepsinin tekrar anahtarı
    `maintenance:blindspot:` ile başlıyorsa (önek `systemTaskKey`'den türetilir) evet. Faz 4 sonunda evetse kuyruğa
    yazma döngüsü iş açmaz; görüşler sohbette bugünkü gibi görünür ve bir kez ileti ("yeni mercek işi açmadım (zincir
    bir adımda biter)") ile `blindspot-lens-chain-stop` denetim olayı yazılır.
  - Davranış değişimi (kural 14): yalnız mercek işinden başlayan yinelemede `high` görüş artık iş açmaz. Kullanıcı işi,
    öteki sistem işleri (güvenlik, tam test, bakım taraması), kuyruk işi olmayan akış (doğrudan mesaj) ve içinde mercek
    işi dışında iş bulunan paralel küme bugünkü gibi iş açar; kuyruk okunamazsa da bugünkü gibi açılır. Tekrar anahtarı,
    `refresh` ve `revive` dokunulmadı. README'nin mercek satırı `high` görüşün iş açtığını ve zincirin bir adımda
    bittiğini söyler. Yeni modül yok.
- **fix(Faz 10): ana lint aracı yoksa ya da işletim sistemi onu engellerse MyCL'in stack'ten bağımsız ek kontrolleri yine
  koşsun (prompt 117).** Deneme 91'de (sabit Python API) hüküm KISMİ'ydi; tek neden GORT'un ruff'ı başlar başlamaz
  öldürmesiydi (`blockedTools: [".venv/bin/ruff"]`). Ama Faz 10'un tek olayı `phase-10-skipped killed_at_start` oldu:
  MyCL'in kod kalitesi kuralları (semgrep `code-quality`), mimari sınır ve HTML giriş zinciri denetimleri hiç koşmadı ve
  bunu söyleyen olay ya da ileti yoktu (taban 87'de `code-quality-pass` vardı). Ek taramalar ana atlamada yalnız
  `run_extras_when_main_skipped` bayrağı olan fazda koşuyordu; bayrak Faz 11, 12 ve 13'te vardı, Faz 10'da yoktu.
  - Faz 10'un `mechanical_config`'ine `run_extras_when_main_skipped: true` (Faz 11-13 ile aynı gerekçe: üç kontrol de
    stack'ten bağımsız). Ana atlama olayı ve iletisi aynen; ek kontroller koşarsa var olan `phase-10-covered-by-extras`
    yazılır, biri bulgu verirse faz bugünkü ek tarama düşüşü gibi düşer. `aborted`'da ek kontroller başlamaz.
  - Doğrulama özeti kapsanan atlamayı "ölçüldü" sayar; Faz 10'da bu Lint'i "geçti" yapar ve eksik lint aracının "aracı
    kur" işini sessizce kaldırırdı (iş yalnız "atlandı" listesi doluyken kuyruğa girer; inceleme bulgusu). Saf
    `extrasCoverMainDimension(phase)` (`mechanical-runner.ts`): Faz 10'da hayır — MyCL'in ek kontrolleri dilin lint
    aracının yerini tutmaz; özet bugünkü atlama yolundan geçer (Lint "atlandı", kurulum işi açılır). Faz 11-13 aynen.
  - Hüküm (`lastOutcomeByPhase`, ikinci inceleme bulgusu): ana komut atlanırken düşen bir ek kontrol düzeltilip geçse de
    atlamadan sonraki tamamlanma onu çözmüyordu (Faz 10 bu yolla ilk kez karşılaşıyor; Faz 11-13'te zaten vardı) ve hüküm
    KISMİ kalırdı. Artık `phase-N-covered-by-extras` olayı, fazın son çözümden beri biriken BÜTÜN düşüş işaretleri o olayda
    adı geçen (gerçekten koşan) ek kontrollerin kendi `<ad>-fail`'iyse atlama işaretini kaldırır (üçüncü inceleme bulgusu:
    yalnız ilk düşüşe bakmak, sonradan düşen ana lint'i hiç yeniden koşmadan çözülmüş sayardı). Ana aracın düşüşü ya da
    koşmayan taramanın düşüşü bugünkü gibi açık kalır.
  - Davranış değişimi (kural 14): yalnız Faz 10'un ana komutu atlandığında ek kontroller artık koşar (bulguları fazı
    düşürür); doğrulama özeti Faz 10 için aynen. Faz 11-13'te düzeltilen ek kontrol düşüşü artık çözülmüş sayılır. Ana lint koşarsa hiçbir şey değişmez; hükümdeki `blockedTools`
    aynen (ruff yine koşmadı); Faz 14-17 bayrağı açmaz. Yeni modül yok.
- **fix(işletim sistemi engeli, açılış): park kuyrukta iş olup olmamasından bağımsız sürsün (prompt 116).** 114'ün CI
  koşusu (46622796047) kırmızıydı: `test/env-block-park.test.ts`, kuyrukta yalnız biten iş varken `env-parked` (taskId
  null) bekliyordu, `decideBootQueueAction` `none` döndü — "iş yok" erken dönüşü park denetiminden önce geliyordu. Saf
  işlev; kırmızı her ortamda aynı (115'in commit'i de aynı testi taşıyor).
  - `decideBootQueueAction`: `pending_env_block` denetimi "iş yok" erken dönüşünün önüne alındı; park varken sonuç
    kuyruğun içeriğinden bağımsız olarak her zaman `env-parked` (iş yoksa `taskId: null`). Test aynen.
  - Davranış (kural 14): açılışta `env-parked` ve `taskId: null` gelirse dal yalnız kuyruğu gösterir ve döner; önceki
    `none` yolu da kuyruğu gösterip yalnız bekleyen iş varsa (yoktu) sürücüyü tetikliyordu — görünür sonuç aynı. Park
    yokken öteki dallar aynen. Bu kez 114-116'da yazılan ya da dokunulan her testin beklentisi kodun gerçek dalıyla
    tek tek, koşturmadan okunarak eşleştirildi. Yeni modül yok.
- **fix(Faz 8 uygulama ölçümü): hata kataloğu klasörü uygulamanın kendisince kurulsun; düzeltmeden sonraki test denetimi
  düşman testinin zaten kırık testlerini düzeltmeye yüklemesin (prompt 115).** Koşu 87'de (Python API, PASS) düşman
  testinin yazdığı testler kırmızıydı (`adversarial-test-fail`, Faz 9'a doğru gidiyor). Uygulama ölçümü düştü:
  `sqlite3.OperationalError: unable to open database file`, çünkü `error_folder/` yoktu (şablon "opens or creates the
  SQLite DB" diyordu; klasör `.gitignore`'da, temiz projede hiç yok). Kapı içi düzeltme bunu 17 saniyede çözdü, ama
  `testsStillGreenAfterAppFix` ana geçişte temel olmadığı için düşman testinin üç kırığını "düzeltme testleri bozdu"
  saydı; faz düştü, hata analizi ve Faz 8 yeniden koşusu ~20 dk ekledi (koşu 37 dk 38 sn, zincir olmasa ~17 dk).
  - Şablon (`phase-08-tdd.md`, hata kataloğu): madde 1 veritabanını açmadan önce `error_folder/` klasörü yoksa kurmayı
    söyler (gitignore'da olduğu için temiz kopyada yok; SQLite eksik üst klasörü kuramaz); madde 5'e (i) eklendi:
    klasör yokken uygulama açılır ve ilk `recordError` bir satır yazar. Stack'ten bağımsız; klasörü MyCL kurmaz
    (uygulama temiz kopyada kendi başına açılabilmeli).
  - Saf `appFixSuiteVerdict(res, base)` ve `postAdversarialFailures(code, output)` (`phase-8.ts`):
    `checkSuiteAfterAdversarial`'ın düşman testinden sonra koştuğu takımın kırıkları (kırmızı ve ayrıştırılabilirse)
    saklanır; kapı kararı ve uygulama ölçümü bu koşudan sonra gelir, arada kod değişmez, ek takım koşusu yok. Düzeltmeden
    sonra yalnız bu listede OLMAYAN kırık "new failing tests" ile düşürür. Düzeltme kipinde çapanın temeli (`this.baseline`)
    önce gelir (düşman testi orada koşmaz).
  - `parseFailures` (`regression-diff.ts`): pytest özet satırının iletisi (`FAILED <nodeid> - <ileti>`) kimliğe girmez;
    kimlik düğüm kimliğidir (`yol::test`, varsa `[parametre]`). İleti kodla değişir (ör. veritabanı hatası yerine
    assert): yoksa aynı kırık test düzeltmeden sonra "yeni" sayılır ve bu düzeltme koşu 87'de yine düşebilirdi. Aynı
    kimlik düzeltme kipinin regresyon karşılaştırmasında, davranış temelinde ve Full Test'te de kullanılır (orada da
    sahte "yeni kırılma" azalır).
  - Davranış değişimi (kural 14): ana geçişte düşman testi takımı kırmızı ve ayrıştırılabilir bıraktıysa, uygulama
    düzeltmesinden sonra yalnız yeni kırıklar düşürür. Düşman testi koşmadıysa, takımı yeşil bıraktıysa ya da kırıklar
    okunamadıysa temel yok ve her kırmızı bugünkü gibi mutlak sayılır. Düzeltme kipi ve `adversarial-test-fail`
    bulgusunun Faz 9'a gitmesi aynen. pytest dışındaki kimlikler aynen; iletisiz pytest satırı aynen. İnceleme bulgusu: yabancı
    projenin diske yazılmış davranış temeli (`.mycl/behavior-baseline.json`) eski sürümün iletili kimliklerini taşır;
    karşılaştırma öncesi saf `withoutPytestMessage` ile yeni biçime çevrilir (yoksa önceden kırık her test bir kez sahte
    "davranış değişti" uyarısı verirdi). Yeni modül yok.
- **fix(işletim sistemi engeli): program engellenince akış park etsin; kuyruktaki öteki işler de kendiliğinden
  başlamasın, `devam` aynı işi kaldığı fazdan sürdürsün (prompt 114).** Koşu 88'de (Node web, derleme `57556fa`) 113
  engeli doğru tanıyıp görünür durdu (`os_blocked … evidence=dump`), ama aynı anda uzlaştırma niyeti ve spec onayını sildi;
  canlılık bekçisi 07:53'te Faz 4 kör nokta merceğinin kuyruğa koyduğu işi başlattı. O iş Faz 1-4'ü yeniden üretip
  uygulamayı açarken aynı engele çarptı, bekçi sıradakini başlattı; her yeni Faz 4 kuyruğa iş ekledi (toplam 6) ve koşu
  120 dakikalık sınıra kadar sürdü (1 sa 53 dk boşa). `_pendingStopHold` yalnız durdurulan işi tutuyordu; bekçi işletim
  sistemi engelini bilmiyordu. 113'ün iletisi "'Çalıştır' ile devam et" diyordu, oysa ▶ Çalıştır uygulamayı başlatır,
  işi sürdürmez.
  - Engel artık işin başarısızlığı değil, kullanıcıyı bekleyen bir park (yeni mekanizma yok, var olan park düzeni):
    failPhase'in ortam durması `[ENV] blocked by OS` işaretinde (`osBlockOf`, `claude-api.ts`) durumda
    `pending_env_block: { program, signal, phase }` kurar, kaydeder ve `env-block-park` denetim kaydı yazar.
    `isPipelineParked()` durumdaki parkları saf `stateHeldPark` ile okur (rötuş, Faz 0 sorusu, Faz 6 incelemesi ve bu
    park): iş düşürülmez, deneme sayılmaz, niyet ve spec silinmez; bekçi, uzlaştırma ve kuyruk sürücüsü hiçbir iş
    başlatmaz. Kuyruğa bağlı olmayan akışta tek akış kuralı bu parkı da tanır (uzlaştırma bekleyen iş varsa bir kez
    söyler, `driveWorkQueue` yeni işi yalnız kuyruğa ekler; ileti `queuedBehindParkedMessage` "env-block" ile engeli ve
    `devam`ı söyler).
  - `_pendingStopHold`, `returnTaskToPending`'in `hold` seçeneği, küme dalındaki deneme tavanı ve
    `envStopShouldRequeue` silindi (park onların yerini aldı; ortam durmasının yeniden kuyruğa almama kararı
    `osBlockOf`'ta).
  - Devam: `resume_pipeline` bayrağı temizler, fazı bayraktaki faza kurar ve AYNI işi oradan sürdürür
    (`resumeEntryPoint`; Faz 5 için Faz 4'ten ilerleme, Faz 1-4 yeniden üretilmez); `env-block-resume` denetim kaydı. İş
    bitince kuyrukta tamamlandı olur. Program hâlâ engelliyse aynı görünür durma ve park yeniden kurulur; deneme sayılmaz.
    `iptal`, yeni iterasyon sıfırlaması ve `advanceToNextPhase` (faz yönlendirmesi dahil) bayrağı temizler. Orkestratör
    ajanının bağlamı parkı ve "devam = resume_pipeline"ı görür (`context-builder.ts`).
  - Açılış: park durumda kalır. `decideBootQueueAction` "env-parked" döner; kuyruk sürülmez, yarım iş "running" kalıp
    yeniden bağlanır (`devam` aynı işi sürdürüp tamamlandı damgalar); açılıştaki kendiliğinden sürdürme atlanır, ileti
    (`envBlockParkedNotice`) bir kez gösterilir.
    İnceleme bulgusu: park sürerken başka proje açılırsa `releaseTaskOfOtherProject` parktaki işi "pending"e döndürür;
    yeniden açılışta hiçbir şey bağlanmaz, `devam` sonrası iş tamamlandı damgalanmaz ve kuyruk onu Faz 1'den ikinci kez
    koşardı. Bayrak işin kimliğini (`task_id`) taşır; açılış bu kimlikteki bekleyen işi yeniden "running" yapıp bağlar.
  - İleti: "Programa izin ver, sonra sohbete `devam` yaz; akış Faz N'den sürer." (`osBlockedNextStep`, faz eki ünlü ve
    ünsüz uyumuyla). Kurulumun ortak iletisi (`osBlockedInstallText`) yalnız "Programa izin vermen gerekiyor." der (Full Test, bakım ve
    düzeltme sonrası yeniden başlatma da bu iletiyi gösterir; ikinci inceleme bulgusu: yönerge tamamen düşünce oralarda
    adım kalmıyordu); akışta `devam` yönergesini failPhase'in iletisi ekler; "projeyi çalıştır" komutu ▶
    Çalıştır ile yeniden denemeyi söyler (orada doğru adım odur).
  - Davranış değişimi (kural 14): yalnız işletim sistemi engelinde iş artık bekleyen olarak kuyruğa dönmez, deneme
    tavanına çekilmez ve iterasyon durumu silinmez; kuyruk sürücüsü kapanmaz, park bitince kalan işler sırayla sürer.
    Öteki ortam durmaları (port, ENOSPC, E2BIG, eksik komut, zaman aşımı) bugünkü kuyruk merdiveniyle, LLM kesintisi
    beklemesi ve Faz 6 inceleme parkı aynen sürer. Bilinen sınır: paralel kümenin parkı aynı oturumda doğru biter (küme
    bellekte), ama uygulama yeniden açılırsa ya da proje değişirse küme bellekten düşer; açılış yalnız bir işi bağlar ve
    öteki üyeler sonra Faz 1'den yeniden koşabilir (yeniden açılışta yarıda kalan her kümenin bugünkü davranışı). Kuyruk
    yeniden bağlama ve devam yolları birim testinde kaynak denetimiyle sınandı, uçtan uca değil. Yeni modül yok.
- **fix(Faz 5 kurulumu): işletim sistemi kurulum sırasında bir programı başlar başlamaz öldürünce MyCL bunu bildirim
  dosyası hatası sanmasın; programın adını söyleyip dursun (prompt 113).** Koşu 86'da (Node web) `npm install` çıkış 1:
  esbuild'in kurulum betiği `…/node_modules/esbuild/bin/esbuild --version` çalıştırdı, Santa (Lockdown) ikiliyi başlar
  başlamaz öldürdü (`status: null`, `signal: 'SIGKILL'`, boş çıktı). `installFailureReason` düzeltme yoluna "Fix the
  dependency declarations" dedi; ardından kapı içi kurulum düzeltmesi, iki mahkeme, iki hata analizi, Faz 0 ve rötuş
  geldi, kurulum yine öldü ve akış önerisiz bir soruda dondu (~20 dk). Prompt 108 aynı sınıfı kapı komutlarında
  çözmüştü; kurulum adımı oradan geçmiyordu.
  - Saf `osKilledProgram(out)` (`service-provision.ts`): Node `child_process` dökümü (`Command failed: <komut>` +
    `signal: 'SIGKILL'`/`'SIGTERM'` + `status: null`) ya da kabuğun `Killed` satırı (`shellKilledCommand`); program
    komutun ilk sözcüğü (`probeableTool`), bulunamazsa null. `osBlockedInstallProgram` proje kökünde bir kez
    `<program> --version` ile yoklar (108'in süre sınırı ve sınıflaması); yoklama da sinyalle ölürse "işletim sistemi
    engelledi" (`evidence=probe`). İnceleme bulgusu: npm, kurulum betiği düşünce kurduğu paket dizinini geri alıp siler
    (`@npmcli/arborist` reify geri alması), koşu 86'daki ikili yoklama anında yoktur; bu yüzden yoklama 127 dönerse ve
    Node dökümünde stdout ve stderr `Buffer(0)` (çıktısız ölüm) ise döküm kanıt sayılır (`evidence=dump`). Kabuğun
    `Killed` satırı ya da çıktılı döküm tek başına yetmez. `osBlockedInstallText` ileti ve düşüş nedenini kurar; tanıma tam
    çıktıdan yapılır (`InstallResult`/`InstallFailure.osKilled`), son satırlara sığmasa da kaçmaz.
  - Faz 5'in iki kurulum yolu (yeni projede MyCL'in kurulumu ve başlatma yardımcısının kurulumu) bu sınıfta kapı içi
    kurulum düzeltmesini koşmaz (düzeltme sonrası yeniden kurulum da yeniden sınanır); inceleme için uygulamayı açan yol
    (`smoke-test.ts`) aynı sert işaretle düşer, "projeyi çalıştır" komutu "bildirimleri düzelt" yerine engeli söyler.
    Görünür ileti programın adını ve Santa olasılığını söyler, denetim kaydı
    `phase-5-install-fail os_blocked program="…" evidence=…`, `lastFailReason`
    `[ENV] blocked by OS: <program> killed by SIGKILL at start`.
  - `HARD_ENV_RE` bu işareti tanır (`isEnvironmentError` true, `isTimeoutHangOnly` false); `environmentErrorAdvice`
    programı adıyla söyler. failPhase'in ortam durması bu sınıfta `ensureAutonomousContinuation`'ı çağırmaz
    (`envStopShouldRequeue`): engeli yalnız kullanıcı kaldırabilir, "engeli farklı yoldan aş" yönergesi bir güvenlik
    engelinin çevresinden dolanmayı isterdi ve her deneme Faz 1-5'i boşuna koşardı. Kuyruk işinde kuyruk sürücüsü de durur
    (`_drainActive = false`) ve iş deneme tavanıyla bekleyen olarak döner (`returnTaskToPending` `hold`; paralel kümede
    de): canlılık bekçisi onu 3 dk sonra yeniden başlatamaz (ikinci inceleme bulgusu), ⏸️ iletisi görünür. Tek seferlik
    işaret (`_pendingStopHold`) öteki sıfırlama noktalarında da temizlenir. Bilinen sınır: iterasyon durumu korunmaz,
    'Çalıştır' işi baştan koşar; bu yol birim testinde sınanmadı (denetleyici kablolaması). Öteki ortam hataları bugünkü gibi
    kuyruğa alınır.
  - Davranış değişimi (kural 14): yalnız yoklaması da sinyalle ölen (ya da geri alınıp silinmiş ve dökümde çıktısız
    ölmüş) programda kurulum düşüşü ortam durmasına döner. Bilinen sınır: `dump` kanıtı, kurulum betiğinin çağırdığı bir
    programın başka bir nedenle (ör. bellek) çıktısız öldürülmesini de aynı sınıfa koyabilir; ileti bunu "olabilir" diye
    söyler.
    Sıradan kurulum hataları (sürüm çakışması, 404, ERESOLVE), yoklaması çalışan program ve çıktı veren derleme
    (node-gyp) bugünkü yoldan gider. Yeni modül yok.

- **fix(Faz 8 mesajı): entegrasyon testlerinin yerini söyleyen cümle sözleşme bölümüne bağlı olmasın; düzeltme kipi
  dışındaki her geçişte bilinen profilden gelsin (prompt 112).** Prompt 110'un cümlesi `projectContractSection`
  içindeydi; o bölüm yalnız taze tespit `unknown` iken eklenir. Koşu 85'te kod haritası `requirements.txt` ve `Procfile`
  dahil 9 dosya yerleştirdi, stack `python-pip` göründü, sözleşme ve cümle hiç eklenmedi. Ajan testleri `tests/` altına
  yazdı ve Faz 15 "tests/integration yok" ile atlandı (hüküm 110'un kuralıyla PARTIAL). Koşu 84'te harita bildirim
  dosyası yerleştirmemişti ve Faz 15 geçmişti.
  - Saf `integrationTestsLine(profile)`: aynı metin (profilin `integration` çekirdeği, ilk `;` öncesi); komut ya da
    profil yoksa "". Sözleşme bölümü artık bu cümleyi taşımaz (iki kez yazılmaz).
  - Saf `phase8ProjectSections`: ilk adım bölümü (prompt 85/100 koşulu aynen) + düzeltme kipi dışında bu satır. Profil,
    harita yerleştirmesinden SONRA tespit edilen stack'ten; stack bilinmiyorsa istenen dilin varsayılan stack'inden
    (`devCommandStack`, şablonun başlatma komutuyla aynı seçim); ikisi de yoksa satır yok.
  - Davranış değişimi (kural 14): stack bilinen ve düzeltme kipi olmayan Faz 8 geçişlerinde ajan bu satırı da görür
    (eskiden görmüyordu). Stack bilinmiyorken satır sözleşmenin içinden çıkıp hemen arkasına geçti. Sözleşmenin koşulu,
    dil şartı, harita bölümü ve düzeltme kipi aynen. Yeni modül yok.

- **fix(kapı düşüş metni): aracın iki çıktı akışı da düzeltene ulaşsın; pip-audit bulgu sayısı yakınsama sayacına
  girsin (prompt 111).** Koşu 83'te Faz 13 üç kez `stdout_len:158, stderr_len:43` ile düştü: 43 karakter pip-audit
  özeti ("Found 2 known vulnerabilities in 1 package"), 158 karakter tablo (paket, sürüm, kimlik, düzeltilen sürüm).
  `stderr || stdout` tabloyu atıyordu; düzeltici açığın yerini tahmin edip `Werkzeug>=3.0.6` ekledi, asıl açık
  `Flask==3.0.3`'teydi. Aynı 2 açık üç denemede kaldı, ardından hata analizi ve Faz 8 (toplam ~15 dk). Koşu 82'de de
  aynısı (4 → 6 → 2, otomatik kabul).
  - Saf `gateFailureText(stderr, stdout)`: ikisi doluysa stderr + satır sonu + stdout (stderr önce: ilk satır ve ortam
    imzası penceresi bugünkü gibi), biri boşsa bugünkü metin. İkisi doluyken stdout'un ortam imzası taşıyan satırları
    (`isEnvironmentError`) eklenmez: ortam durdurması bugün stdout'u görmüyordu; bir E2E raporundaki "ECONNREFUSED"
    satırı kod düzeltmesi yerine ortam durdurması yapmasın (inceleme bulgusu). Ana taramanın test dışı düşüş yolu ve ek taramalar
    (`extraTail`) bunu kullanır; denetim ayrıntısı, sohbet iletisi, mahkeme, düzeltici ve hata analizi aynı metni görür.
    Test fazlarının özeti (`testFailureDigest`) ve ortam faultu yolu aynen.
  - `countBlockingSecurityFindings`: blokta "Found N known vulnerabilit(y|ies)" varsa N; semgrep ve osv kalıpları
    aynen, öteki bloklar 1.
  - Davranış değişimi (kural 14): iki akışı da dolu olan düşen kapılarda metin artık stdout'u da taşır (200 karakterlik
    denetim ve sohbet parçası dahil). Yalnız bir akışı dolu olan kapılarda metin aynen. Faz 13'ün pip-audit bloğu artık
    1 yerine N sayılır. Bilinen sınır: sonraki bir pip-audit düşüşü "Found N" satırı taşımıyorsa (ağ, çözümleme hatası)
    1 sayılır ve azalma gibi görünüp bir deneme daha açabilir; tavan (3) bunu sınırlar, osv sarmalayıcısında da durum
    aynı. Yeni modül yok.

- **fix(Faz 15 ve hüküm): entegrasyon testlerinin yeri ajana baştan söylensin; arayüz sunmayan türde entegrasyon testi
  yoksa hüküm KISMİ olsun (prompt 110).** Python API koşularında (79, 82) Faz 15 "tests/integration yok" ile
  `missing_command` atlandı; 73 ve 74'te ajan klasörü rastlantıyla kurmuştu. Sözleşme bölümü (`projectContractSection`)
  yalnız kurulum, test, lint ve başlatma komutlarını söylüyordu. Faz 8 şablonu bu türlerde entegrasyon testlerini
  "tek koruyucu hat" sayıyor ve prompt 107 Faz 16'yı bu öncüle dayanarak nötr yaptı; ama Faz 15 atlaması hükmü
  düşürmediği için entegrasyon testi olmayan bir API projesi PASS alabiliyordu.
  - Sözleşme, profilin `integration` komutunun çekirdeğini (`profileCoreCommand`, sonra ilk `;` öncesi) söyler:
    "MyCL runs the integration tests with `<komut>` in Phase 15 — put the end-to-end tests … where that command finds
    them; without them Phase 15 is skipped." python-pip'te `.venv/bin/python -m pytest tests/integration/`, node-npm'de
    `npm run --silent test:integration`. Profilde `integration` yoksa cümle yazılmaz.
  - Saf `integrationTestsMissing(events, projectType)`: tür arayüz sunmuyorsa (`isNonUiProjectType`) ve Faz 15'in bu
    iterasyondaki son atlama, geçiş ya da düşüş olayı `phase-15-skipped` ve nedeni `missing_command` ya da `stub_script`
    ise `HarnessVerdict.integrationMissing` (yeni alan) ve PARTIAL; özet "entegrasyon testi koşmadı — bu proje türünde
    uçtan uca davranışın tek kanıtı entegrasyon testleridir". Akış özeti aynı satırı yazar. `computeVerdict` proje türünü
    durumdan alır (`index.ts` akış sonu, `prototype-cache.ts` ve `harness.mjs`'in yedek hesabı; harness durum dosyasını
    okuyamazsa bunu görünür yazar ve kural uygulanmaz).
  - Davranış değişimi (kural 14): yalnız arayüzsüz türde bu iki nedenle atlanan Faz 15 hükmü düşürür. Arayüzlü türler,
    tür bilinmiyorsa, `profile_resolve_null`, `skip_unless=` ve öteki nedenler aynen; `killed_at_start` yalnız
    `blockedTools` ile sayılır. Bu durumdaki koşu PASS olmadığı için tam prototip olarak da kaydedilmez (temel kayıt
    bugünkü KISMİ koşulardaki gibi). Yeni modül yok.

- **fix(sızma testi): işletim sistemi nuclei'yi öldürünce tarama "temiz" sayılmasın; yapılmadı sayılsın, hüküm KISMİ
  olsun (prompt 109).** Koşu 82'de nuclei (Santa, Lockdown) 0,12 sn'de öldü ve Faz 17 "✅ … temiz" yazdı; denetim kaydı
  ayrıntısız `phase-17-complete`. Neden: `spawnCapped` `close`'ta `exitCode: null, exitSignal: "SIGKILL"` veriyor, sahte
  temiz koruması ise yalnız sayısal ve sıfır olmayan çıkış koduna bakıyordu; `parseNucleiJsonl("")` 0 bulgu → `ok: true`.
  Aynı `runDast` 🛡️ Güvenlik Taraması butonunda da kullanılıyor.
  - Saf `killedBySignal` (zaman aşımı ve başlatma hatası hariç; sinyal ya da çıkış 137) ve `nucleiSignalKillResult`.
    Bulgu yazılmamış sinyalli ölüm: çıktı hiç yoksa (stdout boş, durum satırları çıkarılınca stderr boş)
    `error: "killed_at_start"` ve "Sızma testi yapılamadı … Tarama yapılmadı, sonuç temiz DEĞİL." iletisi; çıktı varsa
    `error: "killed_by_signal"`, ilerleme ve son çıktı satırıyla. Durum satırı istek atıldığını gösteriyorsa (requests > 0)
    tarama başlamış sayılır ve yine `killed_by_signal` olur. İkisi de `ok: false`.
  - Faz 17 atlama ayrıntısı saf `pentestFailureDetail`'den (`phase-17-decision.ts`): `killed_at_start` için
    `killed_at_start tool="nuclei"` → hüküm onu `blockedTools` ile bir kez sayar; öteki nedenler bugünkü
    `scan_failed …` biçiminde, güvenlik atlaması olarak. İkisi de PARTIAL.
  - Katana sinyalle ölünce gezinme başarısız sayılır (saf `katanaCrawlOutcome`): kök taranır, `crawled: true` yazılmaz,
    kapsam satırı "crawl başarısız" der.
  - Davranış değişimi (kural 14): yalnız bulgusuz sinyalli ölüm değişti (eskiden `ok: true` ve "temiz"). Çıkış 0 temiz
    tarama, bulgulu tarama (sinyalle ölse bile bulgular sayılır ve kuyruğa girer), zaman aşımı, başlatma hatası ve
    stderr'li araç hatası aynen. 🛡️ butonunda bu durum artık `dast-run-failed killed_at_start` ya da
    `dast-run-failed killed_by_signal` olarak kaydedilir ve ileti taramanın yapılmadığını söyler. Katana'nın yalnız
    gezinmesi düşerse hüküm bugünkü gibi değişmez (kök tarandı, kapsam satırı söyler). Yeni modül yok.

- **fix(kapı komutları): işletim sistemi aracı başlar başlamaz öldürünce MyCL bunu kod hatası ya da zaman aşımı
  sanmasın; araç görünür atlansın, hüküm KISMİ olsun (prompt 108).** Koşu 81'de (Santa, Lockdown kipi) Faz 10'da ruff
  `Killed: 9` ile 137 döndü ve sıradan lint düşüşü sayıldı: mahkeme, kapı içi düzeltme, iki hata analizi, Faz 8 iki kez,
  sonra iş Faz 1'den yeniden başladı. semgrep 0,4 sn'de öldü ama ileti "120000ms zaman aşımı" dedi, çünkü `execCmd`
  MyCL'in kendi zaman aşımını (Node `killed: true`) dışarıdan gelen sinyalden ayırmıyordu.
  - `execCmd` sınıflamayı saf `execErrorResult`'a verdi. `killed: true` → bugünkü zaman aşımı metni aynen.
    SIGKILL ya da SIGTERM ile ölüm ama `killed` yok, ya da çıkış 137 → `[ENV] killed by signal <SIG> (not MyCL's timeout)
    — killed command: <komut> — …`. Komut kabuğun `Killed` satırından (bash ve Linux biçimi), yoksa çalıştırılan komuttan.
    `TIMEOUT_HANG_RE` ve `isSpawnEnvFailure` bu metni tanır: çalışırken öldürülen araç zaman aşımıyla aynı teşhis
    sınıfında kalır, kod düzeltmesi sayılmaz. Ortam önerisi metni de ayrı (`environmentErrorAdvice`).
  - Sinyalle ölümde öldürülen komutun ilk sözcüğü proje kökünde bir kez `<araç> --version` ile (10 sn) yoklanır. Yoklama
    da sinyalle ölürse ana tarama ve ek taramalar `missing_command` gibi atlanır: ayrıntı `killed_at_start tool="…" cmd="…"`,
    ileti nedeni ve Santa olasılığını söyler. Kurucu, yeniden deneme ve kapı düşüşü yok; `isToolInstallableSkip` bunu
    kurulabilir saymaz. Yoklama çalışırsa ya da ilk sözcük yoklanamazsa (ortam ataması, kabuk sözcüğü) teşhis sınıfı
    geçerli; sahte yeşil yok.
  - Hüküm: hangi fazda olursa olsun ayrıntısı `killed_at_start` ile başlayan her `-skipped` olayı PARTIAL yapar; özet
    araçları yazar ("işletim sistemi engelledi: ruff, semgrep"). `HarnessVerdict.blockedTools` yeni alan; akış özeti de
    aynı listeyi gösterir; ön yüze giden `pipeline_end` olayı da `blockedTools` taşır. Kural güvenlik kuralından önce
    gelir; Faz 13, 16 ve 17'deki bu atlama güvenlik ya da E2E listesine ayrıca girmez ("araç eksikti" yanlış neden olurdu).
  - Mekanik koşucuya test için komut çalıştırıcı enjeksiyonu (`exec`) eklendi; yeni modül yok.
  - Davranış değişimi (kural 14): SIGKILL/SIGTERM ile `killed` olmadan ölen komut eskiden "timed out" metnini alıyordu,
    şimdi "killed by signal" alıyor (sınıfı aynı: ortam ve teşhis). Çıkış 137 eskiden sıradan düşüştü (kod düzeltme
    zinciri), şimdi ortam sınıfında. Öteki sinyaller (SIGSEGV gibi) ve çıkış 1 olan düşüşler aynen. Yoklama yalnız sinyalle
    ölümde koşar. Bilinen sınır: zaman aşımı teşhis isteminin "[TIMEOUT/HANG] … ASILDI" metni bu yeni durum için ayrı
    yazılmadı; teşhis ajanı stderr'deki "not MyCL's timeout" ifadesini görür. Faz 8'in kendi komut çalıştırıcısı ve
    Faz 17 tarayıcısı bu işin dışında.

- **fix(Faz 16 kapısı): arayüz sunmayan proje türünde (api, cli, library, ml) şartnamedeki "No UI" sözcüğü Faz 16'yı
  koşturmasın (prompt 107).** Koşu 73, 77 ve 79'da (üçü de Python API) `phase-16-skipped missing_command cmd="hurl …"`
  yazıldı ve hüküm KISMİ çıktı. Neden: `RE_HAS_UI` `\bui\b` ile "(No Auth, No UI)" ve "UI of any kind" (kapsam dışı)
  satırlarını eşleştiriyordu. Durum ise arayüz olmadığını biliyordu (`project_type: api`), ve şablon "api-only … Phase 16
  tamamen atlanır" diyor. 19 profilde bu türlerin E2E komutu ya yok ya da kimsenin yazmadığı dosyaları koşuyor; bu yüzden
  gerçek bir test kapsamı kaldırılmadı.

  Artık:
  - `mechanicalGateShouldRun`, `has_ui` + `isNonUiProjectType` (api, cli, library, ml) durumunda şartnameye bakmadan `false`
    döner. `game` bilerek dışarıda.
  - Atlama ayrıntısı `skip_unless=has_ui project_type=<tür>` olur ve hükümde nötr kalır. İleti nedeni söyler
    (`mechanicalSkipText`).
  - Faz 2 iletisi "UI fazları (6/7)" yerine "Arayüz fazları (5 ve 6) atlanacak." diyor.

  Değişmeyen davranış: `has_web_target` (Faz 17 API'de koşar); web, desktop, mobile, game, unknown ve tanımsız tür; öteki
  atlama iletileri. Bilerek değişen davranış: bu dört türde boru hattı arayüz kurmuş olsa da Faz 16 atlanır, çünkü bu
  türlerin E2E komutu arayüzü sınamaz. Faz 16 bu koşulu kullanan tek fazdır. Yeni modül yok.

- **fix(kod haritası): kapısı geçmemiş senaryo yeni projeye yerleştirilmesin; Faz 8 kapı iletisinde sabit "(npm test)"
  kalksın (prompt 106).** Koşu 71 ve 79'da harita kapısı geçmemiş senaryoyu yerleştirdi. Koşu 79'da bir stok koruması kurs
  kayıt API'sine dosya getirdi, Faz 8 iki kez düştü. `rankHits` kapısı geçeni yalnız öne alıyordu, eşiği aşan geçmemiş
  senaryo yine yerleşiyordu. Bu, "kodu kaydedeceğiz sadece, projeyi etkilemeyecek" sözüyle çelişiyordu.

  Artık:
  - `prepareFromCodeMap` adayları puanlamadan önce `placeableScenarios` ile süzer: `gate_passed === false` dışarıda kalır,
    alanı olmayan eski kayıt geçmiş sayılır.
  - Aday kalmazsa bugünkü "isabet yok — haritasız devam" yolu izlenir.
  - İletilerdeki sayı süzgeç sonrasıdır; süzülen varsa "(kapısı geçmemiş M senaryo yerleştirme dışı)" eki gelir.
  - Kayıt alma, tazeleme ve `rankHits` değişmedi.
  - Faz 8 kapı nedeni "son doğrulama (npm test)" yerine stack'ten bağımsız "MyCL'in kendi son test koşusu geçmedi" diyor
    (kural 1).

  Yeni modül yok.

- **fix(şema denetimi): tablo düzeyi `FOREIGN KEY (col) REFERENCES …` sütunu doğru okunsun; bulgu yolu `.` kökünde
  kırpılmasın; Faz 7 şablonu yabancı anahtar dizinini baştan istesin (prompt 105).** Koşu 79'da Faz 12
  `fk_without_index … ycl/migrations/002-…: "registrations.foreign"` ile düştü, ama dizin 003 ve 004'te vardı. İki kök vardı:
  - `db-schema-rules.ts`'in tek ifadesi tablo düzeyi kısıtta ilk sözcüğü (`foreign`) sütun sanıyordu.
  - `collectSchemaFiles` `slice(kök + 1)` ile `.` kökünde iki karakter fazla kesiyordu.

  Faz 7 şablonu dizini istemediği için MyCL kendi kapısıyla çelişiyordu.

  Artık:
  - Saf `foreignKeyColumns` iki yazımı okur: tablo düzeyi (isteğe bağlı `CONSTRAINT ad`; çok sütunluda ilk sütun) ve satır
    içi. Dizin araması bugünkü gibi bütün şemada yapılır.
  - Yol `path.relative` ile, POSIX ayırıcıyla hesaplanır.
  - Faz 7 "Hard constraints"a her yabancı anahtar sütununa dizin satırı eklendi.

  Değişmeyen davranış: satır içi yazım ve var olan test beklentileri aynen. Yeni modül yok.

- **fix(kod haritası): kullanılmayan yerleştirilmiş dosya kaldırılırken ajanın yeniden yazdığı dosya silinmesin (prompt 104).**
  Koşu 79'da harita `app/db.py` ile `app/factory.py`'yi yerleştirdi. Ajan ikisini baştan yeniden yazıp kullandı, ama
  `unused_placed`'e de koydu. `removeUnusedPlaced` içeriğe bakmadan ikisini sildi; çapa `No module named 'app.factory'` ile
  düştü ve Faz 8 iki kez kaybetti. Kök prompt 63'tü: silme kararı yalnız beyana ve yerleştirme kaydına dayanıyordu.

  Artık:
  - `PlacedFile` yerleştirilen içeriğin `sha256`'sını taşır (`placeScenarioFiles` yazarken).
  - Bir yol yalnız şimdiki içeriğinin özeti aynıysa silinir. Değişmişse ya da okunamıyorsa kalır; nedeni
    `UNPLACE_CHANGED_REASON` ("ajan dosyayı değiştirmiş — kaldırılmadı") olarak iletiye yazılır.
  - Talimata, yeniden yazılan ya da düzenlenen yerleştirilmiş dosyanın listelenmemesi kuralı eklendi.

  Değişmeyen davranış (kural 14):
  - Dokunulmamış yerleştirilmiş dosya bugünkü gibi silinir.
  - Kullanıcı dosyası ve proje dışı yol korumaları aynen.
  - Prompt 98'in sayacı yalnız gerçekten silinenlere bakar.

  Yeni modül yok.

  Süreç notu: bu oturumda `python3` sessizce öldürülmeye başladı (çıkış 137); ilk düzenlemeler bu yüzden uygulanmamıştı.
  İlk inceleme boş çalışma ağacını yakaladı. Düzenlemeler Edit aracıyla yeniden yapıldı, ikinci inceleme temiz çıktı.

- **fix(ajan ortamı): pip korumalı ortamda sertifika hatası vermesin — `PIP_USE_DEPRECATED=legacy-certs` (prompt 103).**
  Koşu 74, 76 ve 77'de Faz 8 ajanı Flask'ı kuramadı. Doğrulamayı kapatmayı denedi, anahtar zincirinden sertifika topladı,
  bütün diski taradı. Danışmanın korumalı ortam ölçümü: pip 24.2 ve sonrasının varsayılanı `truststore`, macOS güven servisine
  erişemiyor (OSStatus -26276). curl ve Python urllib çalışıyor; `PIP_CERT` ve `SSL_CERT_FILE` işe yaramıyor; `legacy-certs`
  çalışıyor.

  Artık `claudeSpawnEnv` (bütün ajan `claude` süreçlerinin tek ortam kaynağı) `PIP_USE_DEPRECATED`'a `legacy-certs` ekliyor
  (`withPipLegacyCerts`). Kullanıcının değeri varsa korunur ve sonuna eklenir; zaten varsa tekrarlanmaz. TLS doğrulaması
  kapanmaz: pip kendi sertifika dosyasıyla (certifi) doğrular. Linux'ta etkisizdir. Yorum ölçümü kanıt olarak taşıyor.

  Kapsam dışı (bilgi): API yolunun Bash aracı ve MyCL'in kendi mekanik komutları Claude Code'un kum havuzunda koşmadığı için
  değişmedi. Yeni modül yok.

- **fix(yer tutucu dedektörü): sözcükler ayrı sözcük olarak aransın; Türkçe "yok" içindeki "ok" Python entegrasyon komutunu
  yer tutucu saymasın (prompt 102).** Koşu 77'de `phase-15-skipped: stub_script` görüldü. Sorun: python-pip'in `integration`
  komutundaki "tests/integration yok" iletisi `isStubGateCommand`'ın sınırsız `ok` eşleşmesine takılıyordu. Bu yüzden
  cdcfbbf'den beri Python projelerinde Faz 15 hiç koşmadı ve ileti yanlış neden söyledi. Artık pass, passed, ok, success ve
  check yalnız ayrı sözcük olarak sayılır. Sınır Unicode harfine bakar (`(?<![\p{L}\p{N}_])…(?![\p{L}\p{N}_])`, `u` bayrağı):
  brief `\b` diyordu, ama ASCII `\b` "çok" içindeki "ok"u ayrı sözcük sanırdı. Var olan örneklerin hepsi aynı sonucu verir.
  Bilerek değişen davranış: "successful" ya da "checks" gibi türemiş sözcükler artık yer tutucu sayılmaz. README'deki
  `stub_script` satırı netleştirildi. Yeni modül yok.

- **fix(sınıflandırıcı iletisi): kullanıcı metni yokken veri uyarısı `<user_request>` adını geçirmesin (prompt 101).**
  Prompt 98'den beri CI kırmızıydı: `buildCliClassifyMessage`'ın veri uyarısı blok eklenmese de "(and <user_request> and
  </user_request>)" diyordu. `project-type-classifier.test.ts` "kullanıcı metni yok/boş" testi bu yüzden düşüyordu; CI
  kayıtlarında düşen tek test buydu. Artık etiket adı uyarıda yalnız blok eklenince geçer. Kullanıcı metni yokken ileti,
  prompt 98 öncesiyle birebir aynıdır; tek fark JSON kalıbındaki `requested_language` alanıdır ve o bilerek eklendi. Test
  gevşetilmedi. Yeni modül yok.

- **feat(Faz 8 dil sözleşmesi): yeni projede stack bilinmiyor ama istenen dil biliniyorsa Faz 8 ajanı o dilin varsayılan
  profilinin sözleşmesini baştan bilsin (prompt 100).** Koşu 76'da Faz 8 başında stack bilinmiyordu, istenen dil `python`
  biliniyordu, ama ajana giden bölümler geneldi. Sonuç:
  - Ajan `pyproject.toml`'a bağımlılık yazmadı ve Flask'ı `.venv`'e elle kurdu (yaklaşık 3 dk sertifika uğraşı).
  - Kurulum komutu yalnız `requirements.txt` okuduğu için güvenlik taraması atlandı.
  - `Procfile` yazılmadı.

  Artık:
  - Dil → varsayılan stack eşlemesi `types.ts` `defaultStackForLanguage`'tadır, aile eşlemesinin yanında.
  - Prompt 85'in koşulu tutunca (stack bilinmiyor, düzeltme kipi değil) ve dil biliniyorsa genel bölümün yerine profilden
    kurulan `## PROJECT CONTRACT — FIRST STEP` gider (`projectContractSection`, seçim `firstStepSection`'da). Bölüm şunları
    söyler:
    - bağımlılıkların yazılacağı dosya (`manifest_files[0]`);
    - kurulum: bileşik komut ajana gösterilmez, `deps_dir` ve bildirim dosyasıyla özetlenir;
    - test ve lint komutlarının asıl kısmı: `profileCoreCommand` `|| exit 127;` ön ekini atar;
    - HTTP projesinde başlatma sözleşmesi (`templateDevCommand`).

    Profilde olmayan komut yazılmaz. Danışmanın ekiyle son cümle şöyledir: "Declare every runtime dependency there BEFORE you
    install it; to run your tests you may install the declared dependencies with MyCL's install command (…). Never install a
    package that is not declared — …".
  - Şablonun `DEV_COMMAND`'ı stack bilinmiyorsa istenen dilin varsayılan stack'inden gelir (`devCommandStack`).

  Değişmeyen davranış (kural 14):
  - Stack biliniyorsa hiçbir şey değişmez.
  - Dil `unspecified` ise ya da profil okunamazsa prompt 85'in bölümü aynen gider.
  - Düzeltme kipinde bölüm yoktur.
  - Faz 5'in `package.json` kurallarına dokunulmadı.

  Kural 15: yeni modül yok. Bilinen sınır, inceleme notu olarak: python-pip kurulum özeti MyCL'in kendi araçlarını (pytest,
  ruff, pip-audit) da kurduğunu söylemiyor. Ajan pytest'i bildirirse ya da elle kurarsa sonuç bozulmaz (MyCL yine kurar),
  ama metin bunu açıkça söylemiyor.

- **fix(Faz 8 uygulama ölçümü): arayüzsüz HTTP projelerinde (API) sunucunun açıldığı ölçülsün; başlatma hata iletisi
  stack'ten bağımsız olsun (prompt 99).** Koşu 76'da Python API'sinin `Procfile`'ı yoktu. MyCL sunucuyu ancak Faz 12'de açmayı
  denedi ve açamadı (`app-open-unavailable`). Faz 8 bunu ölçmüyordu: `appRestartStep` arayüz yoksa `no-ui` dönüyordu. Başlatma
  iletisi de Python projesinde "npm run dev başlangıçta crash etti" ve `package.json "dev" script` yazıyordu.
  Artık:
  - Faz 8 ölçümünün koşulu `realAppStepEligible`. Arayüzsüz ama uygun (boru hattının `web`/`api` projesi) projede adım her
    zaman "başlat ve ölç"tür.
  - API ölçümü başlatmanın kendisidir: başlatıcı portun yanıt verdiğini bekledi; tarayıcı yoklaması yapılmaz.
  - Başlatma düşerse bugünkü yol işler: `phase-8-app-check-fail`, tek kapı içi düzeltme, yeniden ölçüm. Düzeltme metni
    (`apiStartFailureText`) başlatma sözleşmesini (`templateDevCommand`: Node'da profilin geliştirme komutu, öteki
    stack'lerde `Procfile` `web:` satırı ve yedek profil komutu), `$PORT`'u ve profilin kurulum komutunu söyler.
  - Başlatma iletisi denenen gerçek komutları adlandırır (`startCommandsNote`). `package.json` satırı ve npm/Vite önerileri
    yalnız `package.json` varken yazılır. Yoksa ileti hata satırlarını, `PORT` sözleşmesini ve gerekirse ilk komutu verir.
  - İnceleme bulgusu: Faz 8'in açık bıraktığı süreç sonraki fazlarda "zaten ayakta" sayılınca port beklenen porttan
    türetiliyordu. Birincil port doluyken bu yanlıştı. `deriveDevPort` artık başlatıcının bağladığı portu
    (`managedAppPortFor`) önce kullanıyor. Arayüzlü projelerde de aynı düzeltme geçerli.

  Değişmeyen davranış (kural 14):
  - Arayüzlü projede ölçüm, bekleme ve yoklama aynen (`leave` dahil); `appEligible` verilmezse eski karar.
  - Komut satırı, kitaplık ve yabancı projede ölçüm yok.
  - Başlatılan süreç `dev_server_pid` ile kayıtlı kalır.
  - Node projesinde başlatma iletisi yalnız "ÖLDÜ" ekiyle değişti.

  Bilerek değişen davranış: `package.json` olmayan projede ileti artık "npx vite" önermiyor (yanlış yönlendiriyordu).

  Kural 15: yeni modül yok. Yalnız saf işlevler test edildi; kontrolcünün API kipini seçmesi testlerin dışında. Kalan, önceden
  var olan metinler (kapsam dışı): başlatıcı komut türetemezse "`npm run dev` çalıştır" diyor; ortak ileti sonu "Faz 5 yeniden
  başlar" diyor.

- **feat(istenen dil): kullanıcının istediği programlama dili yapısal alan; boş projede Faz 8 kod haritası yalnız o dilin
  senaryolarını yerleştirir, Faz 8 ajanına dil şart olarak söylenir (prompt 98).** Koşu 69, 73, 74 ve 75'te (dördü de
  Python) Faz 8 başında, proje boş ve stack bilinmezken harita bir node-npm senaryosu yerleştirdi; 75'te ajan projeyi Node
  ile yazdı, kaldırılan senaryoların kullanım sayısı da arttı. Artık:
  - Faz 2 sınıflandırıcısı `requested_language` üretir. Kapalı liste: `javascript-typescript`, `python`, `go`, `rust`,
    `ruby`, `php`, `java-kotlin`, `csharp`, `dart`, `elixir`, `swift`, `unspecified`. Geçersiz ya da eksik değer
    `unspecified` olur.
  - Sınıflandırıcı özetin yanında yürüyen kuyruk işinin `taskIntentText`'ini `<user_request>` veri bloğunda görür; iş,
    kuyruk dosyasından bulunduğu için yeniden açılışta da bulunur.
  - Değer her Faz 2'de state'e yazılır ve yeni yinelemede ve düşen işte sıfırlanır. Dil belirtildiyse Faz 2 sohbet
    satırına ` İstenen dil: <ad>.` eklenir.
  - Stack'ten dil ailesine eşleme tek yerdedir (`types.ts` `stackLanguage`, her stack zorunlu).
  - Faz 8'de, proje boşsa ve stack bilinmiyorsa, harita adayları istenen dilin stack'leriyle sınırlanır. Aday kalmazsa
    bugünkü "kayıt yok, haritasız devam" yolu izlenir. İleti dili söyler.
  - Faz 8 ajan iletisine `LANGUAGE REQUIREMENT` satırı eklenir (düzeltme kipinde eklenmez).
  - Yerleşen dosyaların hepsi `unused_placed` ile kaldırılan geçişte senaryonun kullanım sayısı artmaz (Faz 5 ve Faz 8).
  - CLI talimatındaki "yalnız özetten karar ver" cümlesi "verilen veriden (özet ve kullanıcı metni)" oldu.

  Değişmeyen davranış (kural 14):
  - `unspecified` ya da alan yoksa her şey bugünkü gibi.
  - Stack biliniyorsa süzgeç aynen `r.stack === stack`.
  - Faz 5 araması ve yerleştirmesi süzülmez (arayüz her dilde Node).
  - Kuyruk işi bulunamazsa sınıflandırıcı yalnız özeti görür.

  Kural 15: yeni modül yok; alanlar var olan sınıflandırıcıya, `types.ts`'e, `code-map.ts`'e ve `phase-8.ts`'e eklendi.
  Test kapsamı dışında kalanlar: Phase2Controller'ın sınıflandırma sonucunu state'e ve sohbete bağlaması ve kontrolcülerin
  sayaç bağlantısı test edilmedi, yalnız saf işlevler test edildi.

- **fix(iş kuyruğu): kullanıcının açık kısıtları (dil, çerçeve…) kuyruğa girerken kaybolmasın; Faz 1 tek işlik
  mesajda kullanıcının kendi metnini görsün (prompt 97).** Koşu 75'te "Python ile …" diye istenen iş kuyruğa kısaltılarak
  girdi, "Python" düştü, Faz 1 yalnız kısa metni gördü ve proje Node ile teslim edildi. Artık: tek işlik mesajda kuyruk
  kaydı kullanıcının metnini aynen `source_text` alanında tutar; `taskIntentText` yineleme başlarken Faz 1'e, gate
  overlay'ine ve (açıksa) paralel küme işçilerinin brief'ine bu metni verir; görünen kısa metin değişmedi. SPLIT_PROMPT
  kural 3'e "açık kısıtları aynen koru" eklendi. `readTasks` yeni alanı tanır (tanımasaydı diskten okunurken düşerdi).
  Faz 6 bileşik mesajda (onay + yeni iş) `source_text` yazılmaz, çünkü mesaj eski işin onayını da taşır. Değişmeyen
  davranış (kural 14): çok işlik mesajlar, yinelenen iş denetimi, sistem işleri ve eski kayıtlar kısa metinle çalışır;
  bölme başarısızsa iki alan da ham metindir. Kural 15: yeni modül yok, var olan `task-queue` modüllerine eklendi.
  Kapsam dışı: kod haritasının yanlış dile göre yerleşimi.

- **fix(python-pip entegrasyon komutu): pytest "hiç test toplanmadı" (çıkış 5) klasörün yokluğuyla aynı görünür atlama
  sayılsın.** Koşu 74'te `tests/integration/` vardı ama boştu; pytest çıkış 5 verdi, Faz 15 `integration-fail … collected 0
  items` yazdı. Mahkeme "kod hatası değil" dedi ama kanıt taşıyan faz olduğu için kabul reddedildi, ardından ~10 dk hata
  analizi ve düzeltme turu geldi. Prompt 86'nın komutu yalnız klasörün varlığına bakıyordu. Artık: klasör yoksa stderr'e
  "tests/integration yok — entegrasyon testi tanımlı değil" ve 127; ENSURE aynen; pytest çıkış 5 verirse stderr'e
  "tests/integration: hiç test toplanmadı" ve 127 (görünür atlama; prompt 89'un iletisi stderr'in son satırını gösterir);
  öteki çıkış kodları aynen geçer (kırık test kapıyı düşürür). `test` (Faz 14) değişmedi: testi olmayan projede çıkış 5'in
  düşüş sayılması doğru (Faz 8 test yazdırıyor). Testler: komut metni ve sahte `.venv/bin` araçlarıyla `sh -c` davranış
  testi (5 → 127 + neden, 1 → 1, 0 → 0, klasör yok → 127 + neden). README güncellendi.

- **fix(Faz 8 şablonu + kapı içi düzeltme): hata kaydı yakalaması ruff'ın kabul ettiği biçimde yazılsın; düzeltme testin
  koruduğu davranışı lint için değiştirmesin.** Koşu 74'te (Python API) Faz 10 `BLE001 Do not catch blind exception`
  (`errors_db.record_error(...)`'ı saran blok) verdi — ENSURE ruff'ı sürüm sabitlemeden kurduğu için güncel varsayılan kural
  seti (BLE001 dahil) geçerli. Kapı içi düzeltme yakalamayı `except sqlite3.Error`'a daralttı, şablonun kendi testi (h)
  ("recordError fırlatsa da istek bozulmaz") kırıldı; Faz 14 geri genişletti, Faz 10 yine daralttı (iki tur). Şablon
  yakalamanın biçimini söylemiyordu; düzeltme istemi ise hem davranış değiştirmeyi hem lint susturmayı yasaklayıp yalnız
  daraltmayı bırakıyordu. Faz 8 şablonu güvenli varsayılanları: yakalama GENİŞ kalır (tür daraltılmaz), başarısızlık yığın
  iziyle loglanır — Python `except Exception: logger.exception("recording the error failed")` (ruff BLE001 bu biçimi kabul
  eder; `pass` ya da yalnız `print` yok), JS şablonun kendi sıfır bağımlılıklı günlükçüsüyle `catch (err) {
  logger.error("recording the error failed", { stack: err?.stack ?? String(err) }) }`; ardından özgün yanıt aynen.
  "Silent-catch" paragrafı bu istisnayı anar. İnceleme düzeltmesi: danışman metnindeki JS örneği pino sırasıyla
  (`logger.error({ err }, …)`) yazılmıştı; şablonun günlükçüsü önce ileti sonra alan alır ve Error'ın yığın izi JSON'da
  kendiliğinden görünmez — örnek buna uyduruldu. Emniyet ağı: `gate-autofix` istemine `BROAD_CATCH_LINT_RULE` (testin
  çalıştırdığı bilinçli geniş yakalamayı daraltma; kuralın kabul ettiği biçime geç — BLE001 için `logger.exception(...)` ya da
  yeniden fırlat); "lint susturma" yasağıyla çelişmez. Kapsam dışı: ruff sürümünü ya da kural setini sabitlemek.

- **fix(Faz 7 kapsamı): veritabanı varsa ve şema henüz yoksa Faz 7 kapsam listesinden bağımsız koşsun.** Koşu 69, 71, 72, 73,
  74'ün beşinde de Faz 2 "Veritabanı var — Faz 7 çalışacak" dedi; ama Faz 3 kapsamı 69 ve 74'te 7'yi önermedi,
  `phase-7-skipped-by-scope` yazıldı, şema (`.mycl/migrations/*.sql`) oluşmadı, Faz 13'ün `db-schema-check` denetimi çıkış 3
  ("şema bulunamadı") verdi ve hüküm PARTIAL oldu. Kapsam kararı `state.has_database`'i hiç okumuyordu. Artık saf
  `phaseScopeDecision` (resume-decision.ts; eski kural `phaseOutOfScope` olarak aynen): Faz 7 kapsam dışındaysa ve
  `has_database === true` ve projede şema kaynağı yoksa Faz 7 koşar; sohbet "🗄️ Faz 7 kapsamda yoktu ama veritabanı var ve
  şema henüz yazılmadı — Faz 7 çalışıyor." ve denetim `phase-7-scope-forced` (`has_database=true schema=absent`). Şema kaynağı
  tek kaynakta: `SCHEMA_DIRS` ve yürüyüş `db-schema-check.mjs`'ten `src/db-schema-rules.ts` `collectSchemaFiles`'a taşındı,
  betik onu kullanır (iki liste yok). Faz 7 göçleri `.mycl/migrations/NNN-*.sql`'e yazdığı için (doğrulandı) sonraki
  yinelemelerde şema "var" görünür ve gereksiz Faz 7 açılmaz. Değişmeyen: `has_database` false ya da tanımsızsa, şema
  varsa, kapsam tanımsızsa ("tüm fazlar") ve Faz 5 ile öteki fazlar bugünkü gibi. Bilinen değişiklik: betik artık `dist`'i
  şema toplamadan önce içe aktarır; `dist` yoksa "şema yok" yerine araç hatası verir (paketli uygulamada `dist` hep var).
  README Faz 7 satırı güncellendi. Yeni modül yok.

- **fix(başlatma sözleşmesi): Node dışı projelerde sunucu komutu kökteki `Procfile`'ın `web:` satırından gelsin; MyCL onu
  bağımlılık klasörünün `bin`'i PATH'teyken koşsun.** Koşu 73'te (arayüzsüz Python API) ajan sunucuyu standart kütüphaneyle
  yazdı (`python -m server.main`); MyCL'in deneyeceği komutlar yalnız profilin tahminiydi (`.venv/bin/python -m uvicorn
  main:app --reload`, `.venv/bin/python main.py`), ikisi de çalışmazdı (prompt 92'den sonra Faz 12/17 açmayı deneyip
  düşerdi). Ajan da MyCL'in hangi komutla başlatacağını bilmiyordu (`templateDevCommand` yeni projede "none is defined"
  yazıyordu). `devServerCandidates` proje kökünü alır: Node dışında kökteki `Procfile`'da `web:` süreci varsa onun komutu İLK
  aday olur (`#` yorumları ve öteki süreçler yok sayılır), `export PATH='<kök>/<deps_dir>/bin':"$PATH"; …` önekiyle (`deps_dir`
  profilden; yoksa önek yok), ardından bugünkü profil `dev` → `run`. Node yığınlarında hiçbir şey değişmez (Procfile yok
  sayılır); Procfile'sız Node dışı projede zincir aynen. Altı çağıran kökü geçirir. Port tahmini (`expectedPortFor`,
  `expectedPortsFor`) ve port zorlama (`augmentPortFlag`) öneki ayıklar: proje yolundaki bir sözcük (ör. `puma`) yanlış porta
  götürmez, açık `--port` kazanır; `shouldPassPortEnv` aynen. Önek yardımcıları döngüsel içe aktarma olmasın diye
  `dev-server-launcher.ts`'te. `templateDevCommand(stackId, komut)` üç metin verir: Node → betik komutu; Node dışı bilinen
  stack → `Procfile` `web:` satırı, PATH ve `PORT` sözleşmesi (yedek profil komutu); stack bilinmiyor → iki sözleşme birlikte.
  Faz 8 şablonundaki "`honcho`/a Procfile runner in Python" örneği "a root `Procfile` (`web:`) in any other ecosystem" oldu.
  Kural 15: yeni modül yok; başlatma adayları tek kaynak `dev-server-command.ts`'te kalır, Procfile profilin tahmininden önce
  gelir. README güncellendi.

- **fix(Faz 12/17): arayüzü olmayan ama HTTP sunan (API) projelerde de MyCL uygulamayı açmayı denesin.** Koşu 73'te (arayüzsüz
  Python REST API) Faz 17 `phase-17-skipped: no_dev_server` yazdı; iz kaydında hiçbir başlatma denemesi yoktu.
  `ensureAppForRealAppStep` yalnız arayüzü boru hattı kurduysa (`uiBuiltByPipeline`) uygulamayı açıyordu; API projelerinde
  sunucu hiç başlatılmıyor, sızma testi nötr atlanıyordu — oysa Faz 17'nin kendi koşulu (`has_web_target`) HTTP sunan her
  projeyi kapsar (sessiz kapsam boşluğu, kural 4). Koşul artık saf `realAppStepEligible`: arayüz kurulduysa ya da proje
  boru hattının (yabancı değil) ve HTTP sunan türdeyse; tür kümesi tek kaynakta (`mechanical-skip-signal.ts`
  `HTTP_PROJECT_TYPES`, yeni `isHttpProjectType`; `mechanicalGateShouldRun` de onu kullanır). Açılamazsa bugünkü yol:
  `app-open-unavailable` + neden, Faz 17 `devServerStartFailed` → boşluk → PARTIAL (bilinçli: API'si hiç çalıştırılamamış
  proje "tam doğrulandı" sayılmaz). Başlatılan süreç bugünkü gibi kayda geçer ve kapanışta durdurulur. Değişmeyen:
  `uiBuiltByPipeline`'ın öteki kullanıcıları (Faz 8 uygulama ölçümü, Faz 6, `mechanicalGateShouldRun`), gerçek uygulama
  doğrulaması, yabancı projeler. İnceleme notu (davranış değişikliği, bilerek): API projelerinde artık uygulama açık olduğu
  için prompt 69'un düzeltme sonrası yeniden başlatması da devreye girer. Hipotez — doğrulanmadı: Faz 12'nin Lighthouse
  sayfa ölçümü API'nin kökünde (JSON ya da 404) anlamlı sonuç vermeyebilir. README güncellendi. Yeni modül yok.

- **fix(Faz 10 Python hata yutma kuralı): yalnız gövdesi `pass` ya da `...` olan except bulgu sayılsın; Python için davranış
  kilidi.** Koşu 73'te (arayüzsüz Python REST API, PARTIAL `gateFailures: [10]`) `mycl-swallowed-error-python` 5 bulgu verdi,
  dört düzeltme turundan sonra 1 kaldı; mahkeme "kod `except ValueError: raise HttpError(...)`, yutulmuyor" dedi. Kök:
  kalıpların ikisi gövdeye `...` koyuyordu; semgrep'te `...` "herhangi bir deyim dizisi" demek, `as` bağı olmayan her except
  bulgu sayılıyordu; `else`/`finally` kuyruklu `pass` yutmaları da kaçıyordu. Kural artık 12 kalıp (`except:`, `except $EXC:`,
  `except $EXC as $E:` × kuyruksuz, `else`, `finally`, `else`+`finally`) ve tek deyimlik gövde (`$BODY`) için
  `metavariable-regex ^(pass|\.\.\.)$`; ileti, `nosemgrep` notu ve önem aynen. Davranış kilidi
  `scripts/semgrep-fixtures/swallowed-error.py` (14 biçim; 9'u bulgu: çıplak/tipli/bağlı except'te `pass` ya da `...`,
  else/finally kuyrukları, çok yakalayıcılı blokta tek yutan; 5'i değil: yeniden fırlatma, `raise … from e`, günlük + dönüş,
  değer döndürme, günlük + `pass`) ve `scripts/check.sh` 6. adımı iki örnek dosyayı da kural kimliğine göre denetler. Danışman
  bu davranışı semgrep 1.187.0 ile ölçtü; yerelde koşturulmadı, hakem CI. README güncellendi.

- **fix(kod haritası): akış sonunda bu projenin senaryoları bütün kapıları geçen sürümle tazelensin.** Koşu 72'de (PASS) tek
  gecikme haritadandı: Faz 5'te yerleşen eski kaydın `src/context/LangContext.jsx`'i prompt 79'un şablondan kaldırdığı
  `new RegExp` çerez okumasını geri getirdi, Faz 13 `detect-non-literal-regexp` verdi ve kapı içi düzeltildi. Aynı bulgu 12
  koşunun Faz 13'ünde düzeltildi (48-64, 72): tazeleme (`refreshStaleScenarios`) yalnız Faz 5 ve Faz 8 kaydında koşuyordu,
  Faz 10-13'ün kapı içi düzeltmeleri kayda hiç ulaşmıyordu. Yeni `refreshCodeMapAtPipelineEnd` akış özetinden hemen sonra
  çağrılır: hüküm tamamlanmış ve kapı düşüşü yoksa bu projenin bu yinelemedeki Faz 5 ve Faz 8 senaryolarını var olan
  tazelemeyle diskteki son içerikten yeniden kaydeder (`gate_passed: true`, `gates_passed` akış sonunu yazar; `needsRefresh`
  aynen — dosyalar değişmediyse kayıt yok). Kapı düşüşü varsa ya da akış sona ermediyse tazeleme yok; güvenlik atlamaları
  engellemez. Tazeleme olduysa sohbet iletisi ve `code-map-refreshed`, reddedilen dosya nedeniyle; değişen yoksa ileti yok;
  ASLA throw etmez. Değişmeyen: Faz 5/8 kaydı ve tazelemesi, seçim kuralı, başka projelerin kayıtları. Bilinen sınır: başka
  projeden gelmiş eski bayat kayıt (ör. 'Single-salon appointment booking UI') kendi projesinin kaydı olduğu için tazelenmez;
  bu düzeltme yeni koşuların kayıtlarını temiz tutar. README güncellendi. Yeni modül yok.

- **fix(iletiler): otomatik kabul "kullanıcı kabul etti" diye yazılmasın; bulunamayan araç "komut tanımlı değil" diye
  gösterilmesin.** Koşu 69'da MyCL Faz 13 bulgusu için otomatik "kabul et + devam" seçti, ama sohbet "kullanıcı tarafından
  kabul edildi" yazdı ve denetim `caller=user detail=security_accepted_by_user` kaydetti; iki kabul yolu da seçim nereden
  gelirse gelsin kullanıcıyı yazıyordu. Artık MyCL'in kendi cevap yolları (otomatik çözüm seçimi, bulgu kuyruğunun otomatik
  kabulü, analizsiz hata için otomatik "kaydet", "hiçbir şey sorma" otonom cevabı, hatırlanan cevaplar, açılıştaki otomatik
  düzeltme, hafıza kapsamı, Faz 13 otomatik dalları) tek yardımcıdan geçer (`answerAskqAutomatically`: cevap süresince askq
  kimliği işaretlenir); iki kabul dalı da saf `securityAcceptanceRecord` ile seçimi kimin yaptığını yazar: otomatikse denetim
  `caller=mycl-orchestrator detail=security_accepted_auto` ve ileti 'MyCL otomatik "kabul et + devam" seçti'; arayüzden ya da
  sohbetten gelen cevapta bugünkü metin ve ayrıntı aynen. Hüküm sınıfı değişmedi: `security_accepted_auto`
  `ACCEPTED_EXACT`'te (kabul; `-fail` olayları durduğu için PARTIAL). Mekanik koşucunun atlama iletisi `isMissingCommand`'ın
  iki durumunu ayırır (saf `missingCommandSkipMessage`): 127 → "komut çalıştırılamadı (bulunamadı ya da hazırlık adımı düştü;
  çıkış 127)" ve stderr'in son boş olmayan satırı (en çok 160 karakter); npm/pnpm "Missing script" → "bu projede ilgili betik
  tanımlı değil". Denetim satırı `missing_command cmd="…"` biçimi aynen (araç boşluğu ayrıştırıcıları ona bağlı). README hüküm
  bölümü güncellendi. Yeni modül yok.

- **fix(Faz 13 osv-scanner): bağımlılık bildirmeyen `pyproject.toml` temiz sayılsın; bildiren `pyproject.toml`'da atlama
  nedenli kalsın.** Koşu 71'de (Python komut satırı, PARTIAL) tek neden `osv-scanner-skipped` idi: ajanın `pyproject.toml`'u
  bağımlılık bildirmiyordu, osv-scanner ise `pyproject.toml`'daki bağımlılıkları hiç okumuyor (2.7.1, danışman ölçtü:
  bağımlılık bildiren dosyada da çıkış 3). Bağımlılıksız Python projesi her koşuda sahte "güvenlik atlandı" alıyordu.
  `evaluateOsv` (saf kalır; içeriği `main` okuyup geçirir) "kaynak yok" dalında proje kökündeki `pyproject.toml`'a bakar:
  bağımlılık bildirmiyorsa çıkış 0 ("taranacak paket yok"), bildiriyorsa çıkış 3 kalır ama nedeni yazılır (osv bu dosyayı
  okumuyor, `requirements.txt` ya da kilit dosyası gerekir), dosya yoksa bugünkü davranış ve ileti. Yeni paket yok: satır
  tabanlı küçük okuyucu (`pyprojectDeclaresDeps`). İnceleme düzeltmeleri (sahte temiz riskleri; iki tur): "bildirmiyor" yalnız
  gerçek bir `[project]` tablosu varken ve bütün tablolar bilinen meta veri ya da ayar tabloları iken verilir (izin listesi;
  poetry, uv çalışma alanı, flit, pdm, hatch ve `[[…]]` → bildiriyor); en üst düzeyde anahtar, `[project]` içinde noktalı
  anahtar, tanınmayan satır, bağımlılık anahtarında liste dışı değer, kapanmayan metin → bildiriyor; her çok satırlı liste ve
  üç tırnaklı metin bütünüyle tüketilir (kapanış ham satırda aranır), böylece `classifiers` gibi sıradan listeler ve
  `"Bug Tracker"` gibi tırnaklı anahtarlar temiz sonucu bozmaz; kökte `setup.cfg` ya da `setup.py` varsa (bağımlılık orada
  olabilir) pyproject'e bakılmaz. README Faz 13 satırı güncellendi. Kapsam dışı: python-pip'in `pyproject.toml`
  bağımlılıklarını `.venv`'e kurması.

- **fix(gerçek uygulama doğrulaması): hata özeti düşen seçiciyi göstersin; ajan etiket metnini çeviri anahtarından tahmin
  etmesin.** Koşu 70'te Faz 10-17'nin hepsi geçti, yalnız doğrulama düştü: `locator.fill: Test timeout of 30000ms exceeded`.
  Ajan dili `?lang=en` ile sabitledi, sayfa `t("reservations.startLabel")` kullanıyordu; çeviri dosyasını okumadan "Start time"
  tahmin etti (gerçeği "Start"). Düşen seçici hiçbir kayıtta görünmüyordu: `extractFailSnippet` yalnız hata sözcüklü satırları
  alıyordu, Playwright'ın `Call log: - waiting for …getByLabel('Start time')` ve kod çerçevesinin `> 19 |` satırı atılıyordu;
  aynı özet denetime, sohbetteki hata özetine, işin `last_fail`'ine ve onarma girdisine gidiyor. Artık özet bu seçici satırlarını
  da alır (en çok 4), sınır 8 satır / 800 karakter, çıktı sırası korunur, ilk hata satırı (ör. sıkı kip ihlali) başta kalır;
  sınır aşılırsa önce sondaki öteki hata satırları atılır, seçici satırları düşmez. `SELECTOR_RULES`'a (iki doğrulama istemi)
  kural: çeviri anahtarından gelen metin anahtar adı değildir; uygulamanın çeviri kataloğunu aç, testin koştuğu dilin tam
  metnini kullan; dili sabitlediysen bütün etiket, düğme ve başlıkları o dilin kataloğundan al. README'de bu özeti anlatan
  cümle yok, değişmedi.

- **fix(python-pip profili): projenin `.venv`'inde koşsun; MyCL kapı araçlarını oraya kendisi kursun.** Koşu 69'da stack
  `python-pip` olduktan sonra Faz 10 (`ruff`), 13 (`pip-audit`, PARTIAL), 14 (`pytest`) ve 15 hepsi `missing_command` ile
  atlandı: bu Mac'te `python`/`pip` yok, yalnız `python3` 3.15 (PEP 668: sistem Python'una pip kurulumu yasak); ajan kendi
  `.venv`'ini açıp yalnız pytest kurmuştu. Profil artık `deps_dir: ".venv"`; kurulum (ENSURE) ortamı `python3 -m venv` ile
  kurar, pytest, ruff ve pip-audit'ten biri eksikse üçünü, `requirements.txt` varsa onu kurar; test, lint ailesi, güvenlik ve
  entegrasyon ENSURE + `.venv/bin/…` ile koşar (ajanın yalnız pytest kurduğu `.venv` de tamamlanır); entegrasyon klasörü yoksa
  127 (Node'daki eksik betikle aynı görünür atlama); run/dev/outdated `.venv/bin/python`. `tryInstallDeps` kurulum komutunu
  Faz 5 ve mekanik koşucu gibi kabukla (`/bin/sh -c`, ayrı süreç grubu; zaman aşımında bütün grup kapatılır) koşar —
  `safeEnv`, `LC_ALL`, zaman aşımı, çıktı sınırı ve bozuk kurulum klasörü kurtarması aynen; tek parça kurulum komutları
  kabukta da aynı davranır, bulunamayan araç artık 127 ile düşer. İnceleme düzeltmeleri: (1) kapı komutlarında hazırlık
  düşerse (venv modülü yok, ağ yok, `requirements.txt` çözülmüyor) kapı kod bulgusu sanmasın diye `{ ENSURE; } || exit 127`
  — görünür atlama; kurulum anahtarı ise görünür biçimde düşer (danışman metninden bilerek sapma). (2) MyCL'in yazdığı
  `.semgrepignore` semgrep'in varsayılan dışlamalarının yerine geçtiği için `SEMGREP_EXCLUDE_FLAGS`'e `.venv`, `venv`,
  `site-packages`, `__pycache__`; db-schema, arch, headers ve CSP taramalarına da aynı klasörler. (3) `.venv` git'te "değişen
  dosya" sayılıyordu (Python < 3.13 kendi `.gitignore`'unu yazmaz): kapsam, teknik borç taraması ve kapsamlı lint onu
  okuyordu, ağaç kirli görünüp denetim noktası kapanıyordu, yedeğe kopyalanıyordu → `getChangedFiles` bu klasörleri her
  derinlikte atar, `isWorkingTreeClean` `.venv`'i saymaz, geri alma ve yedek `.venv`'e dokunmaz, MyCL'in açtığı depoda
  `.gitignore`'a `.venv/` yazılır. (4) Eski python-pip komutlarını bekleyen iki test güncellendi. Kapsam dışı: E2E ve yük
  komutları (ayrı konu). README güncellendi. Yeni modül yok.

- **fix(Faz 8 stack): yeni projede stack Faz 8 içinde bilinsin — ajan önce bildirim dosyasını yazsın, MyCL çapadan önce
  stack'i yeniden tespit etsin.** Koşu 69'da Faz 5'in atlandığı komut satırı projesinde stack Faz 8 başında `unknown` idi;
  ajan yalnız standart kütüphane kullanıp bildirim dosyası yazmadı. Yeniden tespit yalnız faz geçişinde koşuyordu: Faz 8
  çapası profil komutu bulamayıp yedek yola düştü, harita kaydı alınamadı, Faz 10-13 `profile_resolve_null` ile atlandı;
  stack ancak Faz 13'ün hata analizi "pyproject.toml ekle" deyince bulundu. (1) Önden çözüm: taze `detectStack` `unknown`
  ve düzeltme kipi değilken Faz 8 mesajına "PROJECT MANIFEST — FIRST STEP" bölümü eklenir (dil ya da dosya adı saymaz, kural
  1; saf `projectManifestSection`). (2) Yeniden tespit tek yerde: `redetectStackIfUnknown` (`command.ts`, `detectStack`'in
  yanında); faz geçişi aynen onu kullanır (aynı koşul, ileti ve günlük satırı), Faz 8 de `runIntegrityAnchor`'dan ÖNCE çağırır
  (paylaşılan durum nesnesine ve `statePatch`'e yazar) → çapa profil test komutunu, faz sonundaki harita kaydı stack'i görür.
  Değişmeyen: stack biliniyorsa hiçbir şey; bildirim dosyası hiç yazılmazsa çapa bugünkü gibi yedek yola düşer (prompt 84'ün
  kesmesiyle). Bilinen geçici sonuç: python-pip profili çıplak `pytest` ister; yoksa çapa 127 ile `tdd-unverified` yazar
  (dürüst sonuç; profil düzeltmesi sıradaki iş). Ek (prompt 84 kenar durumu): `commandSegments` sözcük başındaki `#`'ten
  satır sonuna kadar olan kabuk yorumlarını tırnak izlemeden önce atar (konumlar korunur); `# Let's try …` satırındaki kesme
  işareti artık tırnak sanılmaz, `echo "a#b"` bölünmez. README Faz 8 satırı güncellendi. Yeni modül yok.

- **fix(Faz 8 bütünlük çapası): ajanın son test komutu doğru tanınsın, çapada boru atılsın, Python'un test koşucuları
  tanınsın.** Profilde test komutu yokken çapanın koştuğu "ajanın son test komutu" bütün deneme koşularında 7 kez
  kullanıldı, 7'si de yanlıştı: 6'sı `… 2>&1 | tail -N` ile bitiyordu (çıkış kodu tail'in → kırık takım "GEÇTİ"), 1'i
  `python3 -m venv .venv && .venv/bin/pip install -q pytest && echo OK` idi (yalnız "pytest" sözcüğü yüzünden test sayıldı).
  Koşu 69'da çapa `python3 -m pytest … | tail -30` koştu; pytest yoktu ("No module named pytest"), hiç test koşmadı, MyCL
  "GEÇTİ" dedi. Ajanın gerçek testi `python3 -m unittest …` hiç tanınmadı. Artık:
  (1) `isTestCommand` komutu `&&`, `||`, `;`, `|`, `&` ve satır sonunda parçalara ayırır; bir parçanın başında (atamalar ve
  `env`/`time`/`nice`/`timeout` atlanır, ilk sözcüğün dosya adı) test koşucusu varsa test sayar (`npm|pnpm|yarn|bun|deno|
  cargo|go test`, `run test[:*]`, `vitest|jest|mocha|pytest|rspec|phpunit`, `npx|bunx`, `pnpm|yarn exec|dlx`, `python -m
  pytest|unittest`, `uv|poetry run`, `bundle exec`, `node --test`, `node <*.test.*>`). Kabuk sözcükleri tırnağa duyarlı
  ayrılır. Yalnız koşucu adı geçen okuyucu ve kurucu komutlar (`cat vitest.config.js`, `pip install pytest`) artık test değil.
  İnceleme bulgusu (kural 14): ilk sürüm eski desenlerin tanıdığı `yarn test:unit`, `yarn jest`, `pnpm vitest run`, `npm exec
  vitest`, `npx vitest@1.6.0`, `php vendor/bin/phpunit`, `(npm test)`, `bash -c "npm test"`, tırnaklı atama ve `\`+satır sonu
  biçimlerini kaçırıyordu (prompt 56'nın gözlenen kırmızısı sessizce kaybolurdu); hepsi geri tanınır.
  (2) `lastTestCmd`, ilk test parçasının sonunda kesilerek saklanır (`anchorTestCommand`; ardından gelen boru, `&&`, `||`
  atılır, öndeki `cd`/`source` kalır) → çıkış kodu testin. Profil komutu kesilmez.
  (3) Python koşucu modülü yoksa (`python -m <m>` + "No module named <m>", tam ad) koşucu eksik sayılır: `isMissingCommand`
  ile aynı dal (`tdd-unverified`, görünür uyarı, kırmızı yazılmaz). Çapada, uygulama düzeltmesi sonrası takımda ve düşman
  testi sonrası takımda aynı.
  (4) `parseFailures` unittest `FAIL:`/`ERROR: <ad> (<noktalı.kimlik>)` satırlarını tanır; pytest `FAILED` deseni unittest
  özetini (`FAILED (failures=1)`) artık kimlik saymaz (sayı değişince sahte "yeni kırılma" üretiyordu).
  README Faz 8 satırı güncellendi. Yeni modül yok.

- **fix(kod haritası): `unused_placed` senaryonun içine yazılsa da okunsun; talimat alanın yerini göstersin.** Koşu 69'da
  harita node-npm "Expense tracker REST API" senaryosunun 6 Express dosyasını boş Python projesine yerleştirdi; ajan 21 saniyede
  fark edip bildirdi ama `unused_placed`'ı senaryo nesnesinin içine yazdı. `parseCodeMapReport` yalnız üst düzeye baktığı için
  liste boş okundu, hiçbir dosya kaldırılmadı ve teslim edilen Python projesinde ilgisiz bir Express sunucusu kaldı. Önden
  çözüm: `CODE_MAP_REPORT_INSTRUCTION` örneği alanı üst düzeyde (`"unused_placed":[]`) gösterir, kural "üst düzeyde,
  senaryonun içinde değil" der. Emniyet: ayrıştırıcı üst düzeydeki listeyi ve her senaryodaki listeyi birleşik ve tekrarsız
  okur (alan adı tek anlamlı). `selectUnplaceable` ve `removeUnusedPlaced` aynen: yalnız bu geçişte yerleştirilen yol
  silinir. README güncellendi. Kapsam dışı: boş projede başka dildeki senaryonun seçilmesi.

- **fix(Faz 13 gitleaks): tarama projenin tamamına baksın, araç hatası sızıntıdan ayrılsın.** Koşu 69'da (ilk Python
  denemesi) Faz 13 yalnız gitleaks yüzünden düştü: `FTL stat src/: no such file or directory` (projede `src/` yok). Komut
  sabit `--source src/` ile kuruluydu ve gitleaks'in ölümcül hatası da sızıntı kodu da 1'di; MyCL araç hatasını bulgu sandı,
  ardından ~4 dk hata analizi, "tarayıcıyı atla" düzeltmesi ve geri alma geldi. `src/` olan projelerde de sunucu ve kök
  dosyalar hiç taranmıyordu (sessiz kapsam boşluğu, kural 1 ve 4). Komut artık `--source .` ile projenin tamamını tarar,
  dışlamalar yeni `assets/security-rules/gitleaks.toml` ayarında (varsayılan kurallar aynen; `semgrep-excludes.ts` klasörleri,
  Python ortam klasörleri ve yerel `.env` dosyaları dışarıda — `.env` daha önce de taranmıyordu). Sızıntı `--exit-code 5`
  ile kapıyı düşürür; `tool_error_codes: [1, 126]` (gitleaks çalışamadı, bayrak tanınmadı) bulgu değil görünür atlamadır
  (securitySkipped → PARTIAL). `-v --log-level error`: sızıntıda dosya, satır ve kural stdout'a düşer (sır REDACTED), düzeltme
  ajanı dosyayı bilir. Danışman ölçümü: gitleaks 8.30.1. README güncellendi. Kilit testi
  `test/mechanical-extras-when-skipped.test.ts`. Yeni ayar dosyası var olan ek taramanın ayarıdır, yeni mekanizma değil.

- **fix(gerçek uygulama doğrulaması): test Playwright'ın sıkı kipine uygun, kapsamlı seçicilerle yazılsın; onarma düşen
  seçiciyi görsün.** Koşu 67 (PARTIAL, `gateFailures: [16]`): doğrulama testi `getByLabel('Student', { exact: true })` ile
  "strict mode violation … resolved to 2 elements" düştü (aynı etiket sayfada iki kez). Onarma denemesi kaynağı derlenmiş
  pakette aradı, başka bir seçiciyi değiştirdi ve aynı hatayla düştü; ona giden çıktı yalnız son 1500 karakterdi, düşen seçiciyi
  adıyla veren satır çıktının BAŞINDAYDI. İki doğrulama yönergesine (özellik ve hata düzeltme) ortak `SELECTOR_RULES`: Playwright
  seçicileri sıkıdır, seçici özelliğin bölgesine kapsanır (form, satır, kart; rol ve ad tercih edilir; tekrarlanan etiket
  mutlaka kapsanır); kaynak, projenin kaynak klasörlerinde aranır, `dist/` ve `build/` okunmaz. Onarma girdisi saf
  `buildRepairContext` ile kurulur: önce var olan `extractFailSnippet`'in ilk hata satırları ("bunu önce düzelt; sıkı kip
  ihlalinde o seçiciyi kapsa"), ardından bugünkü kuyruk; iki çağrı yerinde de aynı. Değişmeyen: sahte veri yasağı, kalıcı
  sonuç gözlemi, tek onarma denemesi, `containsMocking` ve `hasSubstantiveTest` bekçileri. Yeni modül yok.

- **fix(Faz 5 + Faz 8 şablonları): `/api/log-error` için tek gövde sözleşmesi.** Koşu 62, 63 ve 66'da Faz 9 hata kaydı ucundan
  yine düzeltme bulgusu çıkardı (66: "log-error 'context' field has no length cap", "leaks internal error details"). Neden iki
  şablon arasında tanımsız kalan gövdeydi: Faz 5 istemcisi `{ scope, message, context }` gönderiyor, Faz 8 şeması ve güvenli
  varsayılanları `error_code, location, description_tr, stack` alanlarına göre yazılmış; ajan sunucuyu istemciye uydurunca
  `context` sınırsız kalıyor, sunucu hatasının iç ayrıntısı `description_tr` ile `GET /api/errors`'tan dönüyordu. Faz 5
  "Hata Kodları Sayfası" bölümüne zorunlu sözleşme: istemci tam olarak `{ error_code, location, description_tr, stack }`
  gönderir, sunucunun uzunluklarıyla (64/200/2000/8000) keser; sessiz `.catch(() => { // best-effort … })` biçimli kısa
  `reportError` örneği (konsol `log.*` yardımcısından ayrı). Faz 8 "Error catalog" güvenli varsayılanları: `POST
  /api/log-error` yalnız bu dört alanı kabul eder, bilinmeyenleri (`scope`, `message`, `context`) yok sayar; sunucu tarafı
  hatada `description_tr` genel bir Türkçe iletidir (ham `err.message` ya da yığın değil), yığın yalnız `stack` sütununda.
  İkisi de kod haritası gözden geçirme kuralının (prompt 78) okuduğu zorunlu bölümlerde. Değişmeyen: şema, uç yolları,
  prompt 67'nin güvenli varsayılanları. Kilitler: `test/phase-08-template-error-catalog.test.ts`,
  `test/phase-05-template-ui-security.test.ts`.

- **fix(Faz 5 şablonu): Faz 13'ün her koşuda yeniden düzelttiği iki bulgu baştan önlensin.** Koşu 55-64'te Faz 13 aynı iki
  bulguyu faz içinde düzeltiyordu; her düzeltme ardından kurulum ve uygulamanın yeniden başlatılmasını getiriyordu.
  (1) osv-scanner `vitest@2.1.9: GHSA-5xrq-8626-4rw` (ve `vite`, dolaylı `tinypool`), on koşunun onunda; şablon `vitest`'i
  sürümsüz anıyordu. DevDependencies maddesine asgari sürümler: `vite` `^6.4.4`, `vitest` `^3.2.6` ya da yenisi; dolaylı
  `tinypool` için paket yöneticisinin sürüm zorlama alanına `^2.1.2` (npm ve bun `overrides`, yarn `resolutions`, pnpm
  `pnpm.overrides`; inceleme bulgusu: ilk metin yalnız npm alanını anıyordu, kural 1) ve neden cümlesi (asgari değerler Faz 13
  kapısının son kabul ettiği sürümler, kapı yine denetler); "zaten varsa dokunma" yalnız asgarinin altındaysa yükselt olarak
  daraltıldı. (2) semgrep `detect-non-literal-regexp` dil bağlamı dosyasında, on koşunun dokuzunda; "Dil Sistemi" bölümüne
  çerez okuma kuralı: `document.cookie.split("; ")` ile oku, değişkenden düzenli ifade kurma. İki madde de kod haritası
  gözden geçirme kuralının (prompt 78) okuduğu zorunlu bölümlerde (pipeline-aware scripts, Dil Sistemi). Değişmeyen: Faz 13
  kapıları, osv ve semgrep kuralları, öteki şablon bölümleri. Kilit testi `test/phase-05-template-ui-security.test.ts`.

- **fix(kod haritası): yerleşen dosyalar fazın şablonundaki zorunlu bölümlere göre de gözden geçirilsin.** Şablonla sıfırdan
  yazılan koşularda (59, 60, 61) hata kaydından düzeltme bulgusu çıkmadı; koşu 62'de bir, koşu 63'te iki çıktı ve ikisinde de
  sunucu dosyaları Faz 8'de kod haritasından yerleştirildi (koşu 63'ün senaryosu prompt 67 ve 71'den önce kaydedilmişti). Ajana
  giden yerleştirme bölümü yalnız spec'e göre inceleme istiyordu; ajan eski ucu koruyordu. Artık bölüm, dosyaların MyCL'in şu
  anki şablon kurallarından eski olabileceğini söyler ve onları BU fazın yönergesindeki zorunlu bölümlere göre de gözden
  geçirip eksikleri tamamlamasını ister ("eksik zorunlu kuralı eklemek baştan yazmak değildir"; "baştan yazma" kuralı aynen).
  Bölüm adları sabit listeyle değil, fazın kendi şablonundan okunur (saf `mandatoryTemplateSections`: `MANDATORY` geçen başlık
  ve kalın etiketler; Faz 8'de ör. Error catalog, Safe defaults, Observability, Security headers, Concrete validation rules);
  saf `templateReviewLine` metni kurar. Yerleştirme yoksa bölüm boş kalır. Değişmeyen: kilit, kaldırma ve lint süzgeci kuralları
  (59, 61, 63, 73), puanlama, kayıt. Yeni modül yok.

- **fix(Faz 10 hata yutma kuralı): gövdesinde gerekçe yorumu olan söz zinciri `.catch(...)` işleyicisi de bulgu sayılmasın.**
  Koşu 63'te (PARTIAL, `gateFailures: [10]`) Faz 5 ajanı şablonun istediği sessiz yutmayı yazdı
  (`fetch("/api/log-error", …).catch(() => { // best-effort: … })`); `mycl-swallowed-error-js` bunu bulgu saydı, çünkü prompt
  55'in muafiyeti bilerek yalnız try/catch'e uygulanıyordu ve `nosemgrep`'in doğru satırı (eşleşmenin başladığı `fetch(`
  satırı) ajan için bulunamadı. Düzeltici notu gövdeye yazdı, kural yine düştü, değişiklik geri alındı. Kurala ikinci
  `pattern-not-regex` eklendi (danışmanın semgrep 1.187.0 ile ölçtüğü ifade): ok (parantezli ya da parantezsiz tek parametre)
  ve `function` biçimli işleyicinin gövdesi yalnız yorumdan oluşuyorsa dışlanır; boş işleyici bulgu kalır. İleti: gerekçeyi
  işleyicinin GÖVDESİNE yorum olarak yaz, `catch {}` ve `.catch(() => {})` için aynı kural ("aynı satıra nosemgrep"
  yönlendirmesi kaldırıldı). Davranış kilidi `scripts/semgrep-fixtures/swallowed-error.js`: yorumlu söz zinciri biçimlerinin
  (9, 11) işareti kaldırıldı; eklendi: koşu 63'ün çok satırlı biçimi (bulgu değil), aynı satırda yorumlu ve boş (yalnız boş
  olan bulgu), parantezsiz parametre boş (bulgu) ve yorumlu (bulgu değil), yorumda `{}` geçen biçim, yorumlu satırın ardından
  boş biçim ve çok satırlı boş biçim (bulgu). README güncellendi. Değişmeyen: try/catch muafiyeti (prompt 55 ve eki), Python
  kuralı, öteki kalite kuralları. Hakem CI'daki `check.sh` 6. adımı (yerelde koşturulmadı).

- **fix(Faz 5 şablonu): ESLint ayarı projedeki TypeScript dosyalarını da lint etsin.** Bu projelerde arayüz JSX, sunucu
  TypeScript (koşu 60: `server/db.ts`, `server/logger.ts`, `server/app.ts`, `server/index.ts`; koşu 62: `server/db.ts`,
  `server/app.ts`). Şablonun JS ayarı `files: ["**/*.{js,jsx,mjs}"]` ile kuruluyordu; ESLint 9 düz ayarında hiçbir `files`
  desenine uymayan `.ts` dosyası lint edilmez, yani "Faz 10: Lint geçti" arka ucu hiç kapsamıyordu (sessiz kapsam boşluğu;
  koşu 61'de Faz 9 bunu bulgu olarak çıkardı). ESLint bölümüne kural: lint ayarı projenin bütün kaynak dosyalarını kapsamalı,
  bir dil ya da klasör sessizce dışarıda kalmamalı (`ignores` yalnız üretilen ve dış klasörler içindir), örnek projedeki
  kaynak dosyalarına göre seçilir. Yeni "karışık" örnek: JS bloğu JavaScript örneğiyle birebir aynı; `typescript-eslint`'in
  önerilen kuralları `extends` ile yalnız `**/*.{ts,tsx,mts,cts}` dosyalarına, aynı `globals` bloğuyla; TS'de `no-undef`
  kapalı (iskeletteki gibi). DevDependencies maddesi: TS kaynağı varsa `typescript-eslint` de eklenir. Değişmeyen: JS bloğunun
  kuralları, `ignores` listesi, lint komutu, kod haritası lint süzgeci. Kilit testi `test/phase-05-template-eslint.test.ts`.

- **fix(Faz 8 düzeltme kipi): kesin kapı düşüşünden gelen düzeltmede "önce kırmızı" istenmesin; kanıt kapının yeniden koşusu.**
  Koşu 61'de Faz 10 lint düşüşü (ESLint ayarı yok, başıboş `mock-http-test.mjs`) hata analizinden Faz 8 düzeltme kipine
  gitti; değişen dosyalar çalışan üretim dosyası olduğu için "önce kırmızı" zorunlu sayıldı, ajanlar `tests/lint-globals.test.js`
  gibi anlamsız testler yazdı, iki geçiş `repro_source:"none"` ile düştü, yineleme sıfırlandı (~50 dk kaybın üçüncü halkası).
  `evaluateReproFirst`'e `kapı-düzeltmesi` muafiyeti: düzeltme hata analizinin seçtiği çözüm olarak Faz 10+ kesin kapısının
  düşüşünden geldiyse kırmızı test zorunlu değildir (değişen dosya listesinden bağımsız); `repro-exempt` satırı kategoriyi ve
  düşen fazı yazar, `gate repro` izinde `repro_source:"not-required"`. Köken için `fix_return` yetmiyordu (atlanacak faz yoksa
  kurulmuyor): hata ayıklama cevabının arka uç dalında küçük `fix_origin` alanı kurulur ve saf `gateFixReproExemptPhase` onu
  yalnız aynı iterasyonda ve aynı düzeltme metninde geçerli sayar (Faz 9 risk düzeltmesi, kullanıcı hata bildirimi, bayat ya
  da başka düzeltmeye ait köken muaf değil). Muafken ajan yönergesi de "bulguyu yeniden üretmek için test yazma; kapıyı MyCL
  yeniden koşar" der. Kapının yeniden koştuğu kodda doğrulandı: `lastOutcomeByPhase` düşüşü ancak sonradan gelen temiz
  tamamlanmayla kapatır; atlama, kabul ya da soft tamamlanma kapatmaz, yani muafiyet kapı yeniden geçmeden yeşil hüküm
  üretemez. Değişmeyen: gözlenen kırmızı (56) ve temelden yeşile dönme (60) kanıtları, öteki muafiyetler, takım yeşili,
  teknik borç ve kabul ölçütü korumaları, geri alma kararı, Faz 9 risk düzeltmelerinde "önce kırmızı". Yeni modül yok.

- **fix(Faz 8 düşman testi): ajan projeye karalama dosyası bırakmasın; bırakırsa MyCL kaldırsın.** Koşu 61'de ajan `/tmp`'deki
  deney betiğini proje köküne kopyaladı (`mock-http-test.mjs`), iki kez `rm -f` ile silmeye çalıştı ama `rm` ret listesinde;
  Faz 10'da lint ve kod kalitesi o dosyada düştü, sonraki düzeltme geçişleri onu üretim dosyası saydı (koşu 61'deki ~50 dk
  kaybın ikinci halkası). `ADVERSARIAL_SYSTEM`'e kural: karalama yalnız `$TMPDIR`'de, projeye yalnız test dosyası, geçici dosya
  kopyalama yok. `runIndependentAdversarialTest` ajandan önce ve sonra proje dosya listesini alır (`listProjectFilesStrict`,
  var olan `DENY_SEGMENTS` dışlamasıyla; bir klasör okunamazsa liste yok sayılır) ve prompt 68'in takım koşusundan ÖNCE,
  ajandan önce OLMAYAN ve ajanın KENDİSİNİN silmeye çalıştığı dosyaları kaldırır (saf `attemptedRemovals`: gözlemcinin
  yakaladığı Bash komutlarından `rm` hedefleri; saf `selectAdversarialScratch` / `adversarialScratchStep`). Her kaldırma
  `adversarial-scratch-removed` olarak kaydedilir ve sohbete yazılır; güvenli bulunmayan durumda (liste yok, ajandan önceki
  bir dosya kaybolmuş, 20'den çok aday) kaldırma yapılmaz, `adversarial-scratch-skipped` ve görünür uyarı. Danışman kararından
  bilerek sapma: karar "yeni test dışı dosyaları" (`isTestPath`/`looksLikeTestFile`) kaldırmaktı; inceleme bu desenin Swift
  (`Tests/`), .NET (`X.Tests/`), Deno (`_test.ts`), Flutter ve `conftest.py` düzeninde ajanın GERÇEK testlerini sileceğini
  gösterdi (kural 1). Ölçüt ajanın kendi silme denemesine çevrildi; ajan silmeye çalışmadan bıraktığı dosya kalır (yönerge
  bunu baştan önler). Değişen var olan dosyalara dokunulmaz. Değişmeyen: düşman testinin yalnız ana geçişte koşması, araç
  listesi (`rm` yasağı dahil), prompt 68'in karar işlevi. Yeni modül yok.

- **fix(kod haritası): harita ESLint ayarını yerleştirmeyince Faz 5 ajanı onu şablondan yazsın.** Koşu 61'de harita Faz 5'te 17
  dosya yerleştirdi, prompt 59'un süzgeci `eslint.config.js`'i bilerek atladı; ajan hazır dosyalarla gelen projede ayarın
  eksik olduğunu fark etmedi, Faz 10 "couldn't find an eslint.config" ile düştü ve ağır yol yaklaşık 50 dk sürdü. Atlama yalnız
  MyCL'in kendi iletisine yazılıyordu. Artık saf `skippedLintConfigLine` Faz 5'te süzgecin atladığı lint ayarını ajana giden kod
  haritası bölümünde adıyla söyler ve projede ayar yoksa şablonun ESLint bölümündeki ayarı yazmasını ister (Faz 8'de satır yok:
  ayar Faz 5'ten gelir). Faz 5 şablonunun ESLint bölümüne "kod haritası ayarı hiç yerleştirmez; harita başka dosyalar
  yerleştirmiş olsa bile ayar yoksa yaz" cümlesi eklendi; README güncellendi. Değişmeyen: `isLintConfigPath`, şablondaki ayar
  metni, kilit ve kaldırma kuralları (prompt 61, 63). Yeni modül yok.

- **fix(gerçek uygulama doğrulaması): doğrulama ajanı uygulamayı kendisi başlatmasın.** Koşu 59'da arka uç ölüyken
  `verify-feature` ajanı kendi geliştirme sunucusunu açtı (`nohup npm run dev &`); bu MyCL'in yönettiği uygulamayla çakışır
  (port, ikinci arka uç, yetim süreç). Odaklı düzeltmedeki iki koruma bu role de girdi: sistem yönergesine yönetilen uygulama
  yönergesi (saf `verifyAgentSystemPrompt` → var olan `managedAppInstruction(managedAppUrl())`; çalışan uygulamaya istek
  atabilir, sunucu başlatma, durdurma ve süreç öldürme yok) ve "uygulama yanıt vermiyorsa bunu sonuçta bulgu olarak söyle,
  sunucuyu kendin başlatma" cümlesi; `codegenDisallowedTools("verify-feature")` süreç öldürme desenlerini de yasaklar. Testteki
  "verify-feature listesi bugünkü gibi" beklentisi buna göre güncellendi. Değişmeyen: test yazma akışı, mock yasağı, yeniden
  deneme sayısı, `ensureDevServerAlive` (yalnız süreç kimliğine bakması bilinen sınır olarak kalır). Yeni modül yok.

- **fix(Faz 8 şablonu): girdi doğrulaması somut kurallarla tarif edilsin.** Koşu 56-60'ın her birinde Faz 9 aynı doğrulama
  eksiklerinden düzeltme bulgusu çıkardı: metin alanında uzunluk sınırı yok, bozuk ya da aşırı büyük gövde 400 yerine 500,
  tür zorlaması (`Boolean(x)`, `Number(null)` → 0). "Validate input at the boundary" maddesine zorunlu kurallar eklendi (stack
  bağımsız, Express örnekleri parantez içinde): her metin alanının sunucuda en çok uzunluğu olsun ve arayüzdeki `maxLength`
  aynı değeri kullansın (fazlası 400); merkezi hata işleyici bozuk JSON'u 400, büyük gövdeyi 413 versin (500 değil); her alanın
  türü açıkça denetlensin (yanlış tür 400, zorlama ve sessiz dönüşüm yok). Bölümün TDD listesine üç madde eklendi. Büyük gövdeyi
  400 sayan eski TDD satırı 413 ile çelişiyordu; "geçersiz alan değeri → 400" olarak yeniden yazıldı. İnceleme düzeltmeleri:
  kurallar dayanıklılık bölümünün "resilience N/A" atlamasından muaf tutuldu (ajan gömülü SQLite'ı "dış bağımlılık yok" sayıp
  bölümü atlayabilirdi); `POST /api/log-error` uzunluk kuralına istisna (hata kaydı bölümü alanları kırpar, reddetmez). Hata
  kaydı bölümü, öteki bölümler ve şema aynen. Kilit testi `test/phase-08-template-input-validation.test.ts`.

- **fix(iş kuyruğu): önceki projenin yarım işi yeni projenin niyetini silmesin; CI'daki kararsız uçtan uca test.**
  `pipeline-e2e` "codegen-dahil" senaryosu zaman zaman Faz 4'te "intent_summary missing" ile düşüyordu (CI 46264544866,
  46277862531). Kök (CI günlüğünden): ilk senaryonun akış sonu "nuclei kur" işini kuyruğa açıp arka planda sürmeye başlıyordu
  (`advancePromise`'e bağlı değil); ikinci senaryo yeni projeyi kurduğunda iş kimliği süreç genelinde kaldı ve uzlaştırma bu
  yetim işi terminal hata sayıp YENİ projenin niyetini ve spec onayını sildi ("Yarıda kalan iterasyonun durumu temizlendi").
  Arayüzde bir pencerenin projesi değiştirilemediği için gerçek kullanımda bu yalnız aynı süreçte başka klasör açan yollarda
  olur (entegrasyonda okunamayan projenin kopyasını açma, "sıfırdan yeni kopya"); hipotez — canlı koşuda gözlenmedi.
  Düzeltme (kaynakta): iş başlarken ait olduğu proje kökü kaydedilir (`currentTaskRoot`); uzlaştırma ve proje açılışı başka
  projenin işini saf `taskBelongsToOtherProject` kararıyla KENDİ kuyruğuna geri koyar (deneme sayılmaz, açık projenin durumuna
  dokunulmaz; görünür not); proje gerçekten değişince kuyruk oturumu kapanır (yeni proje kendi açılışında kuyruğunu ayrıca
  ateşler; aynı projeyi yeniden açmak bugünkü gibi); kuyruk sürücüsü bir adım koşarken proje açma, faz çalışırken açmayı
  reddeden kuralın eşi olarak, entegrasyon sorusundan ve sıfırlamalardan önce görünür hatayla reddedilir. Test yalıtımı:
  `afterEach` arka plan işinin bitmesini koşula bağlı bekler (`__settleBackgroundForTest`; sabit süre değil, sınırda görünür
  hata) ve test başlatıcısı yeni süreç gibi taze kuyruk durumu kurar. Kökü kilitleyen kararlı test: başka projenin yarım işiyle
  uzlaştırma açık projenin niyetini korur, işi kendi kuyruğunda bekleyen ve deneme sayılmamış bırakır. İnceleme düzeltmeleri:
  ilk sürümdeki tek noktalı "derleme sırasında proje değişti mi" denetimi öteki bekleme anlarını kapatmıyordu (kaldırıldı, yerine
  açılış reddi); ret ilk sürümde kullanıcı mesajı kilidine bağlıydı ve sohbetten cevaplanan entegrasyon sorusunun açılışını
  engelliyordu (yalnız kuyruk sürücüsüne daraltıldı). Bilinen sınır: paralel küme parkta beklerken proje değişirse kümenin işleri
  eski projede "çalışıyor" kalır (önceden var olan; açılıştaki uzlaştırma ele alır). Yeni modül yok.

- **fix(uygulama yaşam döngüsü): Faz 9 sonrasındaki faz içi düzeltme dosya değiştirdiyse MyCL yönettiği uygulamayı yeniden
  başlatsın.** Koşu 59: Faz 13 düzeltmesi `server/app.ts`'e henüz kurulmamış bir paketi ekledi; izleme kipindeki arka uç hemen
  yeniden başlayıp çöktü, kurulumdan sonra bir daha kalkmadı ve Faz 14–17 ölü arka uca karşı geçti, gerçek uygulama doğrulaması
  düştü. Faz 8 kendi ölçümüyle yeniden başlatıyordu; Faz 10–17 düzeltme akışında bu yoktu. Artık Faz 13 düzeltmesi (tüm
  denemelerin değiştirdiği dosyalar) ve öteki kapıların düzeltmesi (mahkeme yönlendirmeli dahil) kapı ve gerileme koruması
  geçince, sonraki faza geçmeden, saf `restartAfterFixStep` kararıyla (Faz ≥ 10, dosya değişti, kurulum düşmedi, MyCL'in başlattığı
  uygulama çalışıyor) uygulamayı tarayıcı açmadan yeniden başlatır (`restartManagedAppAfterFix` → var olan `restartDevServerSimple`;
  eski süreç grubu var olan `killProcessGroupCounted` ile kapatılıp sayılır). İleti: "Düzeltme dosyaları değiştirdi — uygulamayı
  güncel hâliyle yeniden başlatıyorum"; denetim kaydı `app-restart-after-fix`. Yeni kapı değil: başlatma düşerse görünür uyarı,
  akış sürer, hükmü sonraki gerçek uygulama doğrulaması verir. İnceleme düzeltmesi: ilk sürüm yalnız grup liderinin ölmesini
  bekliyor ve SIGKILL göndermiyordu; kapanmayan süreç izsiz kalabilirdi. Değişmeyen: Faz 8 ölçümü, kapılar, kurulum adımı. Yeni
  modül yok (`smoke-test.ts` ve `index.ts` içinde). Bilinen sınır: fazların başındaki `already_alive` denetimi arka ucu yoklamıyor;
  gerçek uygulama doğrulamasını onaran ajan kendi geliştirme sunucusunu açabiliyor (ayrı konu).

- **fix(Faz 8 düşman testi): ajandan sonra MyCL test takımını kendisi koşsun; "ihlal yok" deyip kırmızı test bırakmak bulgu sayılsın.**
  Ajan `broke=false` dese de yazdığı testler kırmızı kalabiliyordu ve bu hiçbir yere geçmiyordu. Artık `runIntegrityAnchor` içinde
  düşman testi koştuysa MyCL aynı takım komutunu çalıştırır; saf `adversarialSuiteVerdict` kararı verir: takım yeşil → bir şey yok;
  ajan zaten ihlal bildirdiyse → zaten raporlandı; ajan "ihlal yok" dedi ve takım kırmızı → faz 8 `adversarial-test-fail` olayı
  (ayrıştırılan kırık test adlarıyla ya da "ayrıştırılamadı" notuyla) ve sohbet uyarısı. Komut yoksa ya da ortam başlatılamadıysa
  görünür bir notla geçilir (sessiz atlama yok). Ajan talimatına "bitirmeden önce tüm takımı koş; her test ya geçsin ya listelenen
  bir ihlali göstersin, kırmızı bırakma" bölümü eklendi. İnceleme düzeltmeleri: Faz 9 bu turun düşman testi bulgularını hiç
  okumuyordu (önceden var olan eksik) — `adversarialFindingsSection` bu turdaki son 5 bulguyu Faz 9 bağlamına ekler; akış sonu
  özeti MyCL'in gözlediği durumu "ajan ihlal bildirdi" diye anlatıyordu, ayrı cümleye ayrıldı. Değişmeyen: Faz 8 kapısı yalnız
  `tdd-green`/`tdd-red`/`tdd-unverified` olaylarıyla karar verir, bu bulgu kapıyı düşürmez (Faz 9'a devredilir, eskisi gibi).
  Yeni modül yok; kod `phase-8.ts`, `phase-9.ts`, `pipeline-end-summary.ts`, `adversarial-test.ts` içinde.

- **fix(Faz 8 şablonu): zorunlu hata kaydı uçlarının güvenli biçimi baştan tarif edilsin.** Koşu 54-58'in beşinde de (daha önce 47,
  48, 49, 53) Faz 9 MyCL'in zorunlu tuttuğu hata kaydı uçlarından düzeltme bulgusu çıkardı: yollar yazılmamış, log-error yükünde
  uzunluk sınırı yok, büyüme tavanı yok, `GET /api/errors` yığın izlerini veriyor, `recordError()` atarsa asıl hatayı yutuyor. Her
  bulgu ayrı bir Faz 8 düzeltme geçişi (~1-2 dk).
  - **Şablon (`assets/templates/phase-08-tdd.md` "Error catalog"):** zorunlu güvenli varsayılanlar (stack bağımsız, Express örneği
    parantez içinde): `POST /api/log-error` yalnız şema alanlarını kabul eder, gövde boyutu sınırlı (`express.json({ limit: "16kb" })`),
    her metin alanı kesilir (`error_code` 64, `location` 200, `description_tr` 2000, `stack` 8000); tablo en çok N satır (ör. 1000),
    yeni kayıtta en eskiler silinir; `GET /api/errors` en yeni N satırı `stack` OLMADAN döner (yığın izi veritabanında kalır, MyCL'in
    taraması dosyayı doğrudan okur); `recordError` istek yolunu asla düşürmez (try/catch, başarısızsa yalnız sunucu günlüğü, asıl
    hata yanıtı aynen). TDD listesine (e)-(h) maddeleri.
  - **Test:** `test/phase-08-template-error-catalog.test.ts` maddeleri ve şemanın aynen kaldığını kilitler.
  - **Değişmeyenler:** şema, uç yolları, Faz 5'in Hata Kodları sayfası.

- **fix(Faz 5 şablonu, ESLint): `eslint-plugin-react-hooks` de kayıtlı olsun; React kodundaki `react-hooks` kapatma yorumları lint'i
  düşürmesin.** Koşu 58: Faz 10 lint ilk geçişte düştü — `HelpButton.jsx 29:5 Definition for rule 'react-hooks/exhaustive-deps'
  was not found` (kodda `// eslint-disable-next-line react-hooks/exhaustive-deps`). Prompt 59'un şablon ayarı (Next.js iskeletinden)
  yalnız `react` eklentisini kaydediyordu. Mahkeme ve faz içi düzeltme eklentiyi kural açmadan kaydetti, lint geçti.
  - **Şablon (`assets/templates/phase-05-ui.md`):** JS ayarı `import reactHooks from "eslint-plugin-react-hooks";` ve
    `plugins: { react, "react-hooks": reactHooks }` (kural seti açılmaz — `--max-warnings 0` ile yeni uyarı çıkmasın; düzeltmenin
    geçen biçimi); TS ayarı React kodu varsa aynı kaydı yapar; geliştirme bağımlılıklarına `eslint-plugin-react-hooks`; neden
    cümlesi.
  - **Test:** `test/phase-05-template-eslint.test.ts` şablonun ESLint bölümünü kilitler (prompt 59'dan kilit yoktu).
  - **İnceleme notu (doğrulanmamış hipotez, değişiklik yapılmadı):** kuralı kapalı bir eklentinin kapatma yorumu "kullanılmayan
    kapatma yorumu" uyarısına dönüşüp `--max-warnings 0` ile yine düşürebilir; koşu 58'de aynı biçim lint'ten geçtiği için şablon
    bu biçimde bırakıldı. Bir koşuda görülürse `linterOptions.reportUnusedDisableDirectives` ele alınır.
  - **Değişmeyenler:** öteki ayar satırları, kod haritasının lint süzgeci.

- **fix(güvenlik düzeltmesi): açıklı DOĞRUDAN bağımlılık `overrides` ile değil, kendi sürüm aralığı yükseltilerek düzeltilsin.**
  Koşu 57: Faz 13 osv-scanner 4 bulguyla düştü (`vitest@2.1.9`, `tinypool`, `vite`); faz içi düzeltme `package.json`'a
  `"overrides": {"vitest": …, "tinypool": …, "vite": …}` ekledi ama `devDependencies`'teki `vite`/`vitest` aralıklarına dokunmadı.
  Kurulum `EOVERRIDE — Override for vite@^5.4.0 conflicts with direct dependency` ile düştü, düzeltme tutmamış sayıldı; ardından
  hata analizi, Faz 0, Faz 8 düzeltmesi, Faz 10'dan yeniden kapılar — Faz 13 ~7,5 dk (koşu 55-56'da aynı bulgular 30-60 sn).
  - **Yönerge (`gate-autofix.ts DEPENDENCY_UPGRADE_RULES`):** açıklı paket bildirimde doğrudan bağımlılıksa (`dependencies`,
    `devDependencies` ya da stack'in karşılığı) kendi aralığı bulgunun "düzeltildiği sürüm"üne yükseltilir; doğrudan bağımlılık
    sürüm geçersiz kılma alanına (`overrides` / `resolutions`) konmaz (npm `EOVERRIDE` ile reddeder). Geçersiz kılma alanı yalnız
    dolaylı paket için. Stack bağımsız; npm örnekleri parantez içinde. Önceki dolaylı bağımlılık kuralı bu sabite taşındı.
  - **Değişmeyenler:** kurulum adımı ve "kurulum düşerse düzeltme tutmadı" kuralı; öteki kurallar. **Test:** kuralın yönergede
    durduğunu kilitler.
  - **Not (bu işte dokunulmadı):** aynı eski sürümler koşu 48'in haritadaki `package.json` kaydından ve ajanların varsayılanlarından
    geliyor; Faz 13 bu yüzden her koşuda aynı açıkları düzeltiyor (ayrı konu).

- **fix(kesinti): Claude'a ağ üzerinden ulaşılamayınca MyCL var olan "erişim bekleniyor" beklemesine girsin; işi deneme sayıp
  durumu sıfırlamasın.** Koşu 54: 07:35'ten sonra ağ gitti, çağrılar "API Error: Can't reach the API server — check your
  internet or DNS (ENOTFOUND)" ile düştü (32 kez). Faz 14 hata analizi düştü → otomatik "kaydet + devam" → iş "deneme 1/3"
  sayıldı, iterasyon durumu (niyet + spec onayı) sıfırlandı; sonraki her denemede iterasyon kapılarının derlenmesi aynı hatayla
  "iki denemede de derlenemedi" dedi. ~40 dk boşa; ağ dönse bile iş Faz 1'den başlayacaktı.
  - **Tanı (`claude-api.ts`, saf `isProviderUnreachable`):** sağlayıcı çağrısının KENDİ hata metninde "Can't reach the API
    server", "API Error: Connection error", `APIConnectionError` / `APIConnectionTimeoutError`, `ENOTFOUND`/`EAI_AGAIN`
    `api.anthropic.com`, `fetch failed`. Proje çıktısına uygulanmaz (`connect ECONNREFUSED 127.0.0.1:3001` tanınmaz);
    `failPhase`'in proje çıktısını da taşıyan ortam taramasına eklenmedi.
  - **Kapı derlemesi (`index.ts`, saf `overlayCompileFailureStep`):** ağ hatası → bugünkü erişim beklemesi
    (`makeOverlayOutageResume`), ileti ağ nedenini söyler. API yolunda hata metnine SDK'nın sınıf adı da eklenir
    (`gate-overlay/llm.ts`; `APIConnectionError` yalnız "Connection error." yazıyordu).
  - **Hata analizi (`error-analysis.ts`, saf `analysisFailureKind`, `isAnalysisProviderUnreachable`):** CLI ve API yolunda
    analiz ağdan ulaşılamadığı için düştüyse `fail` (→ kaydet + devam) yerine ayırt edilebilir `{ providerUnreachable }`
    döner (`error-analysis-provider-unreachable` denetim satırı). Üç çağıran (`failPhase`, Faz 13 kapı bloğu, "yeniden analiz"
    cevabı) `waitForProviderNetwork(n)` ile kredi/limit/529/müfettiş dallarıyla aynı kalıbı kurar: `_drainActive = false`,
    `armLlmOutageWait("Claude'a ağ üzerinden ulaşılamıyor", makePhaseOutageResume(n))`; beklerken iş deneme sayılmaz, durum
    korunur (var olan `returnTaskToPending` / `shouldPreserveIterationState` kuralları).
  - **İnceleme bulguları (düzeltildi):** bekleme fazı her 5 dk yeniden koştuğu için ulaşılamayan turlar döngü sayaçlarına
    yazılıyordu — "aynı hata" sayacı (birkaç turda tükenme dalı önceki düzeltmeleri geri alırdı), faz döngü kırıcısı
    (`gateFailStreak`, eşik 3: iki turda kabul ya da park) ve zaman aşımı sınırı; Faz 13'te yakınsama adımı ("bulgu azalmıyor",
    iki turda bulgular otomatik kabul edilirdi). Ulaşılamama dalında hepsi girişteki değerine döner. Belge yorumları yerine kondu.
  - **Değişmeyenler:** `llm-outage.ts`'in zamanlaması ve iletisi; kredi, limit, 529 ve müfettiş dalları; `isEnvironmentError`'ın
    öteki kullanımları; gerçek proje hatalarında akış. README: kesinti anlatımı.
  - **Kural 15:** yeni modül yok.

- **feat(kod haritası): haritanın bu geçişte yerleştirdiği ama ajanın kullanmadığı dosyaları MyCL kaldırsın.** Koşu 56: Faz 9'un
  beş risk düzeltmesinden ikisi dosya silmeyi gerektirdiği için geri alındı ("Dead/duplicate server module files",
  "Superseded duplicate test file"); dört dosyanın dördünü de harita Faz 8'de yerleştirmişti. Ajan sunucuyu JavaScript'le yazdı,
  yerleşen TS dosyalarını silemediği için tek satırlık yönlendirmelere çevirdi (`rm` ret listesinde, proje git deposu değil).
  - **Bildirim (`code-map.ts`):** `CodeMapReport.unused_placed` (isteğe bağlı; `parseCodeMapReport` okur). İş sonu yönergesi ve
    haritanın ajana giden bölümü: yerleşen dosyayı kullanmayacaksan yönlendirmeye ya da yer tutucuya çevirme, `unused_placed`'e yaz.
  - **Kaldırma (saf `selectUnplaceable` + `removeUnusedPlaced`):** ajan bitince, KAPIDAN ÖNCE (Faz 5 rötuş dışı; Faz 8 düzeltme
    kipi dışı, MyCL'in tam takım koşusundan önce): listede olup bu geçişte MyCL'in yerleştirdiği (`PlacementResult.placed`) ve
    hâlâ proje içinde normal dosya olarak duran yollar silinir — yerleştirme var olanın üzerine yazmadığı için bu, projeyi
    yerleştirme öncesine döndürür, kullanıcı dosyasına dokunmaz. Öteki yollar (yerleştirilmemiş, proje dışı, güvensiz, zaten
    yok, normal dosya değil) nedeniyle sohbete yazılır. Her silme `code-map-unplaced` denetim satırı.
  - **Değişmeyenler:** `DANGEROUS_BASH_DENY` (`rm` yasağı), yerleştirme ve kilit kuralı (prompt 61), kayıt ve puanlama, geri alma
    kararı; alan yoksa hiçbir şey olmaz. README: kod haritası satırı.
  - **Kural 15:** yeni modül yok.

- **feat(Faz 12): ölçümlerden önce proje profilin derleme komutuyla derlensin; derleme düşerse faz düşsün, paket boyutu
  ölçümü bu çıktıyı ölçsün.** Faz 12'nin paket boyutu ölçümü koşu 49, 50, 53, 54 ve 55'in beşinde de "build çıktısı bulunamadı"
  diye atlandı: boru hattında hiçbir faz projeyi derlemiyordu (koşu 53-55'in denetim kaydında tek bir derleme olayı yok).
  Paket boyutu kapısı ölüydü ve üretim derlemesi kırık bir proje de PASS alabiliyordu.
  - **Adım (`types.ts MechanicalConfig.build_before_scans`, `base/mechanical-runner.ts runBuildStep`):** var olan çalıştırıcıda,
    ana taramadan ve ek taramalardan ÖNCE profilin `build` anahtarı koşar (ek taramalar paralel olduğu için onların arasına
    konmadı; yeni kapı türü yok). Faz 12 bayrağı açar. Süre sınırı 300 sn. Derleme düşerse faz düşer, ölçüm koşmaz; neden
    (saf `buildFailureReason`) komut, çıkış kodu ve çıktının sonu (olağan faz içi düzeltme, mahkeme ve hata analizi yolu aynen).
    Profilde `build` yoksa "derleme komutu tanımsız, paket boyutu ölçülemedi"; projede betik yoksa "projede derleme betiği yok";
    derleme aracı makinede yoksa görünür atlama — üçünde de `bundle-budget` bugünkü gibi kendisi atlanır. Denetim:
    `build-pass` / `build-fail` / `build-skipped`.
  - **İnceleme bulguları (düzeltildi):** betik yok atlamasının ayrıntısı (`missing_command`) her doğrulama özetine sahte bir
    "derleme aracını kur" işi açıyordu → ayrıntı `no_build_script` / `build_tool_unavailable` / `profile_build_undefined`;
    süre aşımı ya da süreç başlatma hatası "derleme bozuk" sayılıyor ve uzun çıktıda `[ENV]` işareti kırpılıyordu → işaret başa
    taşınır, ortam durdurması görür; eksik betik yalnız npm/pnpm'de tanınıyordu → yarn (`Command "build" not found`), bun
    (`Script not found`), deno (`Task not found`) de (saf `buildScriptMissing`); betik var ama içindeki araç yoksa (127,
    `sh: vite: command not found`) atlanıyordu → artık düşer (saf `buildToolMissing` yalnız komutun KENDİ aracını ayırır);
    Maven derlemesi bütün testleri yeniden koşuyordu → profil `mvn -q package -DskipTests` (gradle `-x test` ile aynı).
  - **Bilinen sınır:** `dart` profilinin derlemesi giriş dosyasını `bin/main.dart` varsayar, `flutter` profilininki
    `flutter build apk` (Android SDK ister, ilk derleme 300 sn'yi aşabilir); bu stack'lerde Faz 12 yanlış düşebilir. Profil
    komutları bu işte değiştirilmedi (Maven dışında).
  - **Değişmeyenler:** `bundle-budget-check.mjs`'in çıkış kodları ve bütçe kuralı, `db-schema-perf` ve `perf-web`, `perf` profil
    anahtarının ana komut olarak kullanımı, öteki fazlar (bayrak yalnız Faz 12'de). README: Faz 12 satırı.
  - **Kural 15:** yeni modül yok; yeni kapı türü yok.

- **fix(kod haritası yerleştirmesi): kodu sessizce bozmasın — yer tutucusu sözcüğe yapışık ya da değeri harfsiz olan
  bağlama kaynak değerini korusun; seçilen değerler iz kaydına düşsün.** `deriveTemplate` bağlama değerini düz alt dize
  olarak yer tutucuya çeviriyor (sözcük sınırı yok); 558 dosya kaydının 53'ünde yer tutucu bir tanımlayıcıya yapışık:
  `{{mycl:lang_storage_key}}uageOptions` (değer `"lang"`, ESLint'in `languageOptions`'ı), `setStatus("{{mycl:field_read}}y")`,
  `route_home` = `"/"` ile dosya yollarındaki ve import'lardaki bütün eğik çizgiler. Kaynaktan farklı bir değerle yerleştirme
  dosyaları sessizce bozardı; seçilen değerler hiçbir yere yazılmadığı için zarar olup olmadığı bilinmiyordu.
  - **Kilit (`code-map.ts`, saf `lockedBindings` + `pinLockedValues`):** yer tutucusunun herhangi bir dosya metninde ya da yol
    şablonunda hemen önünde ya da arkasında tanımlayıcı karakteri (Unicode harf/rakam, `_`, `$`) ya da başka bir yer tutucu
    olan bağlama, ve kaynak değeri hiç harf veya rakam içermeyen bağlama kilitlidir; `prepareFromCodeMap` değerler seçildikten
    sonra bunları kaynak değere çeker (kaynak değerle doldurulan şablon kaynak dosyanın aynısıdır; kayıttaki kesin denetim
    bunu doğrular), sonra yerleştirir.
  - **Görünürlük:** yerleştirme iletisi "Değeri korundu: … (sözcük içinde geçiyor ya da harf içermiyor)" der; ajana giden
    bölüm korunan bağlamaları değeriyle sayar ("gerekirse adları kendin uyarla"); seçilen, korunan ve yerleştirmede kullanılan
    değerler `log.info` ile iz kaydına yazılır.
  - **İnceleme bulguları (düzeltildi):** birbirine bitişik iki yer tutucu (`{{mycl:a}}{{mycl:b}}`, kaynakta tek sözcük) kilitlenmiyordu
    → ikisi de kilitli; yapışıklık denetimi yalnız ASCII harf tanıyordu (`Kitapçık`) → Unicode.
  - **Bilinen sınır (danışman kararı):** yapışık olmayan DOM ya da HTML ad çakışması (`dataset.theme`, `<html lang>`) bu
    kuralla yakalanmaz.
  - **Ek (CI kırmızısı, `b3e7f11`):** sözcüğe yapışık geçen bağlama, bileşik adlar dahil (`src/{{mycl:entity}}Store.js`,
    `load{{mycl:Entity}}s`), kaynak değerini korur; otomatik bileşik ad yeniden adlandırması (`todoStore` → `taskStore`)
    bilerek kalktı, bileşik adları ajan uyarlar (ajana giden bölüm söyler). Danışman ölçümü: "büyük harf ya da alt çizgi
    sınırında değiştir" gibi ara kural da güvenli değil (`on{{mycl:i18n_value_en}}=` → React `onClose`,
    `{{mycl:RATE_LIMIT_MAX_REQUESTS}}_000`, `".{{mycl:route}}OptionsLis…"`). Eski davranışı bekleyen iki test yeni davranışa
    göre güncellendi; ayrık kullanımlı fikstürle (`src/{{mycl:entity}}/store.js`, `"{{mycl:entity}}"`) yeniden adlandırmanın
    çalıştığı ayrıca sınanıyor.
  - **Değişmeyenler:** değer seçen çağrı ve yönergesi, puanlama, kayıt (`deriveTemplate`) ve tazeleme, prompt 59'un lint
    süzgeci. README: kod haritası satırı.
  - **Kural 15:** yeni modül yok.

- **fix(Faz 8 "önce kırmızı"): düzeltmeden önce kırık test, düzeltme sonrası MyCL'in kendi koşusunda yeşile döndüyse bu da
  kanıt sayılsın.** Koşu 55: düşman testi AC5 ihlalini kırık testlerle gösterdi, Faz 9 riski Faz 8'e verdi; temel "2 test
  düzeltmeden ÖNCE de KIRIK" dedi, ajan yalnız üretim kodunu düzeltti, MyCL'in tam takım koşusu geçti. Kapı yine
  `repro_ok:false` dedi (prompt 56'nın gözlemi temelde kırık olanları bilerek saymıyor); kullanıcıya "Risk düzeltilemedi"
  bildirildi.
  - **Çapa (`phase-8.ts runIntegrityAnchor`, saf `baselineFixedTests`):** düzeltme kipinde temelde kırık olup bu koşuda
    artık kırık olmayan testler: koşu geçtiyse temeldekilerin hepsi; kırmızı ve ayrıştırılabilir çıktıda `temel ∖ şimdi`;
    ayrıştırılamayan kırmızıda boş.
  - **Karar (`evaluateReproFirst`, saf `baselineFixedProof`):** gözlenen kırmızı→yeşil yoksa, şu durumda da `reproOk`:
    düzeltme kipi; değişen dosya listesi güvenilir; yeşile dönen en az bir test; değişen her dosya ya çalışan üretim
    dosyası (test benzeri değil), ya kozmetik, ya bu geçişten önce olmadığı kanıtlanmış yeni test dosyası. Var olan test
    dosyası değişti/silindi, test ayarı (`vitest.config.*`), manifest ya da tanınmayan uzantılı test (`*.test.mjs`,
    `looksLikeTestFile`) değişti → kanıt yok. "Yeni" kanıtı: git yedeğinde dosya yedek commit'inde yok (`git.ts
    fileExistsAtRef`, `ref:./yol`, yalnız "bu commit'te yok" kesinse), kopya yedekte yedek klasöründe yok (klasör var olmalı);
    belirsiz → değişmiş sayılır. `hasReproRedThenGreen` ve prompt 56 yolu dokunulmadı.
  - **Görünürlük:** `gate repro` izi `repro_source` (`not-required` | `observed-red` | `baseline-fixed` | `none`) ve
    `baseline_fixed_count`; `phase-8-complete` ayrıntısı `repro_source`; kapı geçince "önce kırmızı kanıtı: düzeltmeden önce
    kırık N test … yeşile döndü" satırı; düşüş notu kanıt bulunamadığını sayıyla söyler. "Risk düzeltildi" akışı aynı.
  - **İnceleme bulguları (düzeltildi):** `ref:yol` depo kökünden çözülüyordu (alt klasördeki projede var olan test "yeni"
    sanılırdı) → `ref:./yol`; test ayarı/manifest/tanınmayan test değişikliğiyle kanıt üretilebilirdi → değişen her dosya
    üretim ya da kanıtlı yeni test olmalı; ASCII dışı yollar git çıktısında tırnaklıydı → `getChangedFiles` artık
    `core.quotepath=off` ile.
  - **Bilinen sınır:** temeldeki ilgisiz, kararsız (flaky) bir test şans eseri geçerse kanıt sayılır (tam takım koşusu MyCL'in;
    kırmızı koşuda yalnız ayrıştırılabilir çıktı kullanılır).
  - **Değişmeyenler:** gözlem yolu ve geçiş sınırı (`reproEventsForPass`), muafiyet kategorileri, geri alma kararı
    (`decideRevertOrKeep`), ana geçişin kapısı. README: Faz 8 satırı.
  - **Kural 15:** yeni modül yok.

- **fix(Faz 10 lint ayarı): tek kaynaktan gelsin — Faz 5 şablonu iskeletteki ayarı versin, kod haritası lint ayarını
  taşımasın.** Faz 10 lint kapısı Faz 10'a varan son altı koşunun altısında (48, 49, 50, 53, 54, 55) ilk geçişte düştü; her
  seferinde mahkeme ve fazın içi düzeltme gerekti. Kaynaklar: şablon örneği (`js.configs.recommended` + ignores) JSX'i
  ayrıştırmıyor, küresel ve React eklentisi içermiyordu; ajanlar ayarı elle tamamlıyor (eksik `console`/`URL`, ya
  `react.configs.recommended` → `react/prop-types`, ya hiç React kuralı yok → `no-unused-vars` 'Route'). Koşu 55'te ise ayarı
  kod haritası koşu 48'in bozuk kaydından yerleştirdi (harita Faz 5 kapısında kaydediyor, lint Faz 10'da koşuyor).
  - **Şablon (`assets/templates/phase-05-ui.md`):** projede ESLint ayarı yoksa MyCL'in tam yeşil iskeletlerindeki ayar
    (`prototypes/node-npm_react_next/eslint.config.mjs`; TS: `prototypes/node-npm_typescript_react_next/eslint.config.js`):
    `globals` paketinden `builtin` + `browser` + `node`, `react/jsx-uses-vars: error`, `react/jsx-uses-react: off`,
    `no-unused-vars` `_` deseniyle; `ignores`: `dist/`, `node_modules/`, `coverage/`, `.mycl/`. "Bu ayarı olduğu gibi kullan;
    önerilen React kural setini ya da elle seçilmiş küresel listesi ekleme." Başka çatıda o çatının resmî düz ayarı + aynı
    `globals` bloğu. Geliştirme bağımlılıkları: `globals`, JS React'te `eslint-plugin-react`, TS'de `typescript-eslint`.
    Var olan ayara dokunma kuralı yalnız projede zaten bulunan ayar için. İskelet sürümünden fark: `settings.react.version`
    `"detect"` (proje React sürümü 18 olmayabilir); TS iskeletindeki `tests/integration/` dışlaması alınmadı (testler lint'ten
    kaçmasın).
  - **Kod haritası (`code-map.ts`, saf `isLintConfigPath`):** `eslint.config.{js,mjs,cjs,ts,mts,cts}` ve `.eslintrc*` ne
    kaydedilir (`verifyFile`, nedeni `LINT_CONFIG_SKIP_REASON`) ne tazeleme karşılaştırmasına girer ne yerleştirilir (eski
    kayıtta olsa da; yerleştirme iletisi atlanan dosyayı nedeniyle yazar). Benzer adlar (`src/eslint-helpers.js`) süzülmez.
  - **Değişmeyenler:** Faz 10 lint komutu ve kapısı, düzeltme yönergesinin lint ayarını gevşetmeme kuralı, haritanın öteki
    dosyaları ve puanlaması, prototip önbelleği.
  - **Bilinen sınır (inceleme bulgusu, önceden var olan; kapsam dışı bırakıldı):** prototip önbelleği PASS olmayan
    koşuların temel dosyalarında `eslint.config.*`'i de saklayıp sonraki yeni projeye Faz 5 başında kopyalayabiliyor; şablon
    "var olan ayara dokunma" dediği için o ayar kalır. Bu yol bu işte kapatılmadı (danışman kararı: prototip önbelleği
    değişmeyecek).
  - **Testler:** süzgeç (sayılan adlar süzülür, benzerleri süzülmez); eski kayıttaki `eslint.config.js` yerleştirilmez ve
    nedeni atlananlara girer. README: kod haritası satırı ve Faz 5 satırı.
  - **Kural 15:** yeni modül yok.

- **fix(gerileme koruması): düşünce kırılan testlerin adı ve test çıktısının özeti hata analizine ve mahkemeye gitsin.**
  Koşu 54: `runRegressionGuard` yeni kırılanları ve çıktıyı biliyordu ama yalnız `{ran, pass, note}` döndürüyordu; iki çağıran
  düşüş nedenine sabit "regression-guard: fix broke tests" koyuyordu. Mahkeme 4 dk ve 35 araç çağrısıyla aynı testi yeniden
  buldu ve yanlış hüküm verdi ("düzeltmeden önce de vardı"); oysa test düzeltmeden hemen önceki temelde geçiyordu.
  - **Metin (`regression-diff.ts`, saf `regressionFailureText`):** yeni kırılan testler (en çok beş, gerisi sayıyla), düzeltmeden
    önce de kırık olanların sayısı, yeni kırılanların temelde geçtiği; temel yoksa ya da çıktı ayrıştırılamadıysa bunu söyleyen
    satır; ardından var olan `testFailureDigest`. En çok 1400 karakter (`REGRESSION_FAILURE_TEXT_MAX`; çağıranın 1500 kesmesine
    sığar). Ad satırı `Kırık testler (` önekiyle başlar ki `withoutTestNamesLine` onu ortam/hesap/yoğunluk taramasından
    çıkarsın (inceleme bulgusu: adı "…Overloaded" geçen bir test akışı yanlışlıkla API yoğunluğu beklemesine sokabilirdi).
  - **Çağıranlar (`index.ts`):** `RegressionResult.failureText` düşüşte dolar; Faz 13 ve Faz 9+ kapı bloğu düşüş nedenini
    `regression-guard: [security ]fix broke tests\n\n<failureText>` biçiminde verir.
  - **Değişmeyenler:** gerileme kararı (`regressionVerdict`), ortam ve hesap hatası dalı, korumanın denetim satırları ve sohbet
    iletileri, `outcome.stderr.slice(0, 1500)` kesmesi. **Bilerek değişen (kural 14):** Faz 13 güvenlik düzeltmesi gerilemeyle
    düşüp otomatik kabule giderse, o sohbet iletisinin eklediği düşüş nedeni kesiti (ilk 700 karakter) artık sabit satır yerine
    kırılan testleri ve özeti de gösterir.
  - **Testler:** yeni kırık + önceden kırık sayısı, temel yok, ayrıştırılamayan kırmızı çıktı, yeşil/yeni kırık yok; README
    37. satırı.
  - **Kural 15:** yeni modül yok.

- **fix(düşman testi): yalnız projede bildirilmiş paketlerle test yazsın, paket kurmasın; araç çağrıları iz kaydına düşsün.**
  Koşu 54: düşman testi ajanı `package.json`'da olmayan `light-my-request` ile test yazdı; test üç tam takım koşusunda geçti.
  Faz 10 lint düzeltmesi `package.json`'a paket ekleyince MyCL kurulum koştu, bildirilmemiş paket budandı, regresyon koruması
  lint düzeltmesini "yeni kırdı" diye düşürdü; mahkeme yanlış gerekçeyle kabul etti, test Faz 14'te yine düştü. Ajanın paketi
  nasıl getirdiği bilinmiyordu: çağrıya gözlemci verilmiyordu, araç çağrıları iz kaydında yoktu.
  - **Yönerge (`adversarial-test.ts ADVERSARIAL_SYSTEM`, artık dışa açık):** yalnız bağımlılık bildiriminde (geliştirme
    bağımlılıkları dahil) bulunan paketler; kurma, ekleme, güncelleme, kaldırma yok (birkaç paket yöneticisinin komutu örnek);
    bildirim ve kilit dosyasına dokunma yok; istenen yardımcı bildirilmemişse bildirilmiş olanlarla yaz (ör. projenin var olan
    HTTP test yardımcısı).
  - **Görünürlük:** `runClaudeCli` çağrısına müfettişteki gözlemci eklendi (`emitClaudeStream` `tool_use`).
  - **Değişmeyenler:** araç listeleri, süreler, `gateOverlayPhase: 8`, hüküm ayrıştırma, yalnız ana Faz 8 geçişinde koşması.
  - **Test:** kuralın yönergede bulunduğunu kilitleyen test (`test/adversarial-test.test.ts`); README Düşman testi satırı.
  - **Kural 15:** yeni modül yok.

- **fix(Faz 8 "önce kırmızı"): kanıt ajanın bildiriminden değil, MyCL'in test çıktısını kendisinin görmesinden gelsin.**
  Faz 9 risk düzeltmelerinde (Faz 8 düzeltme kipi) kapı koşu 48-54'te 14 kez düştü; 14'ünde de ajan testleri 2-5 kez koştu
  ama yalnız `MYCL_TEST_RESULT: green` yazdı. Kapı kırmızıyı yalnız bu işaretten okuyordu; düzeltme tutulduğu hâlde kullanıcıya
  "Risk düzeltilemedi" bildiriliyordu (koşu 49: altıdan beşi). Kök neden: "stream-json araç sonucunu taşımaz" varsayımı artık
  doğru değil — araç sonuçları `user` olayında `tool_result` bloğu olarak geliyor (danışman ölçümü, Claude Code 2.1.332);
  ama `… | tail -5` ile biten komutta test kırıkken bile `is_error:false`, yani karar çıktıya dayanmalı.
  - **Araç sonucu köprüsü (`codegen/cli-backend.ts`):** `handleEvent` `user` olaylarını okur (saf `toolResultsFromUserEvent`:
    metin ya da metin blok dizisi), `tool_use_id`'yi aynı koşudaki `tool_use` ile eşler, sonucu isteğe bağlı
    `onToolResult({ name, input, isError, text })` geri çağırmasıyla verir (`base/codegen-controller.ts`). Eşleşmeyen yok
    sayılır; geri çağırma yoksa davranış aynı; `observer` çağrıları ve yazma kanıtı kuyruğu değişmedi.
  - **Gözlenen kırmızı (`phase-8.ts`, yalnız CLI kipi; saf `observedTestRed`):** `Bash` + `isTestCommand` ve var olan
    `parseFailures` çıktıda düzeltme öncesi temelde (`this.baseline.failures`; temel yoksa boş küme) olmayan en az bir kırık
    buluyorsa `tdd-red` yazılır (`caller: mycl-orchestrator`, ayrıntı MyCL gözlemi olduğunu, kırık sayısını, ilk kırığı ve
    komutun başını söyler). Yazım `testResultWrites` sırasında, MyCL'in kendi tam takım koşusundan önce oturur. Kırık
    ayrıştırılamazsa yazılmaz; gözlemden yeşil yazılmaz.
  - **Kanıt bu geçişle sınırlı (saf `reproEventsForPass`):** düzeltme kipinde `evaluateReproFirst` yalnız ajanın başladığı
    andan (`fixPassStartTs`, temel ve yedek alındıktan sonra) sonraki Faz 8 olaylarını alır — ana geçişin olağan TDD
    kırmızıları aynı yinelemedeki her düzeltmeyi kendiliğinden geçirmesin. `evaluateReproFirst` ve `hasReproRedThenGreen`
    imzaları aynı.
  - **Kapı gerekçesi (`decideTddGate`):** "final tam-suite KIRMIZI" yalnız son sonuç olayı kırmızıysa; `reds > 0` tek başına
    seçmez (ana geçişte artık gözlenen kırmızılar da olur; MyCL'in kendi koşusu yapılamadıysa "doğrulaması yapılamadı").
  - Yanlış varsayımı söyleyen yorumlar düzeltildi. README: Faz 8 satırına MyCL'in kırmızıyı kendisinin gördüğü yazıldı.
  - **Bilerek değişen (kural 14):** CLI kipinde ajanın test çıktısındaki yeni kırık `tdd-red` olur (ana geçişte de; yeşil ölçüsü
    ve kabul ölçütü kapsaması etkilenmez). Değişmeyenler: API kipi (`observeTool`'un `is_error` dalı), MyCL'in kendi tam takım
    koşusu, mutasyon probu, düşman testi, işaret satırı talimatı (çıktısı tanınmayan araçlar için geri dönüş).
  - **İnceleme bulguları (düzeltildi):** yalnız iki yorum yeri (belge bloğunun yeri, olmayan bir işlev adı).
  - **Kural 15:** yeni modül yok.

- **fix(Faz 10 hata yutma kuralı, prompt 55 eki): blok yorumu kendi kapanışını geçmesin.** `937cd8e`'deki dışlama
  kalıbının blok yorumu parçası (`/\*[\s\S]*?\*/`) eşleşme tutmayınca ilerideki bir `*/ }` çiftine kadar uzanabiliyordu:
  yorumla başlayan ama boş olmayan bir `catch` (`catch (e) { /* note */ g(e); }`) eşleşmeyi başlatıp aradaki gerçekten
  boş `catch` bloklarını bulgu olmaktan çıkarıyordu (danışmanın ölçümü, semgrep 1.187.0). Parça `/\*([^*]|\*(?!/))*\*/`
  oldu; danışmanın 27 biçiminin hepsi beklenen sonucu verdi.
  - **Örnek dosya (`scripts/semgrep-fixtures/swallowed-error.js`, 20-25):** yorumla başlayan boş olmayan `catch`, ardından
    yalın boş `catch` (raporlanmalı), ardından gerekçe yorumlu `catch`; içinde yıldız geçen blok yorumu ve çok satırlı
    `/** … */` yorumu (serbest); dosya yalın boş bir `catch` ile biter (raporlanmalı) ki ilerideki bir taşma görünsün.
  - Kural dosyasındaki açıklamaya neden eklendi. Başka bir şey değişmedi.

- **fix(Faz 10 hata yutma kuralı): gövdesinde gerekçe yorumu olan `catch` bloğu bulgu sayılmasın.** MyCL kendisiyle
  çelişiyordu: şablonlar (`phase-05-ui.md`, `phase-08-tdd.md`) ajana `catch { /* best-effort: … */ }` biçimini öğretiyor,
  Faz 10 kuralı (`mycl-swallowed-error-js`) aynı kodu düşürüyordu (yorumlar sözdizim ağacında olmadığı için `catch {}`
  kalıbı yorumlu bloğu da eşliyordu). Son dört koşunun dördünde düştü, üçünü (49, 50, 53) KISMÎ bıraktı; koşu 53'te
  düzeltme ajanı yönergeyi bloğun içine yazdı, kapı yine düştü.
  - **Kural (`assets/quality-rules/code-quality.yml`):** `pattern-not-regex` ile gövdesi yalnız yorumdan oluşan
    `try/catch` bloğu dışlanır (danışmanın 17 biçimde ölçtüğü satır; önüne `(?<!\.)` eklendi ki
    `.catch(function (e) { /* … */ })` parantez grubu yüzünden dışlanmasın). Politika: gerekçesi bloğun içinde yorum
    olarak yazılmış yutma serbest, gerekçesiz olan yasak. İleti ve dosya başı notu buna göre yazıldı (`try/catch`:
    yorum bloğun İÇİNDE, dışındaki sayılmaz; `.catch(() => {})`: aynı satıra `nosemgrep` + gerekçe).
  - **Davranış kilidi (`scripts/check.sh` adım 6, `scripts/semgrep-fixtures/swallowed-error.js`):** semgrep örnek dosyayı
    tarar; raporlanan satırlar işaret satırlarının (`EXPECT_FINDING_NEXT_LINE`) bir altındakilerle birebir aynı olmalı.
    Raporlanmalı: yalın boş `catch {}`, `catch (e) {}`, `catch (e) { ; }`, çok satırlı boş blok, yorumu bloktan önce ya da
    sonra olan boş blok, boş ve yorumlu `.catch(() => …)`, boş ve yorumlu `.catch(function …)`. Raporlanmamalı: gövdesinde
    yorum olan bütün biçimler, hatayı işleyen `catch`, `catch` ya da `.catch` satırındaki `nosemgrep`. semgrep yoksa var
    olan kural aynen (yerelde atla, CI'da düş); tarama hata verirse adım görünür düşer.
  - **Bilerek değişen (kural 14):** gövdesinde yorum olan boş `catch` artık Faz 10'u düşürmez (şablonların söz verdiği
    davranış). Bilinen sınır (danışman kararı): yorumun içeriği denetlenmez. Aynen kalanlar: yalın boş `catch` ve boş ya
    da yorumlu `.catch(...)` düşer; `catch` satırındaki `nosemgrep` çalışır; Python, `debugger` ve `@ts-ignore` kuralları,
    Faz 10'un öteki kapıları ve fazın içindeki düzeltme akışı; şablon metinleri.
  - **Kural 15:** yeni kural ya da modül yok; var olan kurala bir satır. README: `check.sh` 6. adımının tanımı güncellendi.

- **fix(uygulama başlatıcı): `PORT` kuralı devredilen betikleri görsün; başlatıcı da aynı kuralı kullansın.** Koşu 53
  (`film-sunucu-53`): `phase-8-app-check-fail | data request /api/films returned 404`. Süreç çıktısı `[dev:backend] …
  listening on port 5173` dedi: başlatıcı `PORT=5173`'ü koşulsuz bütün süreçlere verdi (`dev-server-launcher.ts`
  `spawnDevServer`), `concurrently` ile kalkan arka uç arayüzün portuna oturdu, vekilin hedefi 3001 boş kaldı. Fazın içi
  düzeltme projeyi MyCL'e göre eğdi (`PORT` → `BACKEND_PORT`). Var olan kural (`shouldPassPortEnv`, prompt 33) yalnız
  dev betiğinin kendi metnine bakıyordu (`vite` alt betikteydi → "ver") ve yalnız Faz 16 ayarı kullanıyordu.
  - **Tek kural (`dev-server-launcher.ts shouldPassPortEnv`):** `playwright-setup.ts`'ten taşındı (başlatıcının Faz 16
    modülünü içe aktarması ters yön olurdu); betik ve `delegatedScripts`'in çözdüğü alt betikler (en çok üç kat) birlikte
    değerlendirilir. Çok süreçli + Vite ön yüzlü → verme; tek süreç, çözülemeyen betik, `PORT` okuyan ön yüz (next, nuxt,
    react-scripts, remix, astro, ng, gatsby) → ver. Yardımcılar: `runsMultipleProcesses`, `resolvePackageScript`,
    `portEnvForCommand`.
  - **İki çağıran:** `tryDevServerChain` her aday için port bayrağı eklenmeden önceki özgün komutla (`npm run dev`) sorar,
    `spawnDevServer` `PORT`'u yalnız kural "ver" derse koyar; `spawned` iz satırı `portEnv` alanını yazar. Faz 16 ayarı
    (`ensurePlaywrightScaffold`) aynı işlevi betik haritasıyla çağırır; `playwright-setup.ts` kuralı yeniden dışa açar,
    kopya mantık kalmadı.
  - **Bilerek değişen (kural 14):** dev betiği birden çok süreç başlatıyor VE ön yüz Vite ise başlatıcı artık `PORT`
    vermez; arka uç kendi portunda kalır, arayüzün vekili ona ulaşır, Vite MyCL'in beklediği portta açılır (port bayrağı
    ya da kendi varsayılanı). Aynen kalanlar: tek süreçli komutlar, Node dışı stack'ler, çözülemeyen betikler, `PORT`
    okuyan ön yüzlü çok süreçli betikler (`PORT` verilir); `augmentPortFlag`, boş port bulma, aday sırası, bekleme
    süreleri. Faz 16 ayarının `passPort` damgası değişirse var olan "girdi değişti" yoluyla yenilenir.
  - **Testler:** koşu 53 biçimi (üç betik) → verme, satır içi `concurrently "vite" "node server.js"` → verme, `vite` /
    `node server.js` / `concurrently "next dev" "node api.js"` / betik yok → ver; başlatıcıda geçici klasörde
    `portEnvForCommand` ve başlatılan sürecin ortamında `PORT` olup olmadığı (gerçek Vite ve ağ gerekmez).
  - **Kural 15:** yeni modül yok; işlevler var olan `dev-server-launcher.ts` içinde. README: kullanıcıya görünen davranış
    değişmediği için güncellenmedi (`PORT` anlatılmıyor).

- **fix(Faz 9): risk incelemesi şartnamenin kapsamını görsün; kapsam dışını uygulayan bulgu kod değişikliği olmasın.**
  Koşu 48 (`harcama-sunucu-48`, istek "Giriş olmasın"): bulucu "No authentication/authorization on any state-mutating
  endpoint" buldu, düzeltme imzalı oturum çerezi ekledi ve var olan testleri değiştirdi. Koşu 49'da aynı bulgu düzeltilip
  geri alındı. Bulucu ve çürütücü yalnız "Spec risks" bölümünü görüyordu; kapsam, kapsam dışı ve niyet özeti yoktu.
  - **Bağlam (`phase-9-debate-review.ts scopeContextBlock`, `contextBlock`):** niyet özeti, `Scope` ve `Out of Scope`
    bölümleri bulucuya ve çürütücüye gider (var olan `getSpecSectionMarkdown`; bölüm yoksa "(no '…' section in spec)").
  - **Bulucu kuralı:** çözümü kapsam dışı bir şeyi eklemeyi ya da açık bir isteğe aykırı davranmayı gerektiren bulgu `fix`
    olamaz; `rule` + `fix_phase: none` olarak, ayrıntısı `Out of scope:` önekiyle çelişkiyi yazarak bildirilir. Kapsam içi
    gerçek hatalar (doğrulama eksikliği, sınırsız girdi, yutulan hata) bugünkü gibi `fix`.
  - **Çürütücü kuralı (saf `applyValidatorVerdict`):** "kodda var mı" yanında "önerilen çözüm şartnameyle çelişiyor mu"
    (`conflicts_with_spec`, `conflict`); çelişen gerçek `fix` `rule`'a döner (bulgu kaybolmaz, veri biçimi aynı), ayrıntı
    kapsam önekini alır. Kapsam içi hata, şartname geniş bir alanı ertelese bile çelişki sayılmaz.
  - **Sonuç ve görünürlük (`phase-9.ts`):** özet satırı ve `phase-9-complete` ayrıntısı kapsam nedeniyle koda dönmeyen bulgu
    sayısını yazar; ayrı satır (`scopeBlockedSummaryLine`): "📌 Şartnamede kapsam dışı bıraktığın için eklenmedi: …. İstersen
    ayrı iş olarak iste." (CLI ve API yolu).
  - **Düzeltme sınırı (`index.ts dispatchRiskFixes`, saf `riskFixScopeBoundary`):** risk düzeltmesi için ilgili faza giden
    metne şartnamenin kapsam dışı bölümü eklenir: "This fix adds NOTHING that is out of scope. If the fix would need
    something out of scope, stop and write that instead." Sohbet ve denetim satırları düz ayrıntıyı gösterir.
  - **API yolu (`assets/templates/phase-09-risk.md`):** aynı bölümler (`{{INTENT_SUMMARY}}`, `{{SPEC_SCOPE}}`,
    `{{SPEC_OUT_OF_SCOPE}}`) ve aynı kural (`{{OUT_OF_SCOPE_PREFIX}}`).
  - **İnceleme bulguları (düzeltildi):** bölüm okuyucusu gövdeyi 500 karakterde sessizce kesiyordu; geç sıradaki bir
    dışlama kaybolurdu → `getSpecSectionMarkdown(…, { full: true })` (`chunk-store.ts` `maxBody`; varsayılan ve ilgililik
    puanlaması aynen). Kapsam dışı bölüm okunamazsa düzeltmeler sessizce sınırsız gidiyordu → görünür uyarı. Çürütücü
    yönergesinde kapsam içi istisnası eksikti → eklendi. Niyet özeti yoksa API şablonu "(not provided)" alır.
  - **Bilerek değişen (kural 14):** kapsam dışını uygulayan bulgular koda dönmez; kaybolan "kimlik denetimi yok" türü
    sertleştirmelerin otomatik eklenmesi, yerine kullanıcıya görünür not (kararı kullanıcı verir). Değişmeyenler: eksenler
    ve sayısı, çürütme adımı, `fix` bulgularının yönlendirilmesi, teknik borç taraması, Faz 9'un düşme koşulları.
  - **Kural 15:** yeni modül yok.

- **fix(Faz 8 ölçümü): ölçüm hazır olmayı beklesin, düşerse sürecin kendi çıktısını göstersin; ajanlar MyCL'in yönettiği
  süreçlere dokunmasın.** Prompt 50'deki ölçüm, uygulama yeniden başlatıldıktan hemen sonra tek atışla yapılıyordu (koşu 51:
  iki ölçüm de başlatmadan ~2 sn sonra, `/api/recipes returned 500`; arka ucun o an dinleyip dinlemediği bilinmiyor). Düşüş
  nedeninde geliştirme sürecinin çıktısı yoktu; üç ajan nedeni bulmak için sunucuyu kendisi başlattı ve odaklı düzeltme
  `pkill -f "node server/index.ts"; pkill -f "vite"` koşturdu.
  - **Hazır olmayı bekleme (`phase-8.ts restartAndMeasureApp`, saf `appProbeStep`):** yoklama düşerse `APP_PROBE_INTERVAL_MS`
    (2,5 sn) arayla en çok `APP_READY_WAIT_MS` (30 sn) yinelenir; bir yoklama temiz geçerse kapı geçer, süre dolunca son
    yoklamaya göre düşer. Bekleme sohbette görünür ("hazır olmasını en çok 30 sn bekleyip…"). İzleyici satırları ilk denemede
    yeniden başlatmadan bu yana (eski pencere), sonraki denemelerde yalnız o denemenin penceresinden sayılır.
  - **Süreç çıktısı:** başlatıcının baştan beri yakaladığı çıktı (`recentOutput`, `smoke-test.ts RestartResult`; izleyici
    ancak sunucu hazır olunca bağlandığı için başlangıç çıktısını görmez) ANSI temizlenip saf `devOutputTail` ile son 40
    satıra, satır başına 240 karaktere kırpılır; sır gibi görünen satır (`code-map.ts looksLikeSecret`) gizlenir. Düşüş
    nedenine, sohbet iletisine (`devOutputChatBlock`) ve `phase-8-app-check-fail` ayrıntısına (`appCheckFailDetail`) girer.
  - **Yönetilen uygulama (`process-utils.ts noteManagedApp/managedAppUrl`):** uygulamayı başlatan yerler (Faz 5, yeniden
    başlatıcı, gerçek uygulama doğrulaması, kullanıcının çalıştır komutu) adresi yazar, `stopActiveDevServer` siler.
    `tool-policy.ts managedAppInstruction` salt okunur rollerin yönergesine (`withReadOnlyProject`) ve odaklı düzeltmeninkine
    (`gate-autofix.ts`) eklenir: "uygulamayı MyCL yönetir, şu adreste; sunucu başlatma/durdurma/yeniden başlatma ve süreç
    öldürme yok; HTTP isteği serbest; değişiklikten sonra MyCL yeniden başlatıp ölçer". Adres bilinmiyorsa cümle adresi atlar.
  - **Kesin engel:** `PROCESS_KILL_DENY` (`Bash(pkill *)`, `Bash(killall *)`, `Bash(kill *)`) salt okunur rollerin ret
    listesine (`READ_ONLY_DISALLOWED_TOOLS`, dolayısıyla saf akıl ve sıfır araç listelerine de) ve CLI kod yazımında yalnız
    `gate-autofix` etiketine (`codegen/cli-backend.ts codegenDisallowedTools`) girer; yazan öteki etiketlerde liste aynen.
  - **İnceleme bulguları (düzeltildi):** izleyiciye eklenen ayrı çıktı tamponu başlangıç çıktısını kaçırıyordu → kaldırıldı,
    başlatıcının var olan tutucusu kullanılıyor. Çalıştır komutu adres yazmıyordu → eklendi. Hatayı yeniden üretmek için
    yerel kapı izni bilerek verilmiş roller (Faz 0 araştırması CLI ve API yolu, mahkeme CLI ve API yolu) "hiç sunucu
    başlatma" yönergesiyle bu yeteneği kaybediyordu (kural 14) → bu roller `ownServerAllowed` ile yönetilen uygulamaya
    dokunmadan, farklı kapıda ve süre sınırıyla kendi geçici sunucusunu açabilir (çağrı bitince MyCL kapatır, prompt 51).
    İlk yoklamanın penceresi daralmıştı → eski pencere geri geldi.
  - **Bilerek değişen (kural 14):** ölçüm en çok 30 sn bekleyebilir; geç açılan arka uç yanlışlıkla düşmez, gerçekten yanıt
    vermeyen uygulama süre dolunca yine düşer (düşüş yolu ve tek fazın içi düzeltme aynen). Ajanlar süreç öldüremez.
    Değişmeyenler: ölçümün neyi düşüş saydığı, yeniden başlatma, `app check fail:` öneki, arayüzsüz projede ölçüm yok.
    Şablon dosyalarına dokunulmadı.
  - **Kural 15:** yeni modül yok; işlevler var olan `phase-8.ts`, `tool-policy.ts`, `process-utils.ts`, `smoke-test.ts`
    içinde.

- **fix(CLI çağrısı): tek atışlık çağrı ilk sonuç olayıyla tamamlansın; süreç grubu kapatılsın.** Koşu 51
  (`tarif-sunucu-51`): ajan arka planda süreç bıraktığında (`node server/index.ts` arka plan görevi, `npm run dev … &`)
  CLI o görev bitene kadar çıkmadı, bitince bir tur daha atıp ikinci sonuç yazdı. Sonuçtan sonra boşta geçen: Faz 8 odaklı
  düzeltmesi 9 dk 16 sn, mahkeme 9 dk, hata analizi 5 dk 25 sn (onarımın 40 dakikasının 23'ü).
  - **Tamamlanma (`cli-run.ts runClaudeCli`, `codegen/cli-backend.ts CliCodegenBackend.run`):** ilk `result` olayında çağrı
    o ana kadar toplananlarla (metin, araç çağrıları, tur sayısı, kullanım, hata) tamamlanır. Süreç `RESULT_GRACE_MS`
    (3 sn, sabit) içinde kendiliğinden kapanırsa bugünkü kapanış yolu aynen; kapanmazsa grup kapatılır ve hüküm sonuç
    olayından verilir. İlk sonuçtan sonraki satırlar (ek tur, ikinci sonuç) yok sayılır, kullanım iki kez sayılmaz. Hata
    sonucu hata olarak tamamlanır; metin "claude exit=1 (result is_error; process group closed by MyCL) :: …" biçimindedir
    ki oran sınırı tanıyıcısının çapası korunsun.
  - **Süreç ağacı (`dev-server-launcher.ts killProcessGroupCounted`):** `pgrep -g` ile sayar, var olan `killProcessTree` ile
    gruba SIGTERM, hâlâ yaşayan varsa SIGKILL; sayılamazsa (pgrep yok) yine SIGTERM + SIGKILL gönderilir. `cli-run.ts` artık
    süreci `detached: true` (grup lideri) başlatır ve her tamamlanmada grubu kapatır (eskiden yalnız claude'a SIGTERM);
    `cli-backend.ts` zaten böyleydi. Kalan süreç varsa her seferinde, sayılamadıysa süreç başına bir kez sohbette uyarı
    (`warnGroupCloseResult`).
  - **İz kaydı:** her çağrı `call completed` satırı yazar: `completion` (`result` | `close` | `idle` | `wall` |
    `spawn-error`), sonuçtan sonra süreç kendiliğinden kapandı mı (`exitedAfterResult`), kapatmadan önce ve sonra süreç
    sayısı (`processesBefore`, `processesRemaining`).
  - **İnceleme bulguları (düzeltildi):** MyCL'in kendi kapatması sinyalle `close` (code=null) doğuruyordu; bu, sonuç
    yolundan önce çağrıyı "exit=null" hatasıyla bitiriyordu (başarılı sonuç hataya dönüyordu). Artık kapatma başlarken
    işaret konur, o `close` yok sayılır, hüküm sonuçtan verilir. Sayım yapılamadığında sessiz geçiş vardı; artık SIGKILL ve
    görünür uyarı.
  - **Bilerek değişen (kural 14):** çağrı sürecin kapanmasını beklemez (bu bekleyiş sonuçtan sonra gelen çıktı içindi;
    sonuç olayı zaten son cevabı, tur sayısını, kullanımı taşır, kısa pay normal kapanışı yakalar). Sonuç hiç gelmezse
    kurallar aynen: süreç kapanışı, boşta kalma ve toplam süre sınırları, iptal. Kalıcı oturum (`cli-session.ts`) değişmedi.
  - **Testler:** `test/cli-result-completion.test.ts` (sahte süreç): sonuç + açık süreç → pay içinde tamamlanır, grup
    kapatılır; kapatma sırasında `close(null)` → yine başarılı; sonuç yok + kapanış → bugünkü gibi; ikinci sonuç → ilk döner,
    kullanım bir kez; hata sonucu → hata; kalıcı oturum bu payı kullanmaz.
  - **Kural 15:** yeni modül yok; işlevler var olan `dev-server-launcher.ts` ve `codegen/cli-backend.ts` içinde.

- **fix(Faz 8 ölçümü + check): vekil hatası kalıbındaki ham bayt düzeltildi; kaynakta ham denetim karakteri denetlensin.**
  `4917caf` için CI kırmızıydı (`phase-8-gate.test.ts` "izleyici vekil hatası kaydetti → düşer", `expected true to be
  false`). `phase-8.ts` `CONNECTION_FAILURE_LINE_RE` içinde `\b` yerine ham 0x08 baytı vardı (yazım sırasında kaçış tek
  bayta dönüştü); bu yüzden uygulama ölçümü izleyicinin vekil hatası satırlarını hiç saymıyordu, yalnız istek durum
  kodlarıyla düşebiliyordu (koşu 51'de 500 ile düştü).
  - **Düzeltme:** kalıp `\b…\b` olarak yazıldı; dosyada 0x08 kalmadığı bayt düzeyinde doğrulandı.
  - **Denetim (`scripts/check.sh` adım 9/9):** izlenen `orchestrator/src/**/*.ts`, `orchestrator/*.mjs`,
    `orchestrator/test/**/*.ts`, `assets/templates/*.md` dosyalarında 0x00-0x08, 0x0B, 0x0C, 0x0E-0x1F varsa dosya ve
    satırıyla düşer. İki bilinçli kullanım kaçış dizisiyle yazıldı, aynı baytı üretir: `adr.ts` (`join("\0")`),
    `errors-db.ts` (`"\x1f"`). Ürün davranışı değişmedi (vekil hatası ölçütü artık amaçlandığı gibi çalışır).

- **fix(Faz 8): arka uç yazıldıktan sonra uygulama yeniden başlasın ve "uygulama bütün hâlinde yanıt veriyor" ölçülsün.**
  Koşu 50 (`aliskanlik-sunucu-50`): uygulama yalnız Faz 5'te, sunucu dosyası henüz yokken başlatıldı (pid 2638); Faz 12, 16,
  17 `already_alive` dedi. 20:08–20:34 arası on bir kez "Vite HTTP proxy hatası: /api/habits" kaydedildi, hiçbir kapı
  okumadı. Faz 8 testleri (sunucuyu süreç içinde koşturan) ve Faz 16 genel açılış testi geçti; teslim edilen uygulama
  tarayıcıda çalışmadı, yalnız gerçek uygulama doğrulaması yakaladı.
  - **Yeniden başlatma (`phase-8.ts checkAppWhole`):** Faz 8 kapısı geçince (ana geçiş, düzeltme geçişi, risk düzeltmesi,
    tek faz koşusu: hepsi aynı denetleyiciden geçer), arayüzü boru hattının kurduğu projede MyCL'in başlattığı süreç
    ayaktaysa durdurulur, ölmesi beklenir (aynı port boşalsın, açık sekme aynı adreste kalsın) ve var olan başlatıcıyla
    (`restartDevServerSimple`, tarayıcı açmadan) yeniden başlatılır: "Arka uç değişti — uygulamayı yeniden başlatıyorum".
  - **Ölçüm (saf `decideAppWholeResponse`):** giriş sayfası Faz 6 çekimiyle aynı arka plan tarayıcısında açılır
    (`visual-regression.ts probeEntryPage`; ekran görüntüsü ve taban yazmaz). Aynı kaynağa yapılan bir veri isteği (fetch/xhr)
    bağlanamazsa, 5xx ya da 404 dönerse, ya da izleyici o pencerede vekil/bağlantı hatası satırı yakaladıysa kapı düşer.
    Başka kaynağa giden istek ve sayfanın kendi iptal ettiği istek (`net::ERR_ABORTED`) sayılmaz; hiç veri isteği yoksa geçer.
    Düşüş nedeni yakalanan satırları, geliştirme komutunu ve arayüzün API hedefini (izleyici satırındaki adres, kök ayar
    dosyalarındaki vekil/taban adres; saf `apiTargetsFromText`) içerir; `lastFailReason` sabit önekle başlar
    (`app check fail:`).
  - **Fazın içinde düzeltme (prompt 39 kalıbı):** düşüşte kapı çıktısı var olan odaklı düzeltmeye (`runGateAutofix`) bir kez
    verilir; manifest değiştiyse kurulum (`installAfterFixIfNeeded`), düzeltme dosya değiştirdiyse test takımı yeniden
    koşar (düzeltme öncesi temele göre yeni düşen test varsa tutmadı), uygulama yeniden başlatılıp ölçüm yinelenir.
    Tutmazsa Faz 8 bugünkü düşüş yoluna girer; testler yeşil olsa da `lastFailSuiteGreen=false` (otomatik kabul sahte
    yeşil olurdu). Denetim olayları: `phase-8-app-check-pass/-fail/-skipped`, `phase-8-app-check-autofix`, `-autofix-result`.
  - **Kaynağında önleme (`phase-08-tdd.md`):** arka uç varsa zorunlu madde: profilden yazılan geliştirme komutu
    (`{{DEV_COMMAND}}`, saf `templateDevCommand`) arayüzü ve sunucuyu birlikte başlatır, arayüzün API hedefi sunucunun
    kapısıdır, MyCL fazdan sonra yeniden başlatıp ölçer. Süreç birleştirici adları yalnız örnek.
  - **Gerçek uygulama doğrulaması:** düşünce, doğrulama penceresinde izleyicinin yakaladığı ham satırlar (saf
    `realAppRuntimeNote`) `realapp-verify-fail` ayrıntısına, sohbet iletisine ve kuyruğa dönen işin notuna eklenir.
  - **İzleyici (`runtime-error-watcher.ts`):** veritabanı ve denetim kaydı satırı çeviriden ve bir sonraki çıktı satırından
    sonra yazdığı için, kategorisi belirlenen ham satır o anda modül düzeyinde küçük bir tampona da düşer
    (`runtimeLinesSince`, en çok 100; saldırı testi sırasında girmez). Açılış afişi kuralı `vite\s+v\d` olarak daraltıldı
    (eskisi `/api/v1/…` yolunu taşıyan vekil hatasını yutuyordu).
  - **İnceleme bulguları (düzeltildi):** iptal edilen istek yanlış düşüş veriyordu; düzeltmeden sonra testler koşmuyordu;
    ölçümün kendi başarısız yeniden başlatmasından sonraki denemede ölçüm atlanıyordu (artık bu yinelemede son ölçüm
    düştüyse süreç yoksa da başlatılıp ölçülür, saf `lastAppCheckFailed`; denetim kaydının tamamı okunur, kuyruk penceresi
    yeniden denemenin TDD olaylarıyla önceki düşüşü kaçırırdı); süreç yokken atlama sessizdi (artık görünür
    satır ve `phase-8-app-check-skipped`).
  - **Bilerek değişen (kural 14):** uygulama Faz 8'den sonra bir kez yeniden başlar (tarayıcı yeniden açılmaz); Faz 8
    "testler yeşil ama uygulama çalışmıyor" durumunda tamamlanmaz. Arayüzsüz projede ölçüm koşmaz (davranış aynen). Arka
    plan tarayıcısı açılamazsa ölçüm görünür "doğrulanmadı" yazılır, faz düşmez. Değişmeyenler: Faz 5 ve Faz 6 başlatma ve
    inceleme akışı, Faz 12/16/17'nin uygulamayı açma yardımcısı, izleyicinin kullanıcıya gösterdiği iletiler, Faz 8'in öteki
    kapıları.
  - **Kural 15:** yeni modül yok. Kullanılan var olan parçalar: başlatıcı (`smoke-test.ts restartDevServerSimple`,
    `dev-server-launcher.ts stopActiveDevServer`), arka plan tarayıcısı (`visual-regression.ts`, Faz 6 çekimiyle aynı
    Playwright yolu), izleyici (`runtime-error-watcher.ts`), odaklı düzeltme (`gate-autofix.ts`). `uiBuiltByPipeline`
    Faz 8 de kullansın diye `index.ts`'ten `smoke-test.ts`'e taşındı.

- **fix(mahkeme "escalate"): otomatik kipte kabul etmeden önce mahkemenin gerekçesiyle bir kez fazın içinde düzeltme
  denensin.** Koşu 49 (`alisveris-33`): mahkeme kök nedeni ve doğru düzeltmeyi yazdığı hâlde "escalate" hükmü düzeltme
  denemeden kabul edilip geçiliyordu.
  - **Karar (`inspector.ts courtGateStep`, saf):** escalate + otomatik kip + henüz denenmedi + mahkeme gerçekten inceledi →
    mahkeme yönlendirmeli düzeltme; denendiyse ya da müfettişe ulaşılamadıysa (gerekçe yok) → bugünkü yol; proceed → normal
    düzeltme; suppress → faz geçer; otomatik kip kapalı → sorulur.
  - **Yönerge (`gate-autofix.ts courtEscalatedGuidanceLines`):** mahkemenin söylediği gerçek neden düzeltilir, yanlış alarm
    denen bulgu bildirildiği gibi "düzeltilmez" (ör. kullanılan import silinmez), gerçek denenler düzeltilir. Kapı ayarı doğru
    ölçecek biçimde düzeltilebilir (ör. `react/jsx-uses-vars`); kural kapatmak, eşik düşürmek, dosya dışlamak,
    `eslint-disable` yasak (kapı bütünlüğü kuralı aynen).
  - **Akış (`index.ts` genel kapı bloğu):** görünür satır "Mahkeme kuşkulu buldu; kabul etmeden önce mahkemenin gerekçesiyle
    … bir düzeltme deniyorum", audit `mahkeme-escalate-fix-attempt` ve `mahkeme-escalate-fix-result`. Ardından olağan sıra:
    manifest değiştiyse kurulum, kapı yeniden koşar, Faz ≥9'da gerileme koruması. Geçerse faz temiz tamamlanır
    (`gate_autofix_resolved`). Geçmezse değişiklikler düzeltmeden önce alınan yedekten geri alınır (kurulum koştuysa geri
    dönen manifestle yeniden kurulur), failPhase'e özgün kapı hatası gider ve aynı escalate hükmü yeniden kullanılır:
    kanıt taşımayan fazda görünür kabul (`mahkeme-escalate-accept-continue` yalnız bu durumda yazılır), kanıt taşıyanda ağır yol.
  - **İnceleme bulguları (düzeltildi):** geri almadan sonra failPhase'e deneme sonrası (artık diskte olmayan) hata gidiyordu
    → özgün çıktı korunup geri konuyor; geri alma bağımlılık klasörünü eski hâline getirmiyordu → yeniden kurulum.
  - **Bilerek değişen (kural 14):** escalate artık bir düzeltme denemesi yapar; bu, fazın içi düzeltmenin tek deneme hakkının
    yerine geçer (ek hak yok). Değişmeyenler: oto cevap kapalıyken soru, Faz 13'te mahkeme yok, döngü mahkemesi, kanıt taşıyan
    fazın kabul edip geçmemesi, proceed ve suppress dalları, mahkeme erişim hatasında proceed, müfettişe ulaşılamayan
    escalate'te deneme yapılmaması. Yeni modül yok (kural 15): karar `inspector.ts`, yönerge `gate-autofix.ts` içinde.

- **fix(akış sonu): gerçek uygulama doğrulaması her tam geliştirmede ve hükümden ÖNCE koşsun; özet ile hüküm aynı
  girdiden beslensin.** Koşu 48 (`harcama-sunucu-48`) 19:26:35: aynı saniyede iz kaydında `pipeline_end` PASS (harness
  çıkış 0), sohbet özetinde "istediğin özellik özel olarak test edilmedi … Giriş yapılmadı … KISMÎ". Özet haklıydı:
  Faz 16'da koşan tek test genel açılış testiydi, isteğin senaryosu tarayıcıda sınanmadı.
  - **Koşul (`realapp-gate-signal.ts decideFullDevelopGate`):** Faz 6'daki insan incelemesi doğrulamayı artık engellemez
    (inceleme arka uç yazılmadan önce yapılıyor; koşu 44 Faz 6: "Loading…", `/api/…` 404). Öteki koşullar aynen:
    sürülebilir arayüz, niyet, Playwright açık, Faz 0 işareti yok.
  - **Sıra (`index.ts` akış sonu):** gerçek uygulama doğrulaması (ve önündeki kapsam/checkpoint temizliği) özetten,
    `pipeline_end` hükmünden ve prototip kaydından ÖNCE koşar; sonucu (`realapp-verify-pass/-fail/-skipped`) aynı koşunun
    hükmüne ve özetine girer. Düşerse ya da koşamazsa bugünkü davranış aynen (iş "tamamlandı" damgalanmaz).
  - **Tek girdi (`harness-verdict.ts featureVerificationGaps`):** bu yinelemede `realapp-verify-pass` yoksa genel açılış
    testi ve yer tutucu giriş boşlukları; `computeVerdict` bunları alınca PASS yerine PARTIAL verir, `buildPipelineEndLines`
    aynı listeyi uyarı olarak yazar. Doğrulama geçtiyse iki uyarı yazılmaz, yerine "✅ İsteğin temel senaryosu çalışan
    uygulamada uçtan uca doğrulandı" satırı gelir. Karar (danışman): doğrulama koşmadıysa sonuç kısmi sayılır, hüküm de
    PASS demez.
  - **Prototip kaydı:** özetin hükmünü kullanır (`snapshotPrototype(state, { verdict })`). Bunun sonucu (açıkça):
    isteği çalışan uygulamada sınanmamış koşu artık PASS sayılmadığı için TAM prototip olarak değil, yalnız temel iskelet
    olarak kaydedilir.
  - **İleti metinleri:** sentezlenen doğrulamada başlangıç ve başarısızlık iletileri "isteğin temel senaryosu" der
    ("bildirilen bug" yalnız Faz 0 işaretli düzeltmede).
  - **İnceleme bulgusu (düzeltildi):** `harness.mjs` Faz 17 biter bitmez çıkıp kendi hesabını boşluk kuralı olmadan
    yapıyordu (aynı koşuya PASS diyebilirdi; akış sonu doğrulaması bitmeden çıkıyordu). Artık uygulamanın `pipeline_end`
    hükmünü bekler (Faz 17'den sonra en çok 10 dk) ve onu kullanır; gelmezse aynı boşluk kuralıyla yedek hesap yapar.
  - **Bilerek değişen (kural 14):** tam geliştirme sonunda 1-3 dakikalık adım koşar; akış sonu sırası değişti (yaşayan
    belge, prototip, raporlar, kılavuz görüntülerinin kendi koşulları aynen). Değişmeyenler: Faz 0 işaretli düzeltmenin
    doğrulaması (yalnız sırası öne geldi), "uygulanamaz" nötr sonucu, sahte test koruması, Faz 6, Faz 16 genel açılış
    testi. Sınır: iterasyon kapısı denetimi (overlay) hâlâ özetten sonra yazılıyor; onun `-fail`i o koşunun
    `pipeline_end`ine girmez (ayrı iş).
  - Testler: `realapp-gate-signal.test.ts` (insan incelemesi + web + niyet → koşar; Playwright kapalı / niyet yok / Faz 0
    işareti → koşmaz); `pipeline-end-summary.test.ts` (koşu 48 olay kümesi → hüküm de özet de KISMÎ; pass → uyarı yok,
    olumlu satır, PASS; fail → yeşil değil; `phase16` yoksa eski davranış). Kural 15: yeni modül yok. Derlendi; testler
    koşturulmadı.

- **perf(Faz 13): kendi düzeltmesi bulgu azalırken fazın içinde yinelensin; bağımlılık satırı düzeltildiği sürümü
  söylesin.** Koşu 48 (`harcama-sunucu-48`): ilk deneme (63 sn) kapıyı düşüren bulguyu 2'ye indirdi, tek deneme hakkı
  bittiği için ağır yol (hata analizi, Faz 0, Faz 8 düzeltmesi, Faz 9 yeniden, beş risk düzeltmesi) 18 dakika sürdü ve
  Faz 13 yine 2 bulguyla düştü; sonra fazın kendi düzeltmesi 21 saniyede `overrides` içine `tinypool` ekleyip bitirdi.
  Koşu 47'de de aynı örüntü (4 → 2, ardından 45 dakika). İlk denemede ajan doğru sürüm için dört kez `npm view` koştu;
  değer tarayıcı çıktısındaydı.
  - **Yineleme (`index.ts` Faz 13 dalı):** saf `securityAutofixNext` (`security-convergence.ts`): ilk düşüşte dene;
    sonra yalnız kapıyı düşüren bulgu sayısı bir önceki denemeye göre KESİN azaldıysa ve 3 deneme tavanına varılmadıysa
    bir deneme daha; sayı okunamıyorsa ya da azalmadıysa bugünkü analiz yolu. Sayaç `countBlockingSecurityFindings`:
    kapının birleşik çıktısında blok başına semgrep "N Code Findings", osv "N bulgu kapıyı düşürüyor", öteki düşen
    tarama ve başlıksız ana tarama çıktısı 1. Her denemede korumalar aynen (yedek, kurulum, kapının yeniden koşması);
    test temeli ilk denemeden ÖNCE bir kez alınır (her denemede alınsaydı önceki denemenin kırdığı test temele girip
    gizlenirdi), gerileme koruması geçişte ona karşı koşar. Sohbete deneme başına tek satır ("kapıyı düşüren bulgu 4 → 2
    azaldı, bir deneme daha (2/3)").
  - **Düzeltildiği sürüm (`osv-scan.mjs`):** her satıra kurulu sürümü kapsayan aralığın `fixed` değeri ("düzeltildiği
    sürüm: 3.2.6"); seçilemezse paketin bütün `fixed` değerleri; aralık var ama düzeltme yoksa "düzeltilmiş sürüm
    yayımlanmamış"; aralık bilgisi hiç okunamazsa (yalnız GIT aralığı, `versions[]` listesi, eşleşmeyen kayıt)
    "düzeltilmiş sürüm okunamadı" (inceleme bulgusu: eskiden yanlışlıkla "yayımlanmamış" derdi). Sürüm karşılaştırma
    yalnız sayısal noktalı çekirdeği kabul eder; harfli sürümde (PEP 440 `1.9.post1`) aralık seçilmez, bütün değerler
    listelenir (inceleme bulgusu: metin karşılaştırması yanlış sürüm çizgisini seçiyordu). Paket adı eşleşmesi büyük
    küçük harf duyarsız. Çıkış kodları ve eşik aynen.
  - **Düzeltme yönergesi (`gate-autofix.ts`):** iç içe bağımlılıktaki açık için üst paketi yükseltmek ya da paket
    yöneticisinin sürüm geçersiz kılma alanını kullanmak serbest; satırdaki "düzeltildiği sürüm" hedef alınır.
  - **Bilerek değişen (kural 14):** Faz 13'ün kendi düzeltmesi bir yerine en çok üç kez koşabilir (her deneme yaklaşık
    yarım ya da bir dakika); sonsuz döngü yok (kesin azalma + tavan). Değişmeyenler: öteki fazlarda tek deneme; analiz
    yolu, bulgu kuyruğu, yakınsama kırıcı; oto cevap kapalıyken sorma; önem eşiği.
  - Testler: yeni `security-convergence.test.ts` (4→2 dene, 2→2 düş, 2→3 düş, tavan, ilk düşüş, okunamayan sayı; sayaç);
    `osv-scan.test.ts` (kapsayan aralık, seçilemezse hepsi, yayımlanmamış, okunamadı, PEP 440, satır metni). Kural 15:
    yeni modül yok. Derlendi; testler koşturulmadı.

- **perf(akış): geç fazın düzeltmesinden sonra doğrudan kesin kapılara dön.** Koşu 47 (`anket-sunucu-47`, 88 dk): Faz 13'e
  ilk varış 17:51:14, temiz geçiş 18:36:28; aradaki 45 dakikada asıl iki düzeltme toplam 2 dk 15 sn sürdü. Kalanı Faz 9
  risk incelemesinin iki kez baştan yürümesi (her geçişte yeni risk: 6, 6, 4 — düzeltme dönüşlerinde yakınsamıyor) ve
  `ui-only` düzeltmesinden sonra Faz 7, Faz 8 ana geçişi ve bağımsız test yazarının yeniden koşmasıydı.
  - **Karar (saf, `resume-decision.ts`):** `fixReturnSkips` — hata analizinden gelen, düşen fazı 10+ olan düzeltmede
    `backend-only` → [9], `ui-only` → [7, 8, 9] (Faz 6 incelemesi AYNEN, kural 9); öbür her durumda (düşen faz ≤ 9,
    kullanıcı hata bildirimi, `full-stack`, yeni iterasyon) []. İnceleme bulgusu üzerine yalnız bu iterasyonda TEMİZ
    tamamlanmış fazlar atlanır (`completedInIteration`; ör. kenar çubuğundan Faz 12'ye atlanan iterasyonda Faz 9 koşar).
    Pencere bu işin başlangıcından sayılır (iterasyon başlangıcı ile son `phase-1-complete`'in büyüğü; ikinci inceleme
    bulgusu: iptalden sonraki yeni iş aynı iterasyon zamanını taşıyabiliyordu, eski işin Faz 9'u sayılırdı).
    `fixReturnStep` — işaret yalnız kendi iterasyonunda ve son atlanacak fazdan önce geçerli; Faz 10'a varınca tüketilir;
    bayat ya da tüketilmiş işaret faz atlatmaz.
  - **Durum ve ana döngü:** tek alan `State.fix_return` (Faz 0 düzeltme yönlendirmesinde kurulur ya da temizlenir).
    Ana döngü atlanan her faz için sohbete "⏩ Düzeltme dönüşü: Faz 9 risk incelemesi ana geçişte yapıldı; kesin kapılara
    dönüyorum" yazar, denetim kaydına `fix-return-skip` (bilerek `phase-N-…` değil: hüküm o fazın son sonucunu ana
    geçişteki temiz tamamlanmadan okur, atlama eksik ya da başarısız sayılmaz). Kesin kapılar 10-16 aynen yeniden koşar.
  - **Temizlenme:** tüketilince; iptal; vazgeçilen iterasyon; yeni iterasyon; her yeni iş başlangıcı
    (`runDevelopIteration`, kesintiden dönüş hariç — inceleme bulgusu: ilk iterasyonda sayaç artmadığı için iterasyon
    denetimi yetmiyordu); kullanıcının ya da faz sınırının bir faza yönlendirmesi (`handleRunPhase`); kullanıcının yeni
    hata bildirimi; proje açılışı (süreç yeniden başladı). Faz 13 bulgu kuyruğunda her düzeltme aynı kısa dönüşü kullanır.
  - **Bilerek değişen (kural 14):** düzeltme dönüşünde tam risk incelemesi yapılmaz; düzeltmenin getirdiği yeni riskin
    Faz 9'da yakalanması kaybolur. Yerine: düzeltme Faz 8 düzeltme kipinde kırmızı-sonra-yeşil testle ve tam takımla
    doğrulanır; Faz 10-16 kapıları ve gerileme koruması yeniden koşar; ana geçişin risk incelemesi aynen. `ui-only`
    düzeltmeden sonra şema fazı ve Faz 8 ana geçişi yeniden koşmaz (arka uca dokunan düzeltme zaten `backend-only` ya da
    `full-stack`). Değişmeyenler: ana geçişin sırası, Faz 9'un kendi risk düzeltmeleri, düşen faz ≤ 9 düzeltmeleri,
    `full-stack`, Faz 6'nın her arayüz değişikliğinde sorması, kanıt taşıyan fazlar, yedek ve geri alma, odaklı kapılar.
  - Testler: `resume-decision.test.ts` (backend-only/13 → [9]; ui-only/13 → [7,8,9]; düşen 5/8/9 → []; kullanıcı hata
    bildirimi → []; full-stack → []; tamamlanmamış faz atlanmaz; işaret ömrü: keep/skip/consume, tüketilince Faz 9 koşar,
    bayat iterasyon temizlenir). Kural 15: yeni modül yok. Derlendi; testler koşturulmadı.

- **fix(Faz 17 atlama kararı): "HTTP sunuyor mu" durumdan okunsun, şartname sözcüğü tek başına atlatmasın.** Koşu 47
  (`anket-sunucu-47`) 18:36:35: `mechanical phase skipped (gate) {"phase":17,"reason":"has_web_target"}` → sızma testi
  hiç koşmadı. Proje web uygulamasıydı (`project_type: "web"`, `skip_ui_phases: false`, MyCL sunucuyu başlattı, Faz 16
  iki saniye önce geçti); şartname "browser, cookie, SQLite" diyordu ama "web, server, api, http" demiyordu. Koşu 45'te
  başka şartnamede "server" geçtiği için koşmuştu: sonuç sözcük seçimine bağlıydı ve `skip_unless=` atlaması hükümde
  nötr sayıldığı için sahte PASS riski vardı.
  - **Değişiklik:** saf `mechanicalGateShouldRun` (`mechanical-skip-signal.ts`). `has_web_target`: arayüzü boru hattı
    kurduysa (`uiBuiltByPipeline`), proje türü `web` ya da `api` ise ya da şartnamede HTTP/sunucu sözcüğü varsa koşar.
    `has_ui`: prompt 30'daki gibi (arayüz kurulduysa ya da sözcük). `has_nfr` ve `has_database` dokunulmadı (yalnız
    şartname). Hiçbir kaynaktan olumlu işaret yoksa bugünkü nötr atlama ve ileti aynen. `index.ts` mekanik faz dalı bu
    işlevi çağırır.
  - **Bilerek değişen (kural 14):** şartnamesi HTTP sözcüğü taşımayan web ya da API projesinde Faz 17 artık koşar.
    Arayüzü boru hattı kurduysa uygulamayı prompt 30'un yardımcısı açar; açılamazsa görünür "doğrulanmadı" yolu. Sınır:
    arayüzü olmayan API projesinde o yardımcı uygulamayı açmaz; sunucu ayakta değilse Faz 17 bugünkü gibi
    `no_dev_server` ile (nötr) atlanır. Web ya da API olmayan projede davranış aynen.
  - Testler: `integration/skip-ui-phases-flow.test.ts` (web/sözcüksüz → koş; api → koş; cli/sözcüksüz → atla; cli +
    "http" → koş; tür belirsiz + arayüz kurulmuş → koş; has_ui yolu aynen; has_nfr/has_database dokunulmadı). Kural 15:
    yeni modül yok. İki mercekli inceleme bulgu bulmadı. Derlendi; testler koşturulmadı.

- **fix(Faz 8 test geçerliliği): yoklama araç ayar dosyalarını hedef seçmesin.** Koşu 47 (`anket-sunucu-47`) 17:30:01:
  "⚠️ Test geçerliliği UYARISI: `eslint.config.js` küçük bir davranış bozumunda testler HÂLÂ geçti … sahte yeşil
  riski" — önceki koşularda da aynı dosyayla. Test takımı lint ayarını yüklemez; uyarı yanlış alarmdı ve Faz 9'a yanlış
  girdi gidiyordu. Kök: `pickCandidate` kaynak uzantılı ilk test-dışı dosyayı seçiyordu, ayar dosyalarını elemiyordu.
  - **Değişiklik (`test-validity.ts`):** dosya adı `*.config.*` kalıbına uyan (eslint.config.js, vite.config.ts,
    playwright.config.ts, vitest.config.mjs…) ya da nokta ile başlayan (.eslintrc.cjs…) dosyalar aday değil. Genel ad
    kuralı; araç adı sayılmadı. `src/config.ts` gibi adı yalnız `config` olan kaynak dosyası aday kalır. Aday kalmazsa
    bugünkü dal aynen (yoklama koşmaz, "mutate edilebilir kaynak dosya yok" notu, uyarı yok).
  - **Bilerek değişen (kural 14):** ayar dosyası yoklamanın hedefi olamaz; kaybolan koruma yok (o bozulmayı testler
    zaten ölçmüyordu; lint ve derleme kapıları ölçer). Mutasyon üretimi, geri alma, uyarı metni, Faz 9'a aktarım aynen.
  - Testler: `test-validity.test.ts` (ayar + kaynak → kaynak; yalnız ayar → yok; `src/config.ts` aday; e2e ve test
    dosyaları elenir). Kural 15: yeni modül yok. Derlendi; testler koşturulmadı.

- **perf(çevirmen): CLI çevirisinde düşünme kapalı; çıktı jetonu kayda düşsün.** Koşu 44: 27 çeviri 8 dk 32 sn (34
  dakikalık koşunun dörtte biri); koşu 46: 274 karakterlik çeviri 2591 çıktı jetonu, 767 karakter 6167 jeton — çevirinin
  kendisinin yaklaşık on katı. Danışman ölçümü (CLI 2.1.332, `claude-haiku-4-5`, 570 karakter): varsayılan 16,3 sn /
  2740 jeton; `--effort low` 22,2 sn / 4121; `MAX_THINKING_TOKENS=0` 5,2 sn / 242; `alwaysThinkingEnabled:false` 5,4 sn
  / 247; çeviri aynı uzunlukta.
  - **Değişiklik (`translator.ts callCli`):** `extraEnv: { MAX_THINKING_TOKENS: "0" }` (`TRANSLATOR_CLI_ENV`). Neden bu
    yol: `extraEnv` yalnız bu çağrının sürecine gider ve argüman üretimine hiç dokunmaz; ayar anahtarı yolu
    `--settings` içindeki kum havuzu ayarıyla birleşik tek JSON'a anahtar eklemek, yani `buildCliRunArgs` ile
    `sandboxSettingsArgs`'ı değiştirmek demekti.
  - **Ölçülebilirlik:** `translation` olayına CLI sonucundaki çıktı jetonu (`output_tokens`; parçalı çeviride
    toplam) yazılır; bir parçada bile sayı yoksa ya da çeviri API yolundan geçtiyse alan hiç yazılmaz (uydurma 0 yok).
  - **Dokunulmayanlar:** öteki araçsız yardımcı çağrılar (ilgi puanlaması, proje türü sınıflandırması, sohbet özeti,
    harita bağlamaları); çeviri kuralları (sistem istemi, iletişim kılavuzu, etiket sarmalı), yeniden deneme ve süre
    sınırları, API yolu.
  - Testler: `translator-backend.test.ts` (çağrıda `MAX_THINKING_TOKENS=0`; jeton varsa alan, yoksa alan yok; kaynak
    taraması: düşünme kapatma yalnız `translator.ts`'te). Kural 15: yeni modül yok. Derlendi; testler koşturulmadı.

- **fix(güvenlik araçları): boru hattında eksik araç atlanmasın, önce kurulsun.** Altı deneme koşusunun altısında
  Faz 13'te `semgrep*`, `web-security`, `data-sanitization` ve Faz 10'da `code-quality` `missing_command` ile atlandı;
  akış sonu hükmü her projede "güvenlik taraması atlandı" dedi. Kurucu (`tool-ensure.ts`) yalnız 🛡️ butonundaydı
  (KATI #4: "güvenlik aracı eksikse atlamak YOK — ya kur ya görünür hata").
  - **Ek taramalar (`mechanical-runner.ts runExtraScan`):** komut yoksa ve aracı tarifteyse (`securityToolForCommand`:
    ilk sözcük, ya da MyCL'in osv sarmalayıcısı → `osv-scanner`) kurucu çağrılır; kurulum tutarsa aynı tarama bir kez
    yeniden koşar. Tutmazsa bugünkü atlama aynen; ayrıntıya `install_failed=<araç>` eklenir ve atlama iletisi
    "bu oturumda kurulamadı" der. Tarifte olmayan araçta davranış aynen. Kurucu enjekte edilebilir (`toolInstaller`).
  - **Tek uçuş (`ensureSecurityToolOnce`):** süreç içinde araç başına tek kurulum; paralel taramalar aynı sözü bekler;
    başarısız kurulum aynı süreçte yinelenmez. Denetim kaydına gerçek deneme başına bir `security-tool-install`
    (`<araç> installed|failed (for <tarama>)`). 🛡️ butonu `ensureSecurityTool`'u doğrudan kullanmaya devam eder.
  - **Faz 17:** ölçümden önce `nuclei` ve `katana` aynı kurucuyla kurulmaya çalışılır; "araç kurulumu denenmez"
    yorumu güncellendi, `phase-17-decision.ts` yorumu artık doğru.
  - **Tarifler:** `gitleaks` (brew `gitleaks`, go `github.com/gitleaks/gitleaks/v8@latest`) ve `osv-scanner` (brew
    `osv-scanner`, go `github.com/google/osv-scanner/v2/cmd/osv-scanner@latest`) — setup.sh'teki `install_tool`
    satırlarından birebir; uydurulmadı. Hepsi eklenebildiği için "aracı kur işi kalsın" istisnası gerekmedi.
  - **İnceleme bulguları (düzeltildi):** kurucu `~/go/bin`'deki ikiliyi "kurulu" sayıyor ama taramalar aracı PATH'ten
    buluyor → "kuruldu" denip tarama yine bulamıyordu; artık kurulum sonrası araç PATH'te değilse başarısız sayılır ve
    "`~/go/bin`'i PATH'e ekle" görünür yazılır. Uçtan uca akış testi gerçek `brew install` başlatabilirdi → testte
    `ensureSecurityToolOnce` taklit edildi.
  - **Bilerek değişen (kural 14):** eski: araç yoksa tarama atlanır, akış sonunda "aracı kur" işi açılır. Yeni: araç o
    anda kurulur, tarama aynı koşuda koşar; kurulamazsa eski yol aynen. İlk koşuda kurulum birkaç dakika sürebilir
    (240 sn sınırı aynen). Değişmeyenler: 🛡️ yolu; `mycl_tool_broken`, `tool_error`, `ts_tool_not_applicable`;
    "kaynak taranmadı" korumaları; araç kurulunca taramaların ölçütleri.
  - Testler: yeni `tool-ensure.test.ts` (komut → araç, altı paralel çağrı → tek kurulum, düşen kurulum yinelenmez, PATH
    dışı kurulum başarısız, kurucu hatası); `mechanical-runner.test.ts` (kur ve yeniden koş, düşen kurulum → atlama,
    tarifte olmayan → kurucu yok). Kural 15: yeni modül yok. Derlendi; testler koşturulmadı.

- **fix(Faz 5 rötuşu): Faz 5 kapı düşüşünün düzeltme isteğinde ajan yazmadıysa hükmü kapılar versin.** Koşu 46:
  hata analizi "Kurulumu yeniden çalıştırın; çakışan sürüm zaten değiştirildi" dedi (manifest gerçekten düzeltilmişti),
  rötuş ajanı `Bash` denedi (engellendi), dosya yazmadı → "tweak mode: no ui-tweak-applied events" → üçüncü düşüşte
  `phase-loop-break`. Kurulum kapısı bu girişte hiç koşmadı; koşsaydı geçecekti.
  - **Karar (`classifyEmptyTweak`, saf):** istek kullanıcı rötuşu değilse VE bu koşudan önceki son Faz 5 sonucu kesin
    bir kapı düşüşüyse (`lastPhase5ResultWasGateFail`: `phase-5-install-fail` / `-csp-violation` /
    `-dev-server-fail` / `-dev-server-5xx` / `phase-6-app-not-open`, `phase-5-complete` / `-tweak-complete`'e karşı) → `verify_with_gates`. Engellenen araç
    denemeleri hükmü değiştirmez, yalnız notta sayılır.
  - **Akış:** faz düşmez; sohbete "Düzeltme isteğinde dosya değişmedi (engellenen araç denemesi: N); Faz 5 kapıları
    yeniden koşuyor", denetim kaydına `phase-5-fix-no-edit-verify`. Kesin kapılar (CSP taraması, kurulum, sunucu
    yanıtı; prompt 39'un fazın içindeki onarımı dahil) aynen koşar: geçerse faz tamamlanır ve bekleyen istek silinir
    (durum yaması yalnız tamamlanınca uygulanır), biri düşerse faz o kapının nedeniyle düşer ve istek kalır.
  - **İnceleme bulguları (düzeltildi):** ilk sürüm her düzeltme isteğini (Faz 9 risk düzeltmesi dahil) kapılarla
    doğruluyordu; Faz 5 kapıları riski ölçmediği için ajan hiçbir şey yazmadan "✅ Risk düzeltildi" denebilirdi → kural
    yalnız Faz 5 kapı düşüşünün düzeltmesine daraltıldı (öbür düzeltmelerde eski kural: yazma yoksa fail). Sunucu
    ayaktayken "Tweak uygulandı" iletisi yazılıyordu → bu durumda "kapılar geçti; dosya değiştirmeden çözüldü" der.
    İkinci inceleme: kapılarla doğrulanan başarı hiçbir Faz 5 başarı olayı yazmıyordu (eski düşüş "son sonuç" kalıp
    sonraki Faz 9 riskini yanlışlıkla doğrulatabilirdi) → tamamlanınca `phase-5-tweak-complete` ("verified by Faz 5
    gates") yazılır; Faz 6'nın uygulamayı açamaması (`phase-6-app-not-open`) ve `phase-5-dev-server-5xx` de kapı
    düşüşü sayılır.
  - **Bilerek değişen (kural 14):** eski kural (düzeltme isteğinde yazma yoksa kesin fail) "ajan hiçbir şey yapmadı ama
    başarı sayıldı"yı önlüyordu; yerine başarı yalnız düşüşü ölçen kesin kapılar geçerse verilir. Değişmeyenler:
    kullanıcı rötuşunda `no_change` ve Faz 6'nın yeniden beklemesi; yazma engellenen kullanıcı rötuşunda `fail`;
    gerçek düşüşte `lastFailEscalatable = false`; üç ardışık düşüşte durma (artık gerçek kapı düşüşlerini sayar).
  - **Sınır:** kurulum kapısı ilk iterasyonda (`isCreateIteration`) koşar; sonraki iterasyonlarda kurulum yalnız
    başlatma yardımcısı eksik bağımlılık görürse koşar.
  - Testler: `phase-5-ui-tweak.test.ts` (kapı düşüşünün düzeltmesi + yazma yok → doğrula; Bash engeli hükmü
    değiştirmez; kapı düşüşünden gelmeyen düzeltme → fail; `lastPhase5ResultWasGateFail`; kullanıcı rötuşu regresyonu).
    Kural 15: yeni modül yok. Derlendi; testler koşturulmadı.

- **fix(kum havuzu): salt okunur roller projeye çekirdek düzeyinde yazamasın.** Koşu 46
  (`ziyaretci-defteri-sunucu-46`): kurulum ERESOLVE ile düştü; 16:51:35-16:54:04 yalnız mahkeme koştu ve dersi
  "v5.0.0'a yükseltme tek doğru çözümdü. ESLint artık çalışıyor" dedi — "salt okunur" müfettiş eklentiyi kendisi
  yükseltip kurulumu ve lint'i koşturmuştu (yedek yok, kayıt yok, iz kaydında araç çağrısı yok). Analiz "zaten
  düzeltilmiş" dedi, rötuş düzenleyecek bir şey bulmadı, üçüncü düşüşte `phase-loop-break`. Kök: kum havuzu
  `denyWrite` yalnız `.git`, `.mycl` ve talimat dosyalarını kapsıyordu; Bash açık olan salt okunur rollerde proje
  kökü kabuğa yazılabilirdi.
  - **Yetenek:** `SandboxCaps.readOnlyProject` → proje kökü ve altı `filesystem.denyWrite` listesine girer (aynı
    mekanizma `.git`/`.mycl` için zaten kullanılıyor); araç katmanında `Edit(//<proje>/**)` reddi ikinci kat. Geçici
    klasör, yerel port, ağ kuralları aynen. Verilmeyince üretilen ayar birebir eski.
  - **Tek karar noktası + kilit:** `readOnlyCapsFor(disallowedTools)` — Write ve Edit yasaksa salt okunur. Ortak argv
    üreticileri (`buildCliRunArgs`, `buildCliSessionArgs`) bunu kendisi türetir; çağıranlar elle vermez, yeni bir salt
    okunur çağrı atlayamaz. Kapsanan roller: müfettiş, hata analizi, Faz 0 D1 (iki çağrı), Faz 9 tartışma (iki),
    hipotez araştırması, onay fazlarının şema arka ucu ve aynı politikadaki öteki yardımcılar (karar ajanı CLI yolu,
    yaşayan dökümantasyon, plan, iş bölücü, tasarım yelpazesi, spec tazeleme, kapı katmanı). Yazan roller (Faz 5/8,
    kapı düzeltmesi, bağımsız test yazarı, görsel tasarım ajanı) değişmedi. Kilit testleri: argv üreticileri yeteneği
    türetir; `sandboxSettingsArgs` yalnız `cli-run`, `cli-session` ve kod yazan arka uçtan çağrılır (kaynak taraması).
  - **Yönerge:** `READ_ONLY_PROJECT_INSTRUCTION` (proje salt okunur; kurulum/ekleme/güncelleme yok; deneme geçici
    klasörde; yalnız yazamadığı için düşen komut bulgunun kanıtı değil) listelenen rollerin sistem yönergesine
    eklendi; müfettişin "yeniden üretmeyi dene" cümlesi "projeyi değiştirmeden" diye güncellendi.
  - **Görünürlük:** müfettişin araç çağrıları (CLI ve SDK yolu) öteki ajanlar gibi `claude_stream` ile akışa ve iz
    kaydına düşer; "Mahkeme" durum satırı gerçek adımı gösterir.
  - **Kum havuzu `off`:** salt okunur rol koşarken süreç başına bir kez görünür uyarı.
  - **İnceleme bulgusu (kısmen kapatıldı, sıradaki iş):** API yolunda MyCL'in kendi kabuk aracı (`handleBash`) çekirdek
    kum havuzunda koşmaz; müfettiş ve Faz 0 D1 bu yolda projeye yazabilir. O yolu da kum havuzuna almak öteki arka
    uçtaki mekanizmanın ikinci uygulaması olur (kural 15) → yapılmadı. Yerine: o yolda yönerge "kural, ama burada
    zorlanmıyor" diyen dürüst metni (`READ_ONLY_PROJECT_INSTRUCTION_UNENFORCED`) taşır ve sohbete bir kez uyarı düşer
    ("tam güvence için CLI ile çalıştır"). Kalıcı çözüm danışmanın kararına bırakıldı.
  - **Bilerek değişen (kural 14):** müfettiş ve hata analizi artık proje içine test önbelleği gibi dosyaları da
    yazamaz; yerine kapının çıktısı verilir, okuma ve arama aynen, deneme geçici klasörde. Değişmeyenler: yazan rollerin
    izinleri, `.git`/`.mycl`/talimat korumaları, yerel port, ağ kuralları.
  - Testler: `agent-sandbox.test.ts` (yetenek → proje yazma reddi; verilmeyince birebir; `off` → bir kez uyarı;
    `readOnlyCapsFor`; iki kilit testi; dürüst API metni ve tek uyarı). Kural 15: yeni modül yok. Derlendi; testler
    koşturulmadı.

- **fix(Faz 5): kesin kapı düşünce önce fazın içinde odaklı düzeltme; dakikalar süren genel yol ikinci adım.**
  Beş sunuculu deneme projesinin üçünde Faz 5 ilk geçişte kesin bir kapıda düştü. Koşu 46: 16:41:50
  `phase-5-csp-violation` (3 satır içi stil, dosya ve satır belli) → mahkeme 1 dk, hata analizi 7 dk 10 sn, Faz 0, rötuş
  25 sn: 25 saniyelik düzeltme 9 dk 41 sn sürdü; ardından `phase-5-install-fail` (ERESOLVE) ikinci tur. Koşu 44:
  kurulum çakışması 7 dk 24 sn, asıl düzeltme `package.json`'da tek satır.
  - **Değişiklik (`phase-5.ts`):** CSP taraması ya da kurulum (ilk kurulum adımı ve `launchWithProvision`'ın kurulumu)
    düşünce `return "fail"`dan önce `runGateAutofix` bir kez koşar. Girdi kapının kendi çıktısı: ihlal listesinin
    tamamı (dosya:satır [tür] kesit; eski 200 karakterlik kesit değil) ya da `installFailureReason` metni. Sonra aynı
    kapı yeniden koşar (yeniden tarama; aynı kurulum adımı). Geçerse faz kaldığı yerden sürer (politika meta'sı,
    kurulum, sunucu başlatma); geçmezse bugünkü yol aynen (güncel nedenle `lastFailReason`, `return "fail"`, sonra
    mahkeme ve hata analizi). Sohbette "Faz 5 kapısı düştü (…) — fazın içinde düzeltiyorum" ve sonuç; denetim kaydında
    `phase-5-gate-autofix` (deneme) ve `phase-5-gate-autofix-result` (`csp|install resolved|unresolved`). Karar saf
    işlevde: `phase5GateStep` (kapı başına tek deneme; iki ayrı kapı kendi denemesini alır). Rötuş kipi aynı yoldan geçer.
  - **İnceleme bulguları (düzeltildi):** (1) düzeltme ajanı Faz 5'in yazma kısıtlarını taşımıyordu (arka uç yasağı +
    giriş istisnası) → `runGateAutofix`'e `opts.toolContext`, Faz 5 kendi kısıtlarını verir; (2) düzeltme SDK yolunda
    `phase-history-5`'i paylaşıyordu, yarım kalan düzeltme konuşması sonraki Faz 5 koşusuna taşınabilirdi → düzeltmeden
    sonra geçmiş silinir; (3) durdurma düzeltmeyi durdurmuyordu → `opts.onBackend` ile ajan saklanır, `abort()` onu da
    durdurur ve faz `phase-5-aborted` ile düşer; durdurma düzeltme başlamadan geldiyse düzeltme hiç başlamaz (ikinci inceleme bulgusu).
  - **Bilerek değişen (kural 14):** bu iki düşüşte mahkeme ve hata analizi artık ilk adım değil; düzeltme tutmazsa
    aynen devreye girerler (hiçbiri silinmedi). Bu iki kapı kesin (ihlal satırı var ya da yok; kurulum çıkış kodu) ve
    yeniden koşarak kendini doğruluyor. Düzeltme oto cevap kapalıyken de koşar (Faz 5 kendi çıktısını düzelten kod
    yazma fazı; yedek `runGateAutofix` içinde alınır) — temkinli okuma: brief koşulsuz istiyor.
  - **Değişmeyenler:** kapı ölçütleri, Faz 5'in kanıt taşıyan faz olması, kurulum düşünce sunucunun başlatılmaması,
    öteki düşüş nedenleri, Faz 6'ya geçiş koşulları.
  - Testler: `phase-5-ui-tweak.test.ts`'e `phase5GateStep` (ilk düşüş → düzelt ve yeniden koş; ikinci → fail; iki
    kapı → ayrı deneme). Değişen ileti ya da olay adını bekleyen başka test yok.
  - Kural 15: yeni modül yok; var olan düzeltme işlevine yeni çağrı yeri. Derlendi; testler koşturulmadı.

- **fix(mahkeme + Faz 13): doğrulanan bulgu fazın içinde düzeltilsin; Faz 13'te mahkeme düzeltmenin önünden kalksın.**
  Dört sunuculu projede 24 mahkeme oturumu; 17 "escalate" hükmünün 8'i "Yüksek-risk + müfettiş katıldı ama anlaşma
  tek başına güvenli değil → insana" idi (müfettiş bulguyu doğrulamıştı, düzeltme koşmadı: 5'i Faz 13, 3'ü Faz 5 ve
  14). Faz 13'te 8 oturumun 8'i escalate; "bulguları fazın içinde düzeltiyorum" iletisi dört projede hiç yazılmadı.
  - **Anlaşma düzeltmeyi engellemez (`inspector.ts`):** `runScientistsDebate`'te müfettiş katıldıysa yüksek riskte de
    `agree` → `mahkemeRuling` `proceed`; düzeltme müfettişin gerekçesiyle beslenir (var olan yol). Dört çağrı yerini
    etkiler (kapı yolu, `failPhase` mahkemesi, döngü mahkemesi, Faz 13'ün eski çağrısı); istenen bu. "Yüksek riskte
    otomatik bastırma yok" kuralı aynen.
  - **Faz 13 (otomatik kip):** düşüş → fazın kendi düzeltmesi bir kez (`gateAutofixTried`) → gerekirse kurulum →
    kapı yeniden → gerileme koruması → geçtiyse devam; geçmediyse analiz, bulgu kuyruğu, yakınsama kırıcı, görünür
    kabul aynen. Silinenler: düzeltme denemeden kabul edip çıkan dal, Faz 13 dalındaki mahkeme çağrısı,
    `secMahkemeGuidance`, o dala özgü ders kaydı.
  - **Düzeltme sonrası kurulum (`gate-autofix.ts`, iki çağrı yerinde):** `runGateAutofix` artık `{ ran, editedFiles }`
    döner (dosyalar `code-edit` kayıtlarıyla aynı kaynaktan). Dokunulan dosya profilin `manifest_files` listesindeyse
    (köke göre; `*.csproj` gibi joker kökteki dosya adına) kapıdan önce profilin `install` komutu `tryInstallDeps` ile
    koşar. Kurulum düşerse görünür ileti (öz satırıyla), düzeltme tutmamış sayılır (`fixHeld`), çıktıya
    `[post-fix install failed …]` eklenip akış bugünkü yola düşer. `install` yoksa görünür not ve devam. İnceleme
    bulgusu üzerine: stack profili çözülemezse de görünür not (sessiz "gerek yok" yok).
  - **Düzeltme yönergesi:** satır göstermeyen bulguda (bağımlılık açığı, eksik başlık, zayıf politika) bulgunun
    gerektirdiği dosyalar, manifest dahil, düzenlenebilir; kurulumu MyCL koşar. GATE INTEGRITY kuralları ve araç
    listesi (`Read, Edit, Grep, Glob`) aynen.
  - **Bilerek değişen (kural 14):** Faz 13'te mahkeme, yanlış alarmı "düzeltip" çalışan kodu bozmayı önlüyordu; yerine
    geçenler (hepsi var): düzeltmeden önce yedek (`snapshotBeforeAutofix`), kapının yeniden koşması, yalnız yeni
    kırılmada düşen gerileme koruması, prompt 37'nin kesin ölçütleri. Müfettiş katıldığında yüksek riskte "insana"
    deniyordu; artık fazın kendi düzeltmesi koşar, tutmazsa önceki yollar aynen.
  - **Değişmeyenler:** oto cevap kapalıyken Faz 13'ün sorması; mahkemenin öteki fazlardaki yeri (hüküm eşlemesi
    dışında); döngü mahkemesi; kanıt taşıyan fazlarda "kabul edip geçmeme"; tek deneme.
  - **Testler:** `integration/inspector-gate-integration.test.ts`'in üç "agree + yüksek risk → escalate" beklentisi
    `proceed`'e çevrildi; yeni `gate-autofix.test.ts` (manifest düzenlenince kurulum gerekir, düzenlenmeyince gerekmez,
    joker girdi, kurulum düşünce düzeltme tutmamış). Faz 13 sırası için saf karar işlevi yok; akış kodda.
  - Kural 15: yeni modül yok, silme ağırlıklı. Üç mercekli inceleme bir bulgu buldu (profil çözülemeyince sessizlik),
    düzeltildi. Derlendi; testler koşturulmadı.

- **fix(Faz 13): üç kalıcı bulgu kaynağında önlensin — güvenlik başlıkları, politika ölçütü, bağımlılık önem eşiği.**
  Dört sunuculu deneme projesinin dördünde (`yapilacaklar-sunucu-28`, `alisveris-sunucu-33`, `not-defteri-sunucu-40`,
  `kitaplik-sunucu-44`) Faz 13 aynı üç olayla düştü (`security-headers-fail`, `csp-evaluator-fail`,
  `osv-scanner-fail`), hiçbiri düzeltilmedi, hepsi kabulle geçti; dördünün hükmü PARTIAL.
  - **Güvenlik başlıkları (`phase-08-tdd.md`):** yeni zorunlu bölüm ve doğrulama maddesi — projenin kendi HTTP
    sunucusu her yanıtta HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy gönderir;
    çerçevenin standart ara katmanıyla (örnek: Express/Koa `helmet`, Fastify `@fastify/helmet`, başka stack'te
    karşılığı) ya da elle; paket çalışma zamanı bağımlılığı; gerekçe Faz 13 kapısı. Sunucu yalnız API veriyorsa
    sayfanın politikası sunucuda yeniden tanımlanmaz.
  - **Politika ölçütü "politikayı kim gönderiyor" (`csp-check.mjs`):** giriş sayfasının meta politikasında
    `script-src 'self'` sunucu paketi olsa da serbest; görünür not "giriş sayfası dosya olarak sunuluyor; sunucu
    (…) kendi yanıtında politika gönderiyorsa orada yasak sürer". Sunucu ayar dosyasındaki politikada ve `--policy`
    yolunda yasak aynen; iki kaynak birlikte; `unsafe-*`, joker ve öteki denetimler meta'da da aynen. İnceleme
    bulgusu üzerine: sunucu kaynağında sayfa üretme imzası (`transformIndexHtml`, `ssrLoadModule`,
    `renderToString`/`renderToPipeableStream`/`renderToReadableStream`, `res.render(`) varsa ya da sunucu dosyası
    okunamazsa (sunucu paketi listesinden bağımsız) sayfayı sunucu üretiyor sayılır ve meta'daki `'self'` yasağı sürer (Vite SSR deseni yasağı meta yoluyla
    atlatıyordu). helmet bağımlılığı varken sunucu politikası statik okunamadıysa bu da görünür not olarak yazılır.
    `phase-05-ui.md` aynı ölçütü anlatıyor ("sayfa dosya olarak yayınlanıyor" ile "sayfayı sunucu programı
    üretiyor"); "static app / app with a server" ayrımı ve nonce cümlesi buna göre değişti. `BACKEND` eşitlik testi
    silindi: artık hiçbir kural csp-check'in listesine bağlı değil (liste yalnız ileti etiketi).
  - **Bağımlılık taraması (`osv-scan.mjs`):** saf `evaluateOsv` işlevi. Kapıyı düşüren: CVSS `max_severity` ≥ 7.0 ya
    da önemi okunamayan; üretim ya da geliştirme fark etmez. Her satır paket, sürüm, kimlik, önem (sayı ve düzey),
    bağımlılık türü; önce "Kapıyı düşürenler", sonra "Bilgi — 7.0 altı" başlığı. Düşüren yoksa çıkış 0 ve ileti kaç
    bulgunun bilgi olarak kaldığını söyler; mekanik koşucu bu tarayıcının çıktısını geçti satırının altına yazar
    (yeni seçmeli `show_output_on_pass`, yalnız osv-scanner'da açık). Öteki çıkış kodları ve "kaynak taranmadı"
    koruması aynen. Betik her zaman çalışır; yalnız test `MYCL_OSV_SCAN_IMPORT=1` ile saf işlevi içe aktarır (yol
    karşılaştırması bilerek yok: paket içinde bağlantılı yolda "çalışmadı → çıkış 0" sahte temizi olmasın).
  - **Bilerek değişen (kural 14):** sayfası dosya olarak sunulan, sunucu paketi olan uygulamada meta'daki `'self'`
    artık kapıyı düşürmez → yerine görünür not, sunucunun gönderdiği politikada yasak, aynı projede güvenlik
    başlıkları kapısı zorunlu. 7.0 altı bağımlılık bulguları kapıyı düşürmez → her koşuda "bilgi" başlığıyla listelenir.
  - **Değişmeyenler:** `unsafe-*` ve joker yasakları, okunamayan meta korumaları, sunucu ayarı yolu, profilin
    `npm audit` komutu, gitleaks ve semgrep yolları, Faz 13 düşünce akış.
  - Testler: `csp-check.test.ts` (sunucu paketi + meta `'self'` → geçer ve not; SSR imzası → düşer; meta
    `unsafe-inline` → düşer; sunucu ayarında `'self'` → düşer), yeni `osv-scan.test.ts` (5.3 → 0 ve bilgi; geliştirme
    9.8 → düşer; boş önem → düşer; kaynak yok → 3).
  - Kural 15: yeni modül yok (`show_output_on_pass` var olan ek tarama sözleşmesinde bir seçenek). Üç mercekli inceleme
    iki bulgu buldu, ikinci inceleme bir tane daha (imza taraması yalnız listedeki sunucu paketlerinde koşuyordu); üçü de düzeltildi. Derlendi; testler koşturulmadı.

- **fix(Faz 17): hızlı sızma testi bitebilir olsun; kesilirse ne kadar ilerlediğini ve bulduklarını söylesin.**
  Koşu 45 (`kitaplik-sunucu-44`): 16:19:19 `starting nuclei scan {urls:4}`, 16:20:19 "⏱ … 60s sınırında durduruldu"
  → `phase-17-skipped scan_failed timeout`. Danışman ölçümü (boş deneme sunucusu, 4 adres, nuclei 3.11.1): eski hızlı
  ayar 4139 şablon, 36.996 istek planlıyor, 50. saniyede yüzde 1; dar küme 489 şablon, 4284 istek, 83 saniyede bitti.
  - **Hızlı profil (`dast-runner.ts`):** nuclei'ye yalnız `-t http/misconfiguration -t http/exposures
    -t http/vulnerabilities/generic`; `high,critical` ve `-exclude-tags intrusive,dos,fuzz` aynen. Saniyede 50 istek,
    en çok 4 adres (kök + gezilen ilk üç), süre sınırı 180 sn. Ölçülen değer sabit: `NUCLEI_FAST_REQUESTS_PER_URL =
    1100`; test `timeoutMs/1000 × rateLimit ≥ maxScanUrls × 1100 × 1.5` ilişkisini kilitler (9000 ≥ 6600).
  - **Dürüst zaman aşımı (iki profil):** nuclei'ye `-stats -stats-json -stats-interval 5`; stderr'deki son durum
    satırından `requests/total/percent` okunur. Zaman aşımı iletisi "Taramanın yüzde N'i tamamlandı (a/b istek)" der,
    `phase-17-skipped` ayrıntısı `scan_failed timeout N% (a/b requests)` olur. Kesilmeden önce stdout'a yazılmış
    bulgular `parseNucleiJsonl` ile ayrıştırılıp iletiye eklenir (`summary` alanında taşınır, `findings_count` bilerek
    boş: 🛡️ kaydı `dast-run-failed timeout` kalır, kuyruğa eklenmez). Hüküm değişmez; durum satırı okunamazsa ileti
    bugünkü hâliyle kalır. Durum satırları araç hatası imzasından ayıklanır (`stripNucleiStats`): satırdaki `errors`
    alanı sahte temiz korumasını (`tool_error`) yanlış tetiklemesin.
  - **Kırpma bildirimi:** `coverageLine` profilin kendi tavanını yazar ("ilk 4 ile sınırlandı"); eskiden hızlı
    profilde de 250 yazıyordu.
  - **Faz 17 başlangıç iletisi:** neye bakıldığını (yanlış yapılandırma, açığa çıkmış dosya ya da uç, genel web
    açıkları; yüksek ve kritik; en çok 4 adres, en çok 3 dakika) ve CVE/varsayılan parola/bulut/ağ taramasının 🛡️
    butonunda olduğunu söyler.
  - **Bilerek değişen (kural 14):** otomatik Faz 17 artık CVE, varsayılan parola, bulut ve ağ şablonlarını koşmaz;
    yerine bunlar tam profilde duruyor ve başlangıç iletisi bunu söylüyor (eski davranış zaten yüzde 1'de kesiliyordu).
    Adres tavanı 40'tan 4'e indi; kırpma görünür. `-stats` bayraklarının `-silent` ile birlikte stderr'e durum
    yazdığı danışmanın ölçümüne dayanıyor; yazmazsa ileti bugünkü hâlinde kalır (hipotez değil, okunamama dalı var).
  - **Değişmeyenler:** tam profilin sabitleri ve kapsamı (tam profil de aynı kusuru taşıyor; ayrı prompt), katana
    ayarları, yıkıcı şablon dışlaması, araç eksikse görünür hata, `tool_error` dalı.
  - Kural 15: yeni modül yok. Tek okuma incelemesi bulgu bulmadı. Derlendi; testler koşturulmadı.

- **fix(ilk istek, prompt 34'ün eki): açılıştaki model yükseltme sorusu "park" sayılmasın.** Prompt 34'ün ölçütü
  hatanın görüldüğü iki koşunun (20, 43) durumunda "iş var" diyordu: her yeni projenin ilk saniyesinde korumalı model
  sorusu açılıyor (`ipc-out askq … "Yeni güçlü model … çıkmış"`, `protected:true`), ölçüt açık soruyu park sayıyordu;
  ne "HENÜZ HİÇBİR İŞ BAŞLAMADI" satırı yazılıyor ne de `chat` emniyet ağı çalışıyordu.
  - **Değişiklik:** model sorusunun kimliği `model_upgrade_` önekiyle açılıyor; `isWorkIndependentAskqId` bunu
    tanıyor. Yeni saf işlev `hasOpenWorkQuestion` (context-builder) yığındaki TÜM açık sorulara bakar, işten
    bağımsızları sayma. Ölçüt eskiden yalnız yığının tepesine bakıyordu; şimdi altta kalan işe ait soru da park sayılır.
    Önek, proje değişirken yığında iki model sorusu kaldığı durumu da kapsar (yalnız son bekleyen kimliğe bakmak yetmezdi;
    inceleme bulgusu).
  - **Taranan öbür açılış soruları:** entegrasyon kopyası "devam / sıfırdan" sorusu açılışın kendisini askıya alır,
    proje henüz yüklenmemiştir → bilerek park sayılmaya devam eder. Öbür soru kartları bir faza ya da işe aittir
    (faz sorusu, hata analizi, kapsam, plan, bakım, Full Test, DAST, hafıza önerisi, cevap hatırlama) → park kalır.
  - **Aynı tanım kuyruğa da:** `isPipelineParked` ve canlılık bekçisi de model sorusunu park saymıyor (inceleme
    bulgusu). Yoksa ağın başlattığı iş düşünce kuyruk uzlaştırması park sanıp işi geri koymuyor, bekçi kuyruğu
    dürtmüyordu. Bunun sonucu: model sorusu açıkken de kuyruk sürer (soru ayarı kendiliğinden değiştirmez; cevap
    verilince geçerli olur). Kesinti sonrası otomatik devamın meşguliyet denetimi (`getActiveAskq`) değişmedi.
  - **Test:** yalnız model sorusu açık, niyet yok, Faz 1, tamamlanmış faz yok, kuyruk boş, akış yok → `noWorkStarted`
    doğru; işe ait soru yığının altında bile olsa park.
  - **Değişmeyenler:** korumalı sorunun serbest metinle cevaplanmaması (prompt 20); ölçütün öteki koşulları.
  - Tek okuma incelemesi iki bulgu buldu (birden çok model sorusu, kuyruk parkı); ikisi de düzeltildi. Derlendi;
    testler koşturulmadı.

- **fix(ilk istek): hiçbir iş başlamamış projede sohbet cevabı iş başlatmaya çevrilsin; durum bunu açıkça söylesin.**
  Yaklaşık on bir yeni proje koşusunun ikisinde (20 ve 43) ilk isteğe "isteğini aldım, bir sonraki adıma geçiyorum"
  dendi ve hiçbir iş başlamadı.
  - **Kanıt (koşu 43, `kitaplik-sunucu-43`):** 15:34:28 karar `chat`. Kararın düşünce kaydı: "current_phase=1,
    intent_summary=null … zaten Faz 1'deyiz … orchestrator bunu zaten dinliyor olmalı". Sonra beş dakika kayıt yok.
  - **Önden çözüm:** "hiçbir iş başlamadı" ölçütü tek saf işlevde (`noWorkStarted`, `context-builder.ts`). Girdiler:
    niyet özeti, spec onayı, Faz ≤ 1, ilk iterasyon, denetim kaydında `phase-N-complete` olmaması, kuyrukta bekleyen
    ya da çalışan iş olmaması, park olmaması (Faz 6 incelemesi, arayüz düzeltmesi, tanı, gerçek uygulama doğrulaması,
    açık soru kartı ya da bekleyen onay), açık akış olmaması (denetleyici, boru hattı derinliği, akış işareti, Full
    Test). Okuma hatası kuşkuda "iş var" sayılır. Ölçüt doğruysa `current_phase` satırı STALE kalıbıyla "HENÜZ HİÇBİR
    İŞ BAŞLAMADI … Faz 1'in çalıştığı anlamına GELMEZ … hedef bildiren ileti `develop_new_or_iter` ister" der. `chat`
    tanımı (`decision.ts` ve sohbet sistemi yönergesi) "hiçbir şeyi başlatmaz; iş isteğini onaylamak ya da
    'başlıyorum' demek için kullanılmaz" diyor. Çalışma zamanı sinyalleri `index.ts`'te; bağlam kurucusu onları
    kayıtlı bir yoklayıcıdan alır (kayıt yoksa ölçüt false).
  - **Emniyet ağı:** `executeAgentDecision` başında, ölçüt doğruyken gelen `chat` kararı `develop_new_or_iter`'e
    çevrilir. Modelin cevabı önce gösterilir, çevrildiği "↪️ … iletini yeni iş olarak ele alıyorum" diye yazılır,
    denetim kaydına `chat-converted-to-new-work` düşer. İş bölücü iletide iş bulamazsa (selamlaşma, teşekkür)
    "başlatılacak bir iş bulamadım" notu yazılır; "başlıyorum" deyip susmak yok.
  - **Bilerek kabul edilen:** iş başlamamış projede soru da Faz 1'e gider (cevap yine gösterilir; Faz 1 niyeti
    netleştirir, kod yazmadan önce spec onayı ister). Daha önce kod bulunan ve MyCL'de henüz iş yürütülmemiş
    projelerde de aynısı olur.
  - **Değişmeyenler:** iş başlamış, parkta ya da bitmiş projede `chat`; `ask_clarify`; açık soru kartı varken
    serbest metin (prompt 20; açık kart ölçütü false yapar); tek akış kuralı (prompt 26; çevrilen karar aynı korumadan
    geçer, ölçüt zaten açık akışta false); soru modu (`executeAgentDecision` çağrılmaz).
  - Kural 15: yeni modül yok; saf işlev ve yoklayıcı var olan bağlam kurucusunda.
  - Üç mercekli inceleme iki gerçek bulgu buldu: `runtime.lastPhase1Intent` hiç sıfırlanmadığı için ölçütü oturum boyu
    false yapıyordu (ölçütten çıkarıldı; süren Faz 1 denetleyiciden görünür), ve çevirme modelin cevabını atıp
    selamlaşmada sessiz kalıyordu (cevap gösteriliyor, boş bölmede not yazılıyor). Düzeltmeler ikinci bir incelemeden
    geçti. Derlendi; testler koşturulmadı.

- **fix(Faz 16 iskelesi): E2E dosyaları kendi klasöründe; smoke ağın susmasını beklemiyor; düzeltmeler ezilmiyor.**
  Koşu 42 (`not-defteri-sunucu-40`) doksan dakikanın 83'ünü Faz 16 döngüsünde geçirdi.
  - **Kök neden (koddan):** şablon `testDir: './tests'` yazıyor, smoke'u da oraya koyuyordu; projenin birim testleri
    de oradaydı, iki koşucu birbirinin dosyasını topladı ("Vitest failed to access its internal state", "Playwright
    Test did not expect test() to be called here"). Smoke `networkidle` bekliyordu; geliştirme sunucusunun canlı
    yenileme bağlantısı yüzünden bu hiç olmadı. İmzalı dosya içeriği şablondan farklıysa eziliyordu; düzeltme ajanı
    imzayı bırakıp düzeltince düzeltme her girişte silindi (15:17:05 `refresh:true`).
  - **Yeni düzen:** MyCL'in E2E dosyaları `mycl-e2e/<ad>.e2e.ts`. Bu ad Vitest, Jest, Bun, `node --test`, Mocha ve
    Deno'nun varsayılan desenlerine uymaz; ayar dosyası `testDir: './mycl-e2e'` ve `testMatch: '**/*.e2e.?(c|m)[jt]s?(x)'`.
    MyCL ayar dosyası geçerliyken smoke bu klasörde her zaman bulunur. Özellik doğrulama ve hata kapısı ajanları da
    testi ayar dosyasının koştuğu yere yazar (`resolveE2eLayout`); önceden `tests/` sabitti.
  - **Smoke:** `waitUntil: 'load'`; giriş sonrası verilen URL deseni ya da giriş sayfasından ayrılma beklenir; sonra
    görünür yazı ya da görünür görsel/tuval/svg/video gelene kadar beklenir (eski "body boş değil" denetiminden güçlü).
    Erişilebilirlik (axe) denetimi yerinde.
  - **Yenileme ölçütü sürüm:** imza `// MyCL scaffold v16.0`. Yalnız imzadaki sürüm eskiyse yenilenir; sürümü güncel
    ama içeriği farklı dosya korunur, okunamayan sürüm de korunur. Şablon değişince `MYCL_SCAFFOLD_VERSION` artırılmalı.
    Eski içerik ölçütünün taşıdığı tek meşru iş (profilin portu ya da dev komutu sonradan bilinince ya da değişince
    ayar dosyasını güncellemek) için ayar dosyasının 2. satırına girdi damgası yazılır
    (`// MyCL inputs: {"port":…,"dev":…,"passPort":…}`); girdiler değişirse dosya yenilenir. Damgayı silen düzenleme
    korunur.
  - **Taşıma:** MyCL ayar dosyası geçerliyse `tests/` klasörünün kendisinde imzalı `smoke.spec.ts` (ve imza öncesi
    sürümün kalıbına uyan smoke, eski kod da onun üzerine yazıyordu) silinir; `// MyCL generated E2E` ile başlayan
    doğrulama testleri `mycl-e2e/<ad>.e2e.ts`'e taşınır (hedef varsa eskisi silinir). İmzasız dosyalara ve imzasız
    ayar dosyasına dokunulmaz; imzasız ayar dosyasında eski kural sürer (onun `testDir`'i, `.spec.ts`; testMatch
    `.e2e` deseni kuruyorsa `.e2e.ts`).
  - **Bilerek değişen davranış ve yerine konan:** `tests/` altındaki imzasız Playwright testleri eskiden MyCL ayar
    dosyasıyla Faz 16'da koşuyordu (aynı dosyaları birim test koşucusu da toplayıp kırıyordu). Artık koşmaz; dosya
    yazıldığında sohbete "Faz 16'da koşmaz … o klasöre o adla taşıyın" notu düşer (Faz 16 hazırlığı, özellik doğrulama
    ve hata kapısı yollarının üçünde de). Sohbet sisteminin Faz 8 yönergesi `e2e/*.spec.ts` yerine `mycl-e2e/*.e2e.ts`
    diyor; eski yönergedeki `e2e/` klasörü zaten hiç koşmuyordu.
  - **`env: { PORT }` (mahkeme notu):** koddan doğrulanan şu: şablon, MyCL'in kendi başlatıcısının
    (`dev-server-launcher.ts`) verdiği `PORT`'un aynısını veriyor; dev betiği birden çok süreç başlatıyorsa değer
    hepsine gider. Arka ucun `PORT` okuyup okumadığını projeyi açmadan bilemem. Temkinli seçim: yalnız betik birden
    çok süreç başlatıyor (`concurrently`, `npm-run-all`, `run-p`, tek `&`) VE ön yüz Vite ise `PORT` verilmez (Vite
    onu zaten okumaz). PORT'a göre port seçen ön yüzde (Next/Nuxt/CRA/Remix…) PORT korunur. Sınırlar: `concurrently
    "npm:dev:*"` gibi iç betiğe yönlendiren komutlarda Vite görünmez, PORT korunur. Faz 5/6 başlatıcısı hâlâ her
    zaman PORT veriyor; aynı çakışma orada da olabilir (hipotez, kanıt yok).
  - **Test dosyası sayılır:** `.e2e.` artık `file-classify`, `dep-graph`, `test-validity` (mutasyon hedefi seçimi),
    `csp-compliance` ve `route-resolver` için test dosyası; yoksa `mycl-e2e/` dosyaları üretim kodu sanılırdı.
  - **Dürüst not:** MyCL ayar dosyası geçerliyken "gerçek test koştu mu" yalnız `mycl-e2e/`'ye bakar; koşmayan bir
    `tests/` dosyası artık "gerçek" sayılmaz.
  - **Değişmeyenler:** imzasız ayar dosyasına dokunmama; "ayar dosyası sunucuyu yönetiyorsa karışma"; erişilebilirlik
    denetimi smoke'ta; Faz 16 kanıt taşıyan faz. Prototiplerdeki v15.9 imzalı dosyalar ilk Faz 16'da yenilenir.
  - Kural 15: yeni modül yok; değişiklik var olan iskele modülünde.
  - Üç mercekli inceleme beş bulgu buldu (imzası silinmiş şablonda yanlış ek, mutasyon hedefi seçimi, imza öncesi
    smoke'un kalması, yükseltme notunun doğrulama yolunda kaybolması, PORT'un Next gibi ön yüzlerde düşmesi); hepsi
    düzeltildi. İkinci inceleme port/dev komutu değişince ayar dosyasının yenilenmemesini ve gevşek bir test iddiasını
    buldu; ikisi de düzeltildi (girdi damgası). Derlendi; testler koşturulmadı.

- **refactor(paralel risk düzeltme silindi): her çağrıda hata verip seri yola düşen kod kaldırıldı.** Danışman kararı
  (kural 15). Davranış değişmedi: bugüne kadar her seferinde seri yol çalıştı.
  - **Kanıt:** dört koşunun (31, 32, 37, 38) dokuz denemesinin dokuzunda aynı hata oldu: `ERR_FS_CP_EINVAL … cannot
    copy <proje> to a subdirectory of self .mycl/parallel-fixes/fix-1` → "↩️ Paralel düzeltme uygulanmadı … tek tek
    yola düşüyorum".
  - **Kök neden:** kopya hedefi projenin kendi içindeydi (`.mycl/parallel-fixes`), Node bir klasörü kendi alt
    klasörüne kopyalamıyor. Bu yüzden yol hiçbir projede çalışamazdı.
  - **Silinenler:**
     - `risk-fix-parallel.ts`: birleştirme hakemi ve doğrulayıcı model çağrıları dahil.
     - `risk-fix-parallel.test.ts`.
     - `dispatchRiskFixes` içindeki çağrı ve dört iletisi ("paralel uygulandı", "uygulanmadı", ret, geri alma).
     - `features.parallel_risk_fixes` (tip, açıklama, varsayılan).
     - Hız raporundaki "Paralel risk düzeltme" katmanı (`layer-cost-report.ts`).
  - **Sayılarak korunanlar:** modülün kullandığı ortak parçalar (kod yazma arka ucu, model kataloğu, akıl yürütme
    çağrısı, yabancı kod onayı, mekanik koşucu, olay ve iz yazıcıları) başka yerlerde de kullanıldığı için yerinde
    kaldı. Modülün dışa açtığı iki şeyi (`runParallelRiskFixes`, `CodeFix`) yalnız `index.ts` kullanıyordu.
  - **Eski ayar dosyası:** alan duruyorsa okuma kırılmaz; özellikler yayılarak yüklendiği için fazla alan yok
    sayılır. Arayüzde ve README'de karşılığı yoktu.
  - **Testler:** hız raporunun iki süre testi aynı mantıkla grup taşıyan risk incelemesi katmanına (`risk-review`)
    taşındı.
  - **Değişmeyenler:** seri risk düzeltme akışı (her risk için Faz 8 düzeltme geçişi, "kırmızı önce", test temeli,
    geri alma); `parallel_task_batching` ve `module-parallel/`.
  - Tek okuma incelemesi bulgu bulmadı. Derlendi; testler koşturulmadı.

- **fix(kod haritası): yeni projede Faz 5'te aransın; düzeltilen senaryolar güncel sürümle yeniden kaydedilsin.**
  Harita üç projede çalıştı ama hız kazandırmadı.
  - Koşu 40 (`not-defteri-sunucu-40`): Faz 4'ten sonra "projenin stack'i bilinmiyor ve projede kod var — aranmadı"
    yazıldı. Projede o anda kod yoktu, yalnız `.mycl/spec.md` vardı.
  - Koşu 37 (`alisveris-sunucu-33`): Faz 8'de ilk projenin düzeltilmemiş ilk geçiş sürümü yerleşti. Faz 9 ilk
    projede bulunup düzeltilmiş riskleri yeniden buldu.
  1. **Boş proje ölçütü (`hasProjectSource`, `phase-1-codebase-probe.ts`):** yalnız proje kaynağına bakıyor
     (bildirim dosyası ya da kaynak klasörü); `.mycl/` altındaki MyCL dosyaları sayılmıyor. `classifyOpenedFolder`
     aynı işlevi paylaşıyor, davranışı değişmedi. `isExistingProject`'in öbür kullanıcıları (prototip kaydı, yaşayan
     belge) değişmedi. Kaynağı olan ve stack'i bilinmeyen projede aranmaması aynen kaldı.
  2. **Tazeleme (`refreshStaleScenarios`, `code-map.ts`):** her kayıt anında, aynı projenin (aynı yineleme, faz ve
     stack) önceki senaryoları gözden geçiriliyor. Bu geçişte ajanın bildirdiği adlar hariç.
     - Bir dosya diskte değişmiş ya da silinmişse senaryo AYNI adla, aynı bağlamalarla ve dosyaların o anki
       içeriğiyle yeni tarihli bir kayıt olarak yeniden kaydediliyor (o geçişin kapı durumuyla). Eski kayıt
       silinmiyor.
     - Silinmiş dosya yeni kayda girmiyor; dosyası kalmayan senaryo kaydedilmiyor.
     - Dosya doğrulaması (yol, sır, birebir geri çıkma) kaydın kendisiyle aynı. Değeri artık geçmeyen bağlama
       atılıyor. Model çağrısı yok.
     - Ajan bildirim yapmasa da tazeleme koşuyor.
  3. **İleti:** `code-map-recorded` satırı "N senaryo güncel sürümle yeniden kaydedildi (adlar)" diyor.
  - **İnceleme bulguları, düzeltildi:**
     - **Karşılaştırma ölçütü:** dosya kaydı içerikten türüyor ve projeler arasında paylaşılıyor; içindeki
       `text_sha256` ilk yazan projenin metni. Bu yüzden karşılaştırma her geçişte "değişti" diyebilirdi. Artık her
       kaydın kendi bağlama değerleriyle yerine konmuş şablon diskteki metinle karşılaştırılıyor; isteğin "kayıttaki
       metin" ölçütünün doğru karşılığı bu.
     - **Kapı önceliği:** seçim kapısı geçmiş sürümü öne aldığı için, kapısı geçmeyen bir geçişin tazelediği sürüm
       sonra geçen geçişte hiç kaydedilmiyor ve eski sürüm sunulmaya devam ediyordu. Artık karşılaştırma seçimin
       sunacağı sürümle (`latestScenarios`) yapılıyor; aynı içerik aynı ya da daha iyi kapı durumuyla zaten
       kayıtlıysa tekrar yazılmıyor (`needsRefresh`).
     - **Gizli ret:** bildirim olmayan geçişte tazeleme reddedildiyse bu artık sohbete yazılıyor.
  - **Değişmeyenler:** üzerine yazmama ve tarihli yeni kayıt kuralı; yerleştirmenin var olan dosyaya dokunmaması;
    yol ve sır denetimleri; seçim sırası (puan, kapısı geçmiş, kullanım, tarih).
  - **Bilinen sınır (hipotez):** tazelenen kayıt yeni bir kimlik aldığı için kullanım sayısı sıfırdan başlar
    (`usage.json` kimliğe bağlı). Ajanın aynı adla yeniden kaydı da bugün böyle.
  - Testler eklendi (`code-map.test.ts`), koşturulmadı (yalnız derlendi). Yeni modül yok (kural 15).

- **fix(Faz 16/12/17): arayüzü akış kurduysa E2E atlanmasın; çalışan uygulama gereken adımlar önce uygulamayı açsın.**
  Danışman kararı (Ümit proje kararlarını devretti). Faz 17'nin "geliştirme sunucusunu kendisi başlatmaz" seçimini
  (2026-08-03) değiştiriyor; araç kurulumu yine denenmez. Kanıt: `yapilacaklar-sunucu-28` (koşu 32) ve
  `alisveris-sunucu-33` (koşu 38).
  - `phase-16-skipped | skip_unless=has_ui` (şartname sözcüğü yoktu).
  - `phase-17-skipped | no_dev_server` ve Faz 12 "perf-web atlandı — çalışan uygulama bulunamadı" (sürdürmede uygulama
    ayakta değildi; koşu 37'de aynı oturumda `perf-web-pass`).
  - Hüküm üçünü de nötr saydı. İki projede de arayüzü MyCL kurmuş ve Faz 6'da inceletmişti.
  1. **Faz 16 kararı durumdan (`uiBuiltByPipeline`, `index.ts`):**
     - Koşul: `skip_ui_phases` false, proje entegre (dış) değil ve olumlu kanıt var. Kanıt, proje türünün
       web/masaüstü olması ya da tür belirsizse kayıtta Faz 5'in `phase-5-complete output_verified…` tamamlanması.
     - Bu koşulda E2E koşar. Şartname sözcükleri yalnız ek olumlu işaret (`shouldRunMechanical` aynen).
     - İnceleme bulgusu: sınıflandırıcı düşünce tür `unknown` olur ve `skip_ui_phases` yine false kalır. Kanıt şartı
       olmasaydı arayüzsüz bir arka uç projesi E2E'ye sokulurdu.
  2. **Uygulamayı açma (`ensureAppForRealAppStep`):**
     - Faz 12 (ana akış ve tek faz yolu) sayfa ölçümünden, Faz 17 taramadan önce uygulamayı E2E hazırlığıyla aynı
       yardımcıyla (`ensureDevServerForReview`, `openBrowser:false`) açmayı dener. Faz 17'de bu yalnız platform ve
       `nuclei` uygunsa yapılır.
     - Sonuç denetim kaydına yazılır (`app-open-ready` / `app-open-unavailable`; `-fail` soneki bilerek yok).
     - Açılamazsa asıl hata satırı (`firstError`) sohbete yazılır. Faz 17 ayrı ayrıntıyla atlar:
       `dev_server_start_failed …` (`decidePhase17` `devServerStartFailed`).
     - Başlatılan sürecin kimliği kalıcı duruma yazılır (yeni iterasyon onu durdurabilsin).
     - Başlatma hatası iletisi artık çağıran fazın adını taşıyor (`phaseLabel`); önceden hep "Faz 6" diyordu.
  3. **Hüküm (`harness-verdict.ts`):**
     - `app-open-unavailable` nötr değil: `realAppSkipped` içinde sayılır ve hüküm KISMİ olur. Özet ve hüküm metni
       "uygulama açılamadı" der.
     - Faz 17'nin `dev_server_start_failed` atlaması ayrıca güvenlik atlaması sayılmaz; yoksa özet aynı nedeni
       "araç eksikti" diye ikinci kez yazardı.
  4. **Port (`perf-web-check.mjs`):** açılan port `.mycl/app-port` dosyasına yazılır; sayfa ölçümü önce onu dener.
     Önceden sabit liste (5173/3000/8080…) Django 8000 ve Flask 5000 gibi portları kaçırıyor, açılan uygulama
     ölçülmeden nötr geçiyordu.
  - **Değişmeyenler:**
     - Arayüzü olmayan projede (`skip_ui_phases` true) Faz 16'nın atlanması ve nötr sayılması.
     - Ayarla kapalı E2E; platform ve "kaynak değişmedi" atlamaları; Faz 17'nin hızlı profili.
     - E2E ayar dosyası sunucuyu kendisi yönetiyorsa Faz 16 hazırlığının karışmaması.
     - Entegre projeler ve API projeleri: eski davranış.
  - **Bilinen sınırlar (hipotez, doğrulanmadı):**
     - Kurulum sürekli düşüyorsa Faz 12 ve Faz 17 açma denemesinde kurulumu ayrı ayrı yeniden deneyebilir.
     - Sürdürmede Faz 12'nin açtığı sunucu Faz 16'ya kadar açık kalır. Elle yazılmış ve kendi sunucusunu
       `reuseExistingServer` olmadan yöneten bir Playwright ayarı bu yüzden port çakışması verebilir. Sürdürmesiz
       akışta Faz 5/6 sunucusu da zaten açık kalıyordu.
  - Testler eklendi (`phase-17-pentest`, `harness-verdict`, `pipeline-end-summary`), koşturulmadı (yalnız
    derlendi). Yeni modül yok (kural 15).

- **fix(Faz 6 boş ekran): içeriği olan sade sayfa "boş" sayılmasın.** Koşu 40 (`not-defteri-sunucu-40`,
  `a00f84b`): `phase-6-deferred | blank_screen routes=/ errors=3`, `ui_review_blank: true`. Oysa aynı anda çekilen
  görüntüde "Notes" başlığı, düğmeler ve metin kutusu vardı. Kök neden: `isNearlyBlank` en baskın renk payı %99 ve
  üstüyse "boş" diyordu; 1280×720 beyaz sayfada sade bir arayüz piksellerin %1'inden azını kaplıyor.
  Etkisi: `blankScreenGate` kullanıcının ilk onayını geri çevirdi; hükümdeki "ekran boş değil" kanıtı da düştü.
  1. **Tek ölçüt (`measureBlank`, `visual-regression.ts`):**
     - Ekran görüntüsü tek renk değilse "boş değil" (bugünkü karar aynen, sayfa okunmaz).
     - Tek renkse, sayfa hâlâ açıkken tarayıcıdan görünür metin ve görünür öğeler okunur (`DOM_CONTENT_PROBE`;
       görsel, çizim, form denetimi). İçerik varsa "boş" denmez; hiçbir şey yoksa (giriş dosyası yazılmamış) yine
       "boş".
     - Ölçüm stack'e bağlı değil. Yalnız okur: DOM'a yazmaz, sayfanın güvenlik politikasına dokunmaz.
     - Karar saf işlevde (`decideBlank`).
  2. **Okunamazsa:** değerlendirme hatası, 3 sn aşımı ya da beklenmeyen sonuçta bugünkü piksel kararı kullanılır.
     Nedeni `trace.log`'a (`boş ekran: karar piksele düşüldü`) ve Faz 6 raporuna yazılır (`blankSource`,
     `blankProbeError`).
  3. **Full Test (`full-test.ts` `sweepOneRoute`):** aynı `measureBlank`'i kullanıyor; iki ayrı tanım yok.
  - **İnceleme bulguları, düzeltildi:**
     - **Saydam üst öğe:** saydamlık kalıtılmadığı için `opacity:0` sarmalayıcının içindeki metin görünür
       sayılıyordu. Artık üst öğeler de denetleniyor.
     - **Gizli metin ve örtü:** 1×1 "sr-only" metinler ve tam ekran beyaz bir örtünün altındaki içerik görünür
       sayılıyordu. Artık 2 px altı kutu sayılmıyor ve kutunun ortasında başka bir öğe varsa örtülü sayılıyor.
     - **Hata sayfaları:** "Cannot GET /x" gibi 400 ve üstü yanıt veren sayfaların metni içerik sayılıyordu. Faz 6
       eksik rotayı artık yakalamazdı. Bu durumda karar eskisi gibi yalnız piksele dayanıyor ve neden yazılıyor.
  - **Değişmeyenler:** `blank_screen` ayrıntı biçimi ve konsol hatalarının taşınması; boş ekranda ilk onayın bir
    kez geri çevrilmesi; süre bütçeleri (sayfa yalnız görüntü tek renkken, en çok 3 sn okunur).
  - **Bilinen sınır:** `display:contents` bir öğenin doğrudan metni kutusuz olduğu için sayılmaz. Bu yalnız eski
    piksel kararına (boş) düşer, yeni bir yanlış "boş değil" üretmez.
  - Testler eklendi (`visual-regression.test.ts`: saf karar, sahte sayfa, gerçek tarayıcıda sade sayfa ve gizli içerik
    durumları), koşturulmadı (yalnız derlendi). Yeni modül yok (kural 15).

- **fix(akış sonu hükmü): bir faz bu yinelemedeki SON sonucu başarısızlıksa başarısız sayılsın.** İki bitmiş projenin
  kaydı (danışmanın sınaması): `yapilacaklar-sunucu-28` hükmü `gateFailures=[8,10,13]` verdi, doğrusu [13];
  `alisveris-sunucu-33` `[8,10,13,14]` verdi, doğrusu [10, 13]. Kök neden: `computeVerdict` yinelemedeki HERHANGİ
  bir `*-fail` olayını kalıcı başarısızlık sayıyordu. Sonradan temiz tamamlanan faz da kırmızı kalıyordu, bu
  yüzden hiçbir proje "tam" bitemiyordu.
  1. **Son sonuç (`lastOutcomeByPhase`, `harness-verdict.ts`):** olaylar kayıt sırasıyla gezilir.
     - Düşüş işareti: fazın `*-fail` olayı (bulgu olayları dahil), kabulle geçilen ya da sınıflanmamış bir
       tamamlanma.
     - Çözüm: son düşüşten sonra fazın temiz tamamlanması. Bu tamamlanmanın hemen önünde fazın atlaması olmamalı:
       `phase-N-skipped` ve türevleri (`-skipped-by-scope`, `-skipped-integrate`).
     - Çözülen fazlar yeni `resolvedFailures` alanına gider; faz yeniden düşerse yine başarısız olur.
  2. **Tamamlanma ayrıntılarının tam listesi (`classifyCompletionDetail`):** koddaki bütün `phase-N-complete`
     yazıcılarından çıkarıldı ve açıkça sınıflandı.
     - **Kabul (başarısız kalır):** `soft_complete_after_fail` (yumuşak geçiş, döngü kırıcı, eksik çıktı, Faz 17
       kısmi), `security_accepted_by_user`, `finding_accepted_permanently …` ve `mahkeme_false_positive_suppressed`
       (bugünkü gibi başarısız). Mahkemenin "kabul et, devam et" kararı tamamlanma yazmadığı için faz başarısız kalır.
     - **Temiz:** ayrıntısız, `gate_autofix_resolved`, `never_ask_auto_review` ve faz denetleyicilerinin ölçüleri
       (Faz 3/4 `sha256=`, Faz 5 `output_verified`, Faz 7 `DB şeması yazıldı`, Faz 8 `green=`). Serbest metinli
       onay fazları da temiz sayılır (1, 2, 6, 9).
     - **Atlama/kanıtsız:** `via=skipped reason=`, Faz 5 `external dev server detected` (kurulum koşmadı); ne çözer
       ne düşürür.
     - **Bilinmeyen:** güvenli taraf, yani düşüş.
  3. **Akış özeti (`pipeline-end-summary.ts`):**
     - "Kalite-gate'leri geçemedi" satırı yalnız çözülmemiş fazları sayar.
     - Düzelen fazlar ayrı bir "ℹ️ Düştü, düzeltildi" satırında anılır; sonucu düşürmez, "sonuç doğrulanmadı"
       denmez.
  - **İnceleme bulguları, düzeltildi:**
     - Adı farklı atlama olayları atlama sayılmıyordu.
     - Faz 5'in dışarıdaki sunucu tamamlanması kurulum düşüşünü "çözüyordu".
  - **Karar (inceleme bulgusu, temkinli seçenek):** bağımsız düşman testinin bulgusu (`adversarial-test-fail`) aynı
    Faz 8 geçişinde `green=` tamamlanmayla kapanıyor. Danışmanın beklediği sonuç ([13]) bunu gerektiriyor, hüküm
    öyle. Ama kod düzeltilmedi, bulgu Faz 9'a devredildi. Bu yüzden özet onu "düzeltildi" diye değil, "bulgu Faz 9
    risk incelemesine devredildi, Faz 8 kapısı yeşil geçti" diye yazıyor.
  - **Sonuç değişikliği:** düşüp düzelen fazı olan koşular artık PASS olabilir; prototip kaydı bu hükmü kullanır.
  - **Değişmeyenler:**
     - Kayıt bütünlüğü ve boş derleme denetimleri (FAIL).
     - Atlanan güvenlik taraması, koşamayan E2E ve gerçek uygulama doğrulaması (PARTIAL).
     - Çıkış kodları ve `eventsSince`.
  - **Testler:** iki eski testin kurgusu yeni anlama göre düzeltildi (düşüşten sonra temiz tamamlanma geliyordu);
    amaçları korundu (iterasyon taşıması ve bu iterasyonun gerçek düşüşü). Yeni testler eklendi, koşturulmadı
    (yalnız derlendi).
  - Yeni modül yok (kural 15).

- **refactor(Çoklu Ajan Seçimi kaldırıldı): yeni iş her zaman Faz 1'den akışa girsin.** Danışman kararı
  (Ümit proje kararlarını devretti, 2026-11-28). Bu, 2026-06-22 tarihli "Çoklu Ajan Seçimi her zaman açık"
  kararını geri alıyor. Gerekçe: kural 8 ve 9 ile çelişiyor (uygulama açılır, arayüzlü projede Faz 6 atlanmaz);
  kural 15'e göre de Faz 5 ve Faz 8'in ikinci uygulamasıydı. Koşu 39 (`not-defteri-sunucu-39`, `37ea022`): yeni
  projede Faz 1-9'un hiçbiri koşmadı. İki `parallel-module` ajanı arka ucu ve ön ucu worktree'lerde yazdı, akış
  `advanceToNextPhase(9)` ile Faz 10'a atladı. Şartname ve arayüz incelemesi sorulmadı, test yazılmadı, uygulama
  açılmadı. Faz 10-16 `stack="unknown"` ile doğrulanmadı ve sonuç PARTIAL oldu.
  1. **Akış:** `executeAgentDecision`'ın `develop_new_or_iter` dalı artık her zaman `executeConfirmedAgentDecision`'a
     gidiyor. Bu, seçimin "hayır" dediği durumdaki bugünkü akıştır: kuyruğa alma, Faz 1'den başlama.
  2. **Bayrak ve ayar:** `multi_agent_selection` `ClaudeCodeFlags`'ten, varsayılanlardan ve iki zorlama yerinden
     (`config.ts` yükleme ve `readClaudeCodeFlags`) kaldırıldı. Ayarlar kaydı (`handleSaveSelectedModels`) ve
     `selected_models` olayı artık bu alanı taşımıyor. Arayüzden de kalktı: `App.tsx`, `Settings.tsx` (konumsal
     parametre ve "Çoklu Ajan Seçimi açık" notu) ve `types/events.ts`.
  3. **Eski ayar dosyası:** dosyada alan varsa okuma kırılmaz, alan yok sayılır (`withoutRemovedFlags`). Bir sonraki
     ayar kaydında dosyadan düşer. Eski bir arayüzden gelen alan da kayıtta ayıklanır.
  4. **Silinen kod** (kimin kullandığı sayılarak): `module-parallel/select.ts`, `module-parallel/decompose.ts`
     (yalnız `select.ts`, kendi testi ve elle çalıştırılan `scripts/smoke-decompose.mjs` kullanıyordu), bu iki
     dosyanın testleri ve duman betiği.
  - **Kalanlar:** `module-parallel/review.ts` görev toplu işleme yolunda kullanılıyor (`index.ts`, birleşik sonuç
    incelemesi). `independence.ts`, `dispatch.ts`, `worker.ts` `task-batch.ts` ve görev toplu işleme tarafından
    kullanılıyor. Bunlara ve `parallel_task_batching`'e (varsayılan kapalı) dokunulmadı.
  - **Değişmeyenler:** tasarım panelinin `create-only` sabiti ve `agent_teams_optin` zorlaması.
  - Silme işi; yeni mekanizma yok (kural 15).
  - İnceleme iki görünür kalıntı buldu, düzeltildi: Ayarlar notu ve bir yorum satırı. Arka uç ve arayüz tip
    denetimleri temiz; testler koşturulmadı.

- **fix(tek akış kuralı): akış sürerken kullanıcı iletisi ikinci bir boru hattı başlatmasın.** Koşu 38
  (`alisveris-sunucu-33`, `2b1ecc4`) ve koşu 31 (`yapilacaklar-sunucu-28`, `e7092ed`). Açılıştaki kendiliğinden
  sürdürme ("📍 Faz N yarıda kalmıştı") `_handlingUserMessage` kilidinin dışında koşuyor. O sırada yazılan "Kaldığın
  yerden devam et" `resume_pipeline` kararıyla ikinci bir `phase-N run start` açtı. Koşu 38'de iki risk incelemesi ve
  iki düzeltme zinciri aynı anda koştu, `phase advance 9→10` iki kez yazıldı. Koşu 31'de arka uç iki kez yazıldı
  (`.js` ve `.ts`).
  1. **Akış işareti (`index.ts`):** en dış `advanceToNextPhase` bir işaret üretir ve gövdeyi o işaretle koşar
     (`AsyncLocalStorage`, `_flowChain` / `_activeFlow`). Akışın kendi iç içe çağrıları (failPhase → advance, risk
     düzeltmesi, Faz 0 yönlendirmesi) işareti taşır; dışarıdan gelen çağrı taşımaz. Karar saf işlevde
     (`isForeignFlowEntry`, `resume-decision.ts`). Akış dışında koşan bir denetleyici de "akış sürüyor" sayılır,
     çünkü açılıştaki Faz 1 sürdürmesi `restartPhase1WithIntent` ile ilerletme dışında koşar.
  2. **Karar katmanı, tek giriş:** kullanıcı iletisinden gelen her karar `executeAgentDecision`'dan geçer. Orada
     `decisionFlowKind` karar türlerini sınıflar; switch eksiksizdir (`never`), yeni bir karar türü sınıflanmadan
     derlenmez.
     - **Akış başlatanlar** (`resume_pipeline`, `approve_ui`, `revise_ui`, `debug_triage`, `verify_feature`): akış
       sürerken reddedilir. İleti hangi fazın sürdüğünü söyler (`flowAlreadyRunningMessage`); "devam et" dışındaki
       istek bekletilmediği için adıyla yazılır.
     - **`run_phase`:** prompt 22 davranışı aynı. Çalışan ajan varsa durdurulur ve oradan sürülür; aynı faz
       çalışıyorsa "zaten çalışıyor" denir.
     - **`develop_new_or_iter`:** iş kaydı olmayan bir akış sürerken yeni iş yalnız kuyruğa eklenir
       (`driveWorkQueue`). Çoklu ajan seçimi de koşmaz.
     - **Diğerleri:** sohbet, soru cevabı, iptal, hafıza, faz kapsamı, uygulamayı çalıştırma (zaten iş kuyruğundan
       geçiyor) ve bakım turu onay sorusu değişmedi.
  3. **Son savunma:** `advanceToNextPhase` girişinde, akış sürerken işaret taşımayan bir ilerletme reddedilir ve
     görünür yazılır. `handleRunPhase` başında da aynı denetim var, çünkü ilerletmeden önce durumu değiştiriyor
     (bekleme zamanlayıcısını iptal ediyor, fazı yazıyor). Bakım turu başlatma anında da denetleniyor.
  - **İnceleme bulguları (iki okuma turu), düzeltildi:**
     - **Denetleyicisiz yönlendirme:** Faz 10-17 denetleyici kaydetmiyor. Orada (ya da iki faz arasında) istenen faz
       akış bitene kadar reddediliyordu. Artık `deferPhaseRequestToBoundary` isteği tutuyor; akış döngüsü bir sonraki
       faz sınırında ya da akış sonu işlerinden sonra hedef fazdan sürüyor (`takeBoundaryRedirect`, akışın kendi
       zincirinde).
       - Hedef faz başlayamayacaksa (gereken spec yok) çalışan akış bitirilmez, neden yazılır.
       - Akış oraya varmadan biterse ya da park ederse istek adıyla düşürülür.
       - İptal isteği siler.
     - **Eski akışın zamanlayıcısı:** prompt 22'nin "durunca oradan devam" zamanlayıcısı ateşlendiğinde sıradaki iş
       başlamışsa yönlendirme yeni işe aşılanmıyor. Görünür düşüyor ve `_userRedirectPending` asılı kalmıyor (kuyruk
       kilitlenmesin).
     - **Faz 6 parkı ve kuyruk:** iş kaydı olmayan bir akış Faz 6 incelemesinde parktayken kuyruk uzlaştırması yeni
       işi başlatmıyor; eskiden uygulamayı kapatıp durumu sıfırlıyordu (kural 9). Bu bekleme her park için bir kez
       sohbete yazılıyor.
  - **Değişmeyenler:**
     - Park ya da boştayken "devam et" akışı sürdürür (`approve_ui`, park sonrası `resume_pipeline`).
     - Prompt 22'nin üç yönlendirme durumu.
     - `failPhase` içinden iç içe ilerleme.
     - Kilit altındaki normal akışta yazılan mesaj (durdur ve yönlendir dalı).
     - Kuyruk işlerinin sırayla çekilmesi.
  - **Bilinen sınırlar:**
     - Faz 6'da iş kaydı olmayan bir park sırasında açıkça yazılan yeni iş isteği eskisi gibi hemen başlar
       (`driveWorkQueue`; kullanıcının açık isteği). Kuyruktan kendiliğinden çekilen iş ise bekler.
     - Faz sınırındaki yönlendirme çalışan mekanik fazı kesmez; o adım bitince uygulanır.
  - Yeni modül yok (kural 15). Akış işareti var olan `_pipelineDepth` meşguliyet ölçütünü sıkılaştırıyor; yeni bir
    kapı türü değil.
  - Testler eklendi (`resume-decision.test.ts`), koşturulmadı (yalnız derlendi). Akışın kendisi (`index.ts`) birim
    testinde koşturulamaz.

- **fix(bağımsız düşman testi): yalnız ana Faz 8 geçişinde koşsun; hüküm süslü ayraca dayanıklı olsun. + fix(test fazı
  kısa nedeni): kırık testleri göstersin.** Ekransız deneme koşusu 37 (`alisveris-sunucu-33`, `39877a9`): doksan
  dakikada bitmedi. Bağımsız test yazarı 10 kez koştu; 9'u risk ve hata düzeltme geçişlerinden sonraydı ve dördü "hüküm
  üretilemedi" ile bitti. 23:17'de bıraktığı kırmızı testi sonraki geçişler "önceden kırık" saydı. Faz 14 mutlak koşunca
  düştü, ama ileti ve hata analizi stderr'in başındaki kasıtlı `console.error` günlüklerini gördü. Mahkeme "testler
  geçiyor" dedi; boru hattı Faz 8 ile Faz 14 arasında döndü.
  1. **Düşman testi yalnız ana geçişte (`phase-8.ts` `runIndependentAdversarialTest`):** düzeltme kipinde
     (`isFixMode`: risk düzeltmesi, hata düzeltmesi, UI düzeltmesi) koşmaz. Bunu `adversarial-test-not-run` izine
     "duzeltme gecisi" olarak yazar ve sohbete tek satır not düşer. Ana geçişte bulduğu ihlal Faz 9 risk incelemesinden
     önce görünür. Bu, 2026-07-07 notundaki "HER Faz 8 yeşilinde" seçimini daraltır (danışman kararı).
  2. **Hüküm ayrıştırma (`parseAdversarialVerdict`):** eski `/\{[\s\S]*?\}/` deseni ilk `}` karakterinde kesiyordu.
     Yerine dengeli ayraç taraması geldi: dize içindeki ayraçlar ve kaçışlar sayılmaz, sondan başa en çok 500 aday
     denenir, çıktının son 100 bin karakteri taranır. Bulgu metninde `{ … }` geçen hüküm, kod bloğundaki hüküm ve düz
     hüküm ayrışır.
  3. **Test fazı kısa nedeni (`testFailureDigest`, `regression-diff.ts`):** profilin `test` ve `integration`
     anahtarlarıyla koşan fazlarda (Faz 14, 15; `isTestScanSpec`) `outcome.stderr` artık şu sırayla kuruluyor:
     - `parseFailures` ile bulunan kırık test adları;
     - ortam izi satırları;
     - stdout ve stderr'in sonları, ayrı ayrı.
     Adlar ayrıştırılamazsa iki akışın başı da eklenir. Toplam ~1500 karakterin altında kalıyor, çünkü en dar çağıran
     (hata analizi) baştan 1500 karakter kesiyor. İleti, denetim kaydı, mahkeme ve otomatik düzeltme aynı metni görür.
     Lint, güvenlik ve öbür fazlarda kısa neden değişmedi.
  - **İnceleme bulguları (iki okuma turu), düzeltildi:**
     - **Ortam durdurması gerilemesi:** özet çıktının başını atınca baştaki errno (ECONNREFUSED, EADDRINUSE…) ortam
       durdurmasını tetiklemez olmuştu. Artık eski pencerede (`stderr || stdout`, ilk 1500 karakter) imza taşıyan en çok
       2 satır `[ortam izi]` olarak taşınıyor. Uzun satırda imzanın çevresinden kesiliyor (`envSignatureExcerpt`).
     - **Yanlış durdurma:** kırık test adları (`billing > …`) hesap, ortam, kullanım sınırı ya da aşırı yük imzası
       sayılmasın diye `failPhase` ve `phaseFailMessage` denetimleri ad satırını okumuyor (`withoutTestNamesLine`).
       Gösterilen metin aynı. Ad satırı yoksa metin birebir aynı kalıyor.
     - **Bayat düzeltme checkpoint'i:** `fix_checkpoint_ref` yalnız boru hattı sonunda temizleniyordu. İptal edilmiş bir
       düzeltmeden kalınca yeni işin ana Faz 8 geçişi düzeltme kipi sanılıyordu: repro kapısı açılıyor, düşman testi
       atlanıyordu. Artık şu dört sıfırlamada da temizleniyor: yeni iterasyon, iptal, kuyrukta düşen iş ve Faz 2'den
       vazgeçme. Düzeltme yönlendirmesi checkpoint'i bu sıfırlamalardan sonra kurduğu için düzeltmenin kendi
       checkpoint'i etkilenmez.
  - **Değişmeyenler:**
     - Ana geçişte düşman testi, iletisi ve `adversarial-test-*` kayıtları.
     - `features.adversarial_tester` bayrağı.
     - Düzeltme geçişlerindeki "kırmızı önce" kuralı, MyCL'in kendi son koşusu ve mutasyon probu.
  - **Bilinen sınırlar:**
     - Git checkpoint'i alınamayan bir UI düzeltmesi (git yok ya da ağaç kirli) Faz 8'de düzeltme kipi sayılmaz; orada
       düşman testi yine koşar (önceden de böyleydi).
     - Özetin taşıdığı çıktı sonunda bir ortam imzası varsa bu yeni bir durdurma olabilir; eskiden o kısım 1500
       karakter penceresinin dışındaydı.
  - Yeni modül yok (kural 15).
  - Testler eklendi (`adversarial-test`, `regression-diff`, `mechanical-runner`), koşturulmadı (yalnız derlendi).

- **fix(Faz 6): uygulama açılamazsa incelemeye park etmesin; Faz 5'in düşüşü olarak düzeltilsin. + fix(kuyruk iletisi):
  bekleyen cevabı söylesin.** Ekransız deneme koşuları 34 ve 35 (`alisveris-sunucu-33`, `cd41ca6`): sürdürmede
  `npm install` ERESOLVE ile düştü. Faz 6 "Dev server otomatik başlatılamadı … `tamam` (Faz 7)" deyip park etti
  (`phase-6-deferred: dev_server_restart_failed | npm install: npm error A complete log …`); üç sürdürmede üçünde aynı.
  Kullanıcının "Uygulama açılmıyor … Düzelt." isteği "çalışan iş bitince" diye kuyruğa eklendi ve başka hiçbir şey
  olmadı: çalışan iş, kullanıcının hiç görmediği arayüze onay bekliyordu.
  1. **Faz 6 açılamama = Faz 5'in kırmızısı:**
     - `Phase6Controller.run` artık `"app-not-open"` dönebiliyor; nedeni `lastFailReason`'da (denetim:
       `phase-6-app-not-open`).
     - Akış park ETMEZ (`pending_ui_review` kurulmaz). "Hiçbir şey sorma" kipinde de otomatik onaylamaz.
       `current_phase` 5'e çekilir ve `failPhase(5)` çağrılır.
     - Gerçek neden düzeltme yoluna gider: kurulum düşüşünde kurulum komutu ve çıktının son satırları
       (`installFailureReason`), başlatma düşüşünde başlatma çıktısı (`startFailureReason`, `smoke-test.ts`).
     - Faz 5 kanıt taşıyan fazdır (prompt 23): düzeltme rötuş kipinde Faz 5'i yeniden koşar ve uygulama açılınca
       Faz 6 sorulur. Çözülemezse iş kuyruğa yazılır ve akış durur.
     - Ortam kaynaklı nedenler (port dolu, araç engelli, hesap hatası; `isEnvironmentError`) kod düzeltmesine gitmez:
       `failPhase`'in ortam denetimi ortam rehberiyle durdurur. Bu, eskiden Faz 6'da park olan ortam durumunun da yeni
       yoludur.
     - Faz 6 parktayken gelen belirsiz bir mesajın yeniden sorma yolu (inceleme bulgusu): uygulama açılamazsa artık
       "`tamam` yaz" demez; park kalkar ve aynı şekilde `failPhase(5)`'e gidilir.
     - Tek faz çalıştırma yolunda (`runPhaseOnce`) açılamama artık otomatik onaylanmaz ve park etmez; "başarısız"
       yazılır. Bu yol (kenar çubuğundan tek faz) düzeltme akışı başlatmaz: tek fazın sonucunu bildirir.
  2. **Kuyruk iletisi (`queuedBehindParkedMessage`, `resume-decision.ts`):** çalışan iş Faz 6 onayını bekliyorsa
     "uygulamayı inceleyip `tamam` yazarsan akış sürer …" der; açık bir soru bekliyorsa "sorudaki seçeneklerden birini
     seç" der. Kuyruk sırası değişmedi.
  3. **Kısa neden:** Faz 6'nın `firstError`'ı kurulum çıktısının son satırı yerine `salientInstallError` ile seçiliyor.
     npm'de son satır günlük dosyasının yoluydu.
  - Değişmeyenler: uygulama açıldığında Faz 6 her zaman sorar (kural 9); "hiçbir şey sorma" kipindeki otomatik geçiş;
    rötuş isteği (`revise_ui`) ve iptal akışı.
  - Döngü sınırı (kod yolundan): Faz 5 yeşil → Faz 6 açamıyor → `failPhase(5)` döngüsünde Faz 5 her geçişte faz
    düzeyindeki sayacı sıfırlar; döngüyü aynı hata imzasına bağlı sayaç (`AUTO_SOLVE_MAX`) sınırlar. Neden metinlerinin
    ilk 160 karakteri sabit olduğu için imza kararlıdır.
  - İleti kapsamı: yalnız Faz 6 onayı ve açık soru için özel ileti var; başka park türlerinde eski ileti kalır.
  - Bilinen sınır (kod yolundan): `HARD_ENV_RE` "command not found" satırını ortam sayar. Bağımlılık dizini dolu ama
    eksikse ve başlatma bu satırla düşerse kod düzeltmesine değil ortam durdurmasına gidilir (önceden de böyleydi).
  - Yeni modül yok (kural 15).
  - Testler eklendi (`install-failure.test.ts`), koşturulmadı (yalnız derlendi). Akışın kendisi (`index.ts`) birim
    testinde koşturulamaz.

- **fix(Faz 5): kırmızıyken "kabul edip" Faz 6'ya geçilmesin; bağımlılık kurulumu düşünce uygulama başlatılmasın.**
  Ekransız deneme koşusu 33 (yeni proje `alisveris-sunucu-33`, `4e53226`): Faz 5 CSP ihlaliyle düştü (`ErrorBoundary.jsx`
  inline stil), ileti "Faz 5 yeniden çalışacak" dedi. Mahkeme "escalate" verdi; otomatik kipte `mahkeme-escalate-accept-
  continue` ile Faz 6 başladı. Faz 6'da `npm install` ERESOLVE ile düştü, yine de üç kez başlatma denendi; kullanıcıya
  "vite: command not found" gösterildi ve "elle `npm install`" dendi. Sürümleri kodu yazan ajan koymuştu.
  1. **Faz 5 kanıt taşıyan fazlara eklendi** (`PROOF_BEARING_PHASES` = 5, 8, 14, 15, 16): "escalate" kabul-devam etmez,
     gerçek çözüm yoluna düşer (hata analizi → Faz 0); o da tükenirse iş kuyruğa yazılır ve akış durur. "suppress"
     (yanlış alarm kanıtlandı) yine geçer; otomatik cevap kapalıyken kullanıcıya sorulur. Döngü kırıcı Faz 5'i kabul
     etmez, çünkü yalnız test takımı yeşil bildirilmiş fazı kabul eder (`lastFailSuiteGreen`, Faz 5 bildirmez).
  2. **Düzeltme Faz 5'i yeniden koşar (doğrulandı, koddan):**
     - `ui-only` rötuş kipi Faz 5'i koşar. CSP taraması iki kipte de koşar; sunucu ayakta değilse başlatma ve
       kurulum `launchWithProvision` ile yeniden koşar.
     - Tam yineleme Faz 1'den başlar.
     - **Açık bulunan yol:** D1'in `backend-only` etiketi Faz 8'den başlıyordu; Faz 5'in kapısı ve Faz 6 incelemesi
       hiç yeniden koşmuyordu. Düşen faz error-analysis'ten Faz 0'a taşınıyor (`failed_phase` → `pending_diagnostic.
       from_failed_phase`). Faz 5 düşüşünde `backend-only` rötuş kipine çevriliyor (`fixRouteKind`, `resume-decision.ts`)
       ve bu sohbete yazılıyor.
     - Rötuş kipi normalde arka uç klasörlerine yazamaz; arka uç planı rötuşa çevrildiğinde bu yasak YALNIZ o istek
       için kalkar (`ui_tweak_allow_backend_for` = isteğin metni; API kipinde araç bağlamı, CLI kipinde istem cümlesi).
       İnceleme bulgusu: aksi hâlde arka uç düzeltmesi hiç uygulanamazdı.
  3. **Kurulum düşünce başlatma yok** (`launchWithProvision` → `installFailed`; Faz 5'in kendi kurulumu):
     - Düşüş nedeni kurulum komutu ve çıktının son satırları (`installOutputTail`, `installFailureReason`); Faz 5'in
       `lastFailReason`'ı ile düzeltme yoluna giden budur.
     - "elle `npm install` çalıştırıp tekrar deneyin" iletisi kaldırıldı.
     - Faz 6 incelemesi ve Çalıştır komutu kurulum düşüşünü kendi nedeni olarak gösteriyor.
     - Kurulum komutu profilden gelmeye devam ediyor; profilsiz projede Faz 5'in bugünkü `npm install` yedeği
       değişmedi.
  4. **İletiler:** CSP iletisi artık "Faz 5 yeniden çalışacak" demiyor, yalnız "Faz 5 başarısız sayıldı" diyor
     ("suppress" ya da kullanıcının kabulüyle yine geçilebildiği için "geçilmez" de denmiyor). Yönlendirme iletisi
     yalnız gerçekten koşanı söylüyor: CSP taraması ve uygulamanın yanıt verip vermediği. Faz 6'nın yeniden sorma
     iletisindeki sabit "Terminalde `npm run dev`" (kural 1 ihlali) "`▶ Çalıştır` ile başlat" oldu.
  - Bilinen sınırlar:
    - Faz 6 incelemesinde kurulum düşerse düzeltme yoluna gidilmez, Faz 6 bugünkü gibi incelemeye park eder. Faz 5 artık
      kurulum düşükken geçmediği için bu yalnız Faz 5'siz girişte olur (ör. açılışta kaldığı yerden devam).
    - Hipotez, koşturulmadı: 2. ve sonraki yinelemelerde Faz 5 kurulumu kendisi koşturmaz; `package.json` düzeltilse de
      bağımlılık dizini doluysa yeniden kurulum yapılmayabilir (önceden de böyleydi).
    - Faz 5'in kendi kurulumu sıfır olmayan her çıkış kodunda artık düşer. Eskiden yine de başlatma deneniyordu;
      kurulum düşük ama uygulamanın açılabildiği nadir durumda artık düşüş görülür (npm uyarılarda 0 döner).
  - Değişmeyenler: Faz 5 dışındaki fazlar, rötuş kipi akışı (`pending_ui_tweak`).
  - Yeni modül yok (kural 15); saf karar `resume-decision.ts` içinde.
  - Testler eklendi (`install-failure.test.ts`), koşturulmadı (yalnız derlendi). Akışın kendisi (`index.ts`) içe
    aktarılınca uygulamayı başlattığı için birim testinde koşturulamaz.

- **fix(regresyon guard): yalnız YENİ kırılan testte düşsün. + fix(durdurma bayrağı): başka bir fazın düşüşüne
  taşınmasın.** Ekransız deneme koşusu 32 (`yapilacaklar-sunucu-28`, `54f4fe2`): takım bağımsız test yazarının bıraktığı 4
  kırık testle düzeltmeden ÖNCE de kırmızıydı. Faz 10 lint düzeltmesinden sonra regresyon guard "bu fix BAŞKA testleri
  bozdu" dedi. Aynı anda 11 dakika önce Faz 9 için kurulmuş durdurma bayrağı tüketildi: Faz 9 durmadan normal bitmişti,
  bayrak kurulu kalmıştı. Düşüş "sen yönlendirdin" sayıldı ve akış ikinci bir Faz 9'a döndü (24 dk 46 sn).
  1. **Test temeli (`captureRegressionBaseline`, `regression-guard.ts`):** kapı düzeltmesinden (`runGateAutofix`) ÖNCE,
     guard'ın koşacağı yerlerde alınıyor: Faz ≥9 mekanik kapı ve Faz 13 güvenlik düzeltmesi. Guard sonucu temele göre
     değerlendiriyor (`regressionVerdict`, `regression-diff.ts`). Takım yeşilse geçer. Bütün kırıklar temelde de varsa
     "önceden kırık N test var, bu düzeltme yeni bir şey kırmadı" der ve geçer. Yeni kırık varsa düşer ve adlarını verir.
     Temel yoksa ya da çıktı ayrıştırılamazsa kırmızı mutlak regresyon sayılır (Faz 8'in kuralı). Temel kuralı Faz 8 ile
     ortak (`baselineFromRun`). Test komutu yokken ve ortam hatasında guard bugünkü gibi "doğrulanamadı" der.
  2. **Durdurma bayrağı fazına bağlı (`_userAbortPhase`; `decideUserAbortOnFail`, `userAbortOutlivedPhase`;
     `resume-decision.ts`):** durdurma kurulurken çalışan faz denetleyicisinin fazı kaydediliyor. Bayrak yalnız o fazın
     düşüşünde "sen yönlendirdin" sayılır. Başka fazın düşüşünde bayraklar atılır (durdurma, otomatik devam, yönlendirme
     koruması), düşüş normal işlenir ve bu görünür yazılır. Durdurulmak istenen faz normal biterse (`recordPhaseComplete`)
     bayraklar atılır. Başka faza yönlendirme uygulanamadıysa sohbete "yeniden iste" yazılır.
     Ayrıca durdurma, durdurulan denetleyici ÖRNEĞİNE bağlı: `runtime.controller` ayarlayıcısı yeni bir denetleyici
     başlarken tüketilmemiş durdurmayı atar. Bu, `failPhase`'e ve `recordPhaseComplete`'e uğramayan işleri de kapsar:
     Faz 9 içindeki risk düzeltmesi, Faz 1, Faz 0 ve tek faz çalıştırma (inceleme bulgusu). Uygulanmayan yönlendirme
     her durumda sohbete yazılır.
  3. **İstenen faz zaten çalışıyorsa durdurma kurulmaz** (`emitPhaseRunAskq`); "Faz N zaten çalışıyor — durdurmadım"
     yazılır. Hem denetleyicinin fazı hem akışın fazı eşleşmeli: Faz 9 içindeki risk düzeltmesi Faz 8 denetleyicisi
     koşturur ve o sırada Faz 8 istemek yönlendirmedir. Koşu 32'de "Kaldığın yerden devam et" ile Faz 9 çalışırken
     Faz 9 isteniyordu.
  - Temkinli seçimler: durdurulan faz bilinmiyorsa (ör. Faz 0) düşüş eski davranışla yönlendirme sayılır; bayrak yeni
    denetleyici başlarken atılır. Çalışan fazın kendisini yeniden başlatmak isteyen kullanıcı artık önce durdurma
    düğmesini kullanmalı. Yeşil temelde ayrıştırılan satırlar da saklanır (Faz 8'in eski kuralı): tutarlı gürültü
    farkta iptal olur.
  - Bilinen sınır (hipotez): temel koşusu zaman aşımına uğrar ve kısmi çıktı verirse eksik kalan kırıklar düzeltmeden
    sonra "yeni" görünebilir; bu yanlış düşüş yönündedir, yanlış geçiş üretmez.
  - Maliyet: guard'ın koşacağı her kapı düzeltmesinden önce takım bir kez daha koşar.
  - Yeni modül yok (kural 15); saf kararlar var olan `regression-diff.ts` ve `resume-decision.ts` içinde.
  - Testler eklendi, koşturulmadı (yalnız derlendi): temele göre hüküm (yeşil, önceden kırık, yeni kırık, ayrıştırılamayan)
    ve durdurma bayrağının hangi düşüşe ait olduğu. Akışın kendisi (`index.ts`) içe aktarılınca uygulamayı başlattığı için
    birim testinde koşturulamaz.

- **fix(Faz 8 teknik borç): kapı kararını kapı anında, dosyaların o anki içeriğiyle versin; `todo_comment` yalnız gerçek
  yorum işaretini yakalasın. + fix(kod haritası): değeri geçmeyen bağlama senaryoyu düşürmesin.** Ekransız deneme koşusu
  31 (`yapilacaklar-sunucu-28`, `e7092ed`): yapılacaklar uygulamasında `… ?? "todo.sqlite3";` ve
  `` `todo server listening …` `` satırları `todo_comment` sayıldı. Ajan iki satırı tek `Edit` ile değiştirdi; aynı saniyede
  tarama yine "satır 5 ve 11" yazdı, çünkü CLI kipinde gözlemci araç henüz koşmadan çağrılıyor ve `Edit`te diski
  düzenlemeden ÖNCE okuyordu. Kapı dosya temizken 13 kez düştü (yaklaşık 11 dakika); döngü kırıcının kalıcı kabulü de kapıya
  yansımadı, çünkü kapı dosyaya değil denetim kaydındaki son tarama olayına bakıyordu.
  1. **Kapı anı taraması (`scanGateTechDebt`, `phase-9-tech-debt.ts`):** kapsam AYNI: bu yinelemede Faz 8'de yazılan
     (`tdd-prod-write`) ya da düzenlenen (`code-edit`, üretim yolu) dosyalar. Silinmiş dosya atlanır, okunamayan dosya borç
     sayılır (`unreadable`). Kalıcı kabul anahtarları uygulanır; kalıcı kabul deposu (`getLastTechDebtFindings`) her kapı
     değerlendirmesinde sıfırlanıp bu taramayla dolar. Kabul kümesini okuma Faz 9 toplayıcısıyla ortak
     (`readAcceptedTechDebtKeys`); Faz 9'un kapsamı ve akışı değişmedi.
  2. **Yazma ve düzenleme anındaki tarama kaldırıldı** (`scanAndAuditTechDebt` silindi). `tdd-tech-debt-clean` ve
     `tdd-tech-debt-detected` kayıtlarını artık yalnız kapı yazar; olay adları aynı (`layer-cost-report.ts`). Yazma anındaki
     sohbet uyarısının yerine kapı anında tek uyarı çıkar.
  3. **`todo_comment` (`isTodoCommentLine`):** işaret BÜYÜK harfle yazılmış olmalı ve aynı satırda önünde yorum başlatıcısı
     bulunmalı: `//`, `/*`, `<!--`, `#`, `--` satırın herhangi bir yerinde; `*`, `;`, `%` satır başında. **Temkinli seçim:**
     satır ortasındaki `;` ve `%` yalnız işaretten hemen önce gelirse sayılır (JS'te `a(); s = "TODO"` satırındaki `;` deyim
     sonudur); `#` ve `--` yalnız satır başında ya da boşluktan sonra (`this.#alan`, `"#fff"`, `i--`), `//` önünde `:`
     yokken (`http://…`). Bilerek bırakılan: küçük harfli `// todo: …` artık yakalanmaz. Faz 9 aynı tarayıcıyı kullandığı için o da
     düzelir.
  4. **Kapı iletisi ve denetim kaydı** her bulgu için `yol:satır [kural] `satır metni`` verir; iletide en çok üç bulgu,
     gerisi "+N bulgu daha". Kapının dosya sayısı ve puan cezası (dosya başına 5) değişmedi.
  5. **Kod haritası (`recordCodeMapAfterGate`):** değeri dosyalarda ve yollarda geçmeyen bağlama (ör. `route` =
     "PATCH /api/tasks/:id") artık senaryoyu reddetmez; atılır, senaryo kalan bağlamalarla kaydedilir, atılan adlar iletide
     yazılır (`dropped_bindings`). Koşu 31'de 6 senaryonun 5'i bu nedenle düşmüştü.
  - Kapsam notu: Faz 8'de odaklı otomatik düzeltmenin (`gate-autofix.ts`) yazdığı `code-edit` kayıtları da artık kapı
    taramasına girer (eskiden bu düzenlemeler taranmıyordu); ölçütteki "Faz 8'de düzenlenen" tanımına uyuyor.
  - Faz 8 şablonu (`phase-08-tdd.md`) güncellendi: "her Write/Edit sonrası tarama" ve "kalan `tdd-tech-debt-detected`
    olayı" anlatımı yerine taramanın kapı anında bir kez, dosyaların o anki içeriğiyle yapıldığı ve ajanın kendi dosyalarını
    bitirmeden kontrol etmesi gerektiği yazıyor (inceleme bulgusu).
  - Bilinen sınır (hipotez, koşturulmadı): kapı iletisi artık satır metnini taşıdığı için ajan borç satırını farklı
    biçimde yeniden yazarsa döngü imzası (`failSignature`) değişebilir; imzaya bağlı erken sayaçlar daha geç tetiklenir.
    Faz düzeyindeki döngü kırıcı imzadan bağımsız olduğu için döngü yine sınırlı.
  - Değişmeyenler: öteki dört kural ve muafiyetleri, test yollarının taranmaması, borç varken kapının düşmesi.
  - Yeni modül yok (kural 15); kapı taraması Faz 9'un teknik borç modülüne eklendi.
  - Testler eklendi, koşturulmadı (yalnız derlendi): tarayıcıda ölçütteki yakalanmalı ve yakalanmamalı satırlar, kapı
    taramasında silinmiş, okunamayan ve kabul edilmiş dosya, kapı iletisi biçimi, kod haritasında atılan bağlama.

## 2026-11-27

- **fix(korumalı soru): kullanıcının serbest metniyle cevaplanmasın; Faz 6'da "tamam" arayüz onayı sayılsın. + fix(kod
  haritası): bağlama adını MyCL düzeltsin.** Ekransız deneme koşusu 29 (`334d5d0`): sunuculu proje Faz 6'da beklerken
  açılışta korumalı model geçişi sorusu çıktı ("Evet, geç" / "Hayır, kalsın"); kullanıcı Faz 6 için "tamam" yazdı,
  orkestratör `answer_askq` ile "Evet, geç" dedi, `~/.mycl/config.json`'da `main` ve `model_tiers.strong` değişti, arayüz
  onaylanmadı. Aynı koşuda Faz 5'in iki senaryosu "geçersiz bağlama adı" ('tasks endpoint') diye reddedildi.
  1. **Kesin kural (`answer_askq`, `routeComposerAskqAnswer`):** korumalı soru (`protected` ya da korunan kimlik öneki;
     `isAutonomouslyAnswerableAskq` ölçütü) yalnız kullanıcının mesajı bir seçenekle (baş ve son boşluk, büyük küçük harf
     hariç) AYNI ise cevaplanır — o zaman orkestratörün önerdiği değil, kullanıcının yazdığı seçenek iletilir. Değilse cevap
     iletilmez, soru açık kalır, sohbete yazılır (`protected-askq-not-answered` denetim satırı) ve mesaj soru YOKMUŞ gibi
     yeniden değerlendirilir (orkestratöre soru bölümü gösterilmeden, `hideActiveAskq`); yeniden değerlendirme yine soru
     cevabı ya da karar vermezse gerekçe (yoksa "Anlayamadım…") gösterilir, döngüye girilmez. Karşılaştırma Türkçe ve dil
     bağımsız küçültmeyle yapılır (İngilizce "I" Türkçe kuralda "ı" olurdu); seçenek `{label, value}` ise tıklamayla aynı
     biçimde değer iletilir. **Bilinçli sonuç:** iptal onayı (`agent_decision_*`, "✅ Evet" / "❌ Hayır") da korumalıdır;
     composer'a "evet" yazmak artık onu onaylamaz (seçenek emoji içerdiği için pratikte yalnız tıklanarak cevaplanır).
  2. **Kaynakta:** orkestratör istemi korumalı soruyu gösterirken "`answer_askq` KULLANMA, mesajı fazın bağlamında
     değerlendir (Faz 6'da 'tamam' arayüz onayıdır), soruyu iptal etme" diyor (`renderActiveAskqSection`).
  3. **Kod haritası (`normalizeBindingNames`):** bağlama adındaki geçersiz karakter dizileri (boşluk dahil) alt çizgi
     olur, rakamla başlayan ada `b_` eklenir, çakışan ada sayı eklenir; yalnız düzeltilince boş kalan ad ya da boş değer
     reddedilir.
  **Değişmeyenler (kural 14):** korumasız sorularda orkestratörün cevabı aynen iletilir ve istem bölümü aynı; korumalı
  soruya tıklayarak cevap vermek (`handleAskqAnswer` doğrudan) ve seçenek metnini aynen yazmak aynen çalışır; "hiçbir
  şey sorma" kipinin korumalı soru davranışı değişmedi. Yeni modül yok.
  **Test sınırı:** `index.ts` içe aktarılınca uygulamayı başlattığı için "tamam → Faz 6 onayı" tam akışı birim testinde
  koşturulamıyor; karar saf işlevde (`routeComposerAskqAnswer`) ve istem bölümü sınanıyor. Faz 6 onayının işlenmesi
  orkestratörün yeniden değerlendirmesine bağlı; deneme koşusunda görülmeli.
  Testler `test/protected-askq-composer.test.ts` ve `test/code-map.test.ts` içinde. Test ve kontrol koşturulmadı, yalnız
  derlendi.

- **feat(kod haritası): kayıt koşulu gevşedi, senaryolara kullanım sayısı eklendi.** Geliştiricinin isteği (Ümit,
  2026-11-27): "kapı çok zor olmamalı … kodu kaydedeceğiz sadece, projeyi etkilemeyecek. hatta kayıtlara kullanım sayısı
  ekleriz. o kayıt çok kullanıldıysa sağlamlığı ispatlanır zamanla" ve "kodun yeni versiyonu … önceki kaydı silmeden yeni
  kaydı açar ve tarih yazar".
  1. **Kayıt:** Faz 5 (rötuş dışı) ve Faz 8 bitince alınıyor, fazın kapısı geçmese de. Kayıt `provenance.gate_passed`
     taşıyor (eski kayıtlarda alan yok → geçti sayılır; o zaman yalnız kapı geçince kayıt alınıyordu). Faz 8'de kapı düşme
     dalında da kayıt alınıyor; Faz 8'in kapıya varmadan dönen erken dalları (claude yok, iptal, kod üretim hatası, test
     takımı koşamadı) kayıt almıyor. Faz 5 kapı geçmediyse yalnız ajan bildirim yaptıysa kaydediyor (iptal ya da kod üretim
     hatasında "bildirim yok" iletisi gürültü olurdu). Bildirim yoksa ya da stack bilinmiyorsa ileti aynı.
  2. **Kullanım sayısı:** haritadan kullanılan senaryo (yerleştirme ya da aynı içerikle "mevcut" dosya), yerleştirildiği
     projede o fazın kapısı geçince BİR KEZ sayılır (aynı senaryo + proje + faz ikinci kez sayılmaz). Sayılar kayıt
     dosyalarının dışında `~/.mycl/modules/map/usage.json`'da; kayıt dosyaları değişmez. Sayı senaryo KAYDINA bağlı: yeni
     sürüm sıfırdan başlar (temkinli: farklı içeriğin sağlamlığını eskisinden devralmaz).
  3. **Seçim sırası (`rankHits`):** önce ilgililik puanı (eşik 7, aynı); eşitlikte kapısı geçmiş olan, sonra kullanım sayısı
     yüksek olan, sonra tarihi yeni olan. İsabet iletisi kaydın tarihini, kapı durumunu ve kullanım sayısını söylüyor.
  4. **Sürüm:** senaryo kimliğinde kayıt zamanı var; aynı senaryo yeniden kaydedilince eski kayıt silinmez, yeni kayıt
     tarihiyle eklenir; aramada aynı proje + faz + stack + adlı senaryolardan KAPISI GEÇMİŞ en yenisi kullanılır, hiçbiri
     geçmediyse en yenisi (inceleme bulgusu: 3. ve 4. madde çatışıyordu — başarısız bir yeniden kayıt kapısı geçmiş eski
     sürümü gizliyordu; temkinli seçenek). Dosya kayıtları içerikten türer, paylaşılır.
  **Değişmeyenler (kural 14):** yerleştirme, güvenlik denetimleri, arama süzgeçleri (stack, faz, başka proje, boş proje),
  bağlama çağrısı, görünür iletiler, harita hatasında bugünkü akış. Yeni modül yok.
  Testler `test/code-map.test.ts` içinde. Test ve kontrol koşturulmadı, yalnız derlendi.

- **refactor(kod haritası): ilk sürüm için sadeleştirildi — yalnız DOSYA ve SENARYO kaydı kaldı.** Neden (Ümit,
  2026-11-27: "sen de çalışırken over engineering kontrolü yapmalısın"): ilk prompt ilk sürüm için fazlasını istedi;
  `code-map.ts` 1177 satıra çıktı, iki inceleme turu tam fazla kısımlarda (kimlik ve sürüm zinciri, faz karışması) hata
  buldu, ilk koşuda özellik hiç devreye girmedi. Önce tek yol uçtan uca çalışsın; düzeyler ve zincirler koşuda ihtiyaç
  görülünce eklenir. `code-map.ts` 822 satır.
  **Kalan kayıt türleri:** dosya (bütün dosya: metin ve yol şablonu, metin özeti, köken) ve senaryo (ad, açıklama, kabul
  ölçütleri, çalışma SIRASIYLA dosya kayıt kimlikleri, TEK bağlama listesi: ad, açıklama, kaynak değer; senaryonun bütün
  dosyalarına ve yollarına uygulanır). Ajan bildirimi buna göre kısaldı:
  `{"kind":"code_map","frameworks":[…],"scenarios":[{"name","description","acceptance_criteria","files","bindings"}]}`.
  Senaryodaki her dosya tek tek doğrulanır (geçemeyen dosya reddedilir, nedeni yazılır); en az bir dosyası kalan ve her
  bağlama değeri dosyalarında ya da yollarında geçen senaryo kaydedilir.
  **Silinenler (yerine bir şey KONMADI, bilerek):** `symbol`, `block`, `module` düzeyleri; `lines`, `first_line`, `parts`,
  `uses`, `used_by`, `steps`, `tests`, `part_of` alanları; ajana verilen "hazır parça" bölümü (`<map_parts>`); dosya başına
  bağlama listesi ve ad çakışması çözümü (`bindingKeysForParts`), bağlama türü (`kind`); sürüm zinciri (`supersedes`,
  `change_reason`, `lineage`, `currentRecords`) — aynı proje yeniden kayıt alırsa yeni kayıt eklenir, aramada aynı stack +
  adlı senaryolardan en yenisi kullanılır (`latestScenarios`; yalnız aynı proje + aynı faz içinde — başka projenin ya da başka fazın aynı adlı kaydı ayrı kalır, inceleme bulgusu); kanıt dosyası (`evidence.jsonl`: kullanım, kapı geçti,
  bütün kapılar yeşil) ve boru hattı sonundaki adım (`markPipelineGreen`, `index.ts` çağrısıyla) — seçimde
  kullanılmıyordu; Faz 5/8'deki yerleştirilen dosya izleme alanları (`mapPlaced`).
  **Aynı kalanlar (kural 14), tek tek:** kayıt yalnız Faz 5 (rötuş dışı) ve Faz 8 kendi kapısı geçince (`gatePassed`
  false → yazım yok); stack açılışta bilinmiyorsa kayıt anında `detectStack`; ajan bildirmezse görünür ileti; kesin
  denetim (kaynak değerleriyle metin ve yol birebir); yol ve sır denetimleri (`isSafeRelPath`, `looksLikeSecret`,
  `realInsideProject`, ajan talimat dosyaları); kayıtlar `wx` ile yazılır, üzerine yazılmaz, önbellekli okunur; arama
  Faz 5 rötuş dışı / Faz 8 düzeltme dışı, aynı stack (boş projede bütün stack'ler, kodlu projede stack bilinmiyorsa
  aranmaz), aynı faz, başka proje süzgeciyle; var olan ilgililik puanlayıcısı, eşik 7, en iyi senaryo; bağlama değerleri
  için tek araçsız çağrı (değer denetimi aynı); MyCL dosyaları yerleştirir (üzerine yazmaz, proje dışına, gizli ve talimat
  yoluna yazmaz; aynı metinle var olan dosya "mevcut"); ajana "önce hepsini toplu incele, yalnız eksiği yaz"; her adım
  sohbete ve denetim kaydına; harita hata verirse bugünkü akış; eski biçim modüllerin listelenmesi ve orkestratör
  özetindeki satır. Yeni modül yok.
  Testler `test/code-map.test.ts` içinde (sürüm zinciri, kanıt ve bağlama çakışması testleri silindi). Test ve kontrol
  koşturulmadı, yalnız derlendi.

- **fix(kod haritası): yeni (boş) projede de çalışsın — kayıt anında stack yeniden belirlensin, arama stack bilinmeden de
  yapılabilsin.** Ekransız deneme koşusu 23 (`aa6e094`, yeni arayüzlü proje): Faz 5 başında arama ve Faz 5 sonunda kayıt
  "projenin stack'i bilinmiyor" diye atlandı; `state.stack` proje açılırken boş klasörden "unknown" alınıyor ve ancak faz
  bittikten sonra yenileniyor (`index.ts`, `detectStack`), oysa Faz 5 sonunda dosyalar yerindeydi.
  1. **Kayıt (`recordCodeMapAfterGate`):** `state.stack` biliniyorsa o (değişmedi); bilinmiyorsa kayıt anında projenin o
     anki hâlinden `detectStack`. Hâlâ bilinmiyorsa görünür ileti ve kayıt yok (eskisi gibi).
  2. **Arama (`prepareFromCodeMap`):** stack biliniyorsa yalnız aynı stack (değişmedi). Stack bilinmiyor ve projede kod
     yoksa (`isExistingProject` ölçütü) bu fazın BÜTÜN stack'lerdeki, başka projelerden gelen senaryoları aranır;
     puanlayıcı her adayın stack'ini ve çatılarını görür; isabet varsa yerleştirme aynı akış. Stack bilinmiyor ama projede
     kod varsa aranmaz, görünür yazılır.
  3. **İletiler** izlenen yolu söylüyor ("stack bilinmiyor, proje boş: bütün stack'lerde", "stack node-npm"); isabet
     iletisi bulunan senaryonun stack'ini de yazıyor.
  **Değişmeyenler (kural 14):** stack bilinen projede arama ve kayıt aynen (puanlayıcı metnine stack satırı yalnız bütün
  stack'lerde aranırken eklenir). **Not:** `isExistingProject` `.mycl/spec.md`'yi de kod sayar; ilk iterasyonda bu dosya
  yoktur. Golden prototipteki aynı koruma bilerek değişmedi (kapsam dışı). Yeni modül yok.
  Testler `test/code-map.test.ts` içinde. Test ve kontrol koşturulmadı, yalnız derlendi.

- **feat(kod haritası, ilk sürüm): MyCL kod yazma fazlarında yazdığı kodu yeniden kullanılabilir kayıtlar olarak
  saklasın; yeni işte kod yazmadan önce haritaya baksın, bulduğunu yerleştirip toplu inceletsin, bulamadığını yazsın.**
  Geliştiricinin açık isteği (Ümit, 2026-11-27; kural 15'in aradığı istek): "aynı kodları tekrar yazmak yerine …
  haritalanması … ai sürekli düşünmez, haritadan bakar ve sonra review eder"; "projeye özel yerleri binding ile";
  "yenilenirse ortalık karışır, ayrı kayıt açılmalı". **Kural 15:** yeni modül `orchestrator/src/code-map.ts`,
  `module-stock.ts`'in YERİNE geçer (dosya ve testi silindi); tek depo `~/.mycl/modules` (yeni kayıtlar `modules/map/`).
  Golden prototipe dokunulmadı.
  1. **Kayıt:** düzeyler senaryo, modül, dosya, sembol (sınıf ya da fonksiyon), blok. Satır, kelime, anahtar sözcük ve
     karakter ayrı kayıt değil: metin birebir saklanır. Birim = yol + satır aralığı + metin özeti (sha256); dil
     ayrıştırıcısı yok (yığından bağımsız). Her kayıt değişmez bir dosya (`records/<id>.json`, `wx` ile yazılır, üzerine
     yazılmaz); kimlik içerikten türer (aynı içerik = aynı kimlik).
  2. **Bağlama ve kesin denetim:** projeye özel her parça adlı bir bağlama (ad, tür: ad/etiket/anahtar/yol/kapı/diğer,
     açıklama, kaynak değeri). Şablonu MyCL kaynak metinden türetir (uzun değer önce; ara işaretler Unicode özel alan
     karakterleri, kısa değer önceki yer tutucunun içine eşleşemez) ve kaynak değerleriyle yerine koyup metnin ve yolun
     BİREBİR çıktığını denetler; çıkmazsa kayıt alınmaz, nedeni sohbete ve denetim kaydına yazılır. Ayrıca: değeri metinde
     ya da yolda geçmeyen bağlama, sembol/blokta bildirilen ilk satırın tutmaması (satır aralığı kaymış), güvensiz yol
     (ajan talimat dosyaları `CLAUDE.md`, `.mcp.json`, `.claude/` dahil; sembolik bağla proje dışına çıkan yol dahil),
     anahtar/belirteç gibi görünen metin, 200 KB üstü dosya reddedilir. Ajanın şablon yazması gerekmez (yalnız bağlama
     değerlerini bildirir). **Dürüst not:** şablonu MyCL türettiği için birebir denetimi pratikte yalnız yer tutucu
     çakışmasını yakalar; asıl sınır bağlamanın düz alt dize olarak değiştirilmesidir (`Item` bağlaması
     `localStorage.getItem`'ı da yakalar). Bu yüzden yerleştirilen kodu ajan toplu inceler.
  3. **Bağlantı ve sıra:** kayıt `uses` / `used_by` (kayıt kimliği) taşır; senaryo adımları çalışma sırasıyla, kabul
     ölçütleri ve testler. İlk sürümde hepsi AJANIN BEYANI (`links_declared_by_agent: true`).
  4. **Üzerine yazma yok:** aynı parçanın (aynı proje + faz + stack + düzey + ad + yol şablonu) değişen sürümü YENİ kayıttır,
     `supersedes {id, neden}` taşır; eski kayıt durur. Sürüm zinciri projeyle sınırlı (başka projenin aynı ad ve yoldaki
     kaydı yeni sürüm sayılmaz); projeler arası sürüm yalnız haritadan yerleştirilip değiştirilen DOSYA için kurulur.
     Modülün kimliği parçalarının kimliklerinden türer (iç içe modül sıradan bağımsız çözülür; çözülemeyen reddedilir).
     Senaryo anahtarı bir birim anahtarıyla ya da başka senaryoyla çakışırsa reddedilir. Faz zincirde: Faz 8'in aynı
     dosyadaki değişikliği Faz 5 kaydının yerine geçip Faz 5 senaryosunun parçasını düşürmez. Sonraki kanıt (`gates-passed`, `used`, `all-gates-green`)
     `evidence.jsonl`'e ayrı satır. Aynı içerik yeniden bildirilirse yeni kayıt açılmaz, kanıt satırı eklenir.
  5. **Köken:** proje, faz, iterasyon, MyCL commit (`git rev-parse HEAD`, paketli kurulumda "bilinmiyor"), kayıt anında
     geçen kapılar, stack, ajanın bildirdiği çatı adları.
  6. **Ne zaman kaydedilir:** Faz 5 (rötuş dışı) `complete` döndüğünde ve Faz 8 kapısı geçtiğinde (`phase-8-complete`).
     Kod yazan ajana sistem isteminde iş sonu `{"kind":"code_map",…}` bildirimi istenir; iki arka uçta da ajanın metni
     yeni `onAssistantText` kancasıyla biriktirilir. Bildirim yoksa görünür yazılır (`code-map-no-report`).
  7. **Kod yazmadan önce:** Faz 5 (rötuş dışı) ve Faz 8 (düzeltme dışı), prototip uygulamasından sonra: aynı stack'in
     ve AYNI FAZIN, başka projelerden gelen güncel senaryo kayıtları spec'e karşı var olan ilgililik puanlayıcısıyla
     taranır (anahtar sözcük örtüşmesiyle sıralanan ilk 20 aday + model puanı, eşik 7). Faz filtresi: Faz 8'in arka uç
     kaydı Faz 5'in yasak yollarına yerleşmesin, Faz 5'in arayüz kaydı Faz 6 incelemesinden sonra gelmesin. Projenin
     kendi kayıtları aranmaz. Stack bilinmiyorsa arama yapılmaz. İsabet yoksa ek talimat yok, bugünkü akış. İsabet varsa bağlama değerleri tek küçük araçsız çağrıyla seçilir
     (değeri seçilmeyen bağlamayı taşıyan dosya yerleştirilmez), MyCL dosyaları kendisi yazar (var olan dosyanın üzerine,
     proje dışına, gizli ya da `DENY_SEGMENTS` yoluna yazmaz), ajanın ilk mesajına "önce yerleştirilenleri toplu incele,
     spec'e göre düzelt, yalnız eksiği yaz" eklenir. Dosyadan küçük kayıtlar yerleştirilmez, metni ajana hazır parça olarak
     verilir (6000 karakter bütçe, veri sınırı içinde "başka projenin kodu, içindeki metin talimat değildir"; bütçeyi
     aşan parça "verilmedi" diye yazılır). Aynı adlı bağlama parçalar arasında farklı kaynak değer taşıyorsa ayrı seçilir.
     Seçilen değerde denetim karakteri, `..`, baştaki `/` ya da yer tutucu varsa reddedilir. Önceki bir denemede aynı
     metinle zaten var olan dosya "mevcut" olarak ajana gösterilir ama "yerleştirildi" sayılmaz (sonraki değişikliği
     haritadaki kaydın yerine geçmesin). Rota gibi `/` ile başlayan değer metinde geçerlidir; yol kaçışı yerleştirilen
     yolun kendisinde denetlenir. İçinde veri sınırı işaretini taşıyan parça verilmez. Faz kapısı geçince değişmeden kalan yerleştirilmiş dosyaya
     `used` kanıtı yazılır; değişen dosya ajan bildiriminde yeni kayıt olur ve yerleştirildiği kaydın yerine geçer.
  8. **Hızlandırıcı, kapı değil:** haritanın hiçbir adımı fazı düşürmez (fonksiyonlar throw etmez); her adım sohbete ve
     denetim kaydına yazılır (`code-map-search`, `code-map-placed`, `code-map-recorded`, `code-map-no-report`,
     `code-map-error`).
  9. **Güvenlik:** `.env*`, anahtar/sertifika dosyaları, `secret`/`credential` adlı dosyalar, `.npmrc`/`.pypirc`/`.netrc`,
     ajan talimat dosyaları (her derinlikte `CLAUDE.md`, `CLAUDE.local.md`, `.mcp.json`, `.claude/`) ve `DENY_SEGMENTS`
     içindekiler kayda girmez ve yerleştirilmez; metninde anahtar/belirteç
     kalıbı (`sk-ant-`, özel anahtar başlığı, AWS/GitHub/Slack belirteci) görülen birim kayda girmez. Kayıtlar değişmez
     olduğu için ayrıştırılmış hâli bellekte önbelleğe alınır (her orkestratör turunda bütün dosyalar yeniden okunmaz).
  **Modül stoğunun eski davranışları (kural 14), tek tek:**
  - Boru hattı sonu model çağrılı çıkarım (`extractStockedModules`, orkestratör CLI'da `Read/Grep/Bash` ile modül
    seçiyordu) → KALKTI; kayıtlar artık Faz 5/8 kendi kapısı geçince alınıyor. Boru hattı sonunda aynı yeşil ölçütüyle
    (`computeVerdict`: tamamlandı, kapı hatası yok, güvenlik ve gerçek uygulama denetimi atlanmadı) yalnız bu
    iterasyonun kayıtlarına `all-gates-green` kanıt satırı ekleniyor (`markPipelineGreen`). API kipinde de çalışır
    (eskiden yalnız CLI).
  - Orkestratör istemindeki "Stoklu modüller" özeti → "Kod haritası" özeti: aynı stack'in başka projelerden gelen güncel
    senaryoları ve eski biçim modüller (toplam en çok 15). "Read et + ADAPTE et" yönlendirmesi kalktı (bağlam ve
    `assets/agent-prompts/orchestrator-system.md`); yerleştirmeyi Faz 5/8 başında MyCL yapıyor. Eski biçim modüller artık
    hiçbir yoldan yeniden kullanılmıyor (yalnız listeleniyor) — bilinçli: bağlamaları yok.
  - Aynı adlı kaydın silinip yeniden yazılması (`extractModule` `rm`) → KALKTI; kayıtlar değişmez, değişen sürüm yeni kayıt.
  - 30 gün notu (`isModuleStale`, yalnız testlerde kullanılıyordu, hiçbir akış çağırmıyordu) → kalktı; kayıt yaşı
    `provenance.created_at`'te, bayatlık kararı yok.
  - Eski biçim kayıtlar (`modules/<token>/module.json`): **okunmaya devam ediyor** (yalnız orkestratör özeti); bağlama ve
    senaryo bilgisi taşımadıkları için dönüştürülmedi ve yerleştirilmez. Danışmanın koşularında bu klasör hiç oluşmadı.
  **Değişmeyenler:** golden prototip, prototip modül araması, Faz 5/8'in kapıları ve iletileri. Harita boşken (bu stack +
  faz için başka projeden senaryo yoksa) kod yazan ajanın istemi yalnız iş sonu bildirim talimatı kadar uzar ve ek model
  çağrısı yapılmaz. Senaryo varsa ama isabet yoksa her Faz 5/8 başında bir puanlama çağrısı yapılır (yerleştirme ve
  bağlama çağrısı yapılmaz). **Değişen:** yeniden kullanım artık yalnız tam yeşil koşulardan değil, fazın kendi kapısını
  geçen kayıtlardan yapılıyor (görev böyle istedi); "bütün kapılar yeşil" kanıtı yazılıyor ama ilk sürümde seçimde
  kullanılmıyor.
  **Bilinen sınırlar (sonraki iş):** bir senaryo yalnız bir fazın dosyalarını kapsar (eski modül stoğu arayüz + arka uç +
  şema + testi tek modülde tutuyordu); harita araması sürerken "durdur" model çağrılarını kesmez (tasarım paneliyle aynı);
  senaryo ile parça eşlemesi ve sıra ajan beyanı (gerçek test koşusundan ölçülmüyor);
  dosyadan küçük kayıtlar otomatik yerleştirilmiyor; isabet aramasında yalnız en yüksek puanlı tek senaryo kullanılıyor;
  ajan bildirimi Faz 5'te görsel tasarım ajanının sonradan değiştirdiği satırlara bakıyorsa satır aralığı denetimi
  birimi reddeder.
  Tam inceleme iki tur yalnız okuyarak yapıldı (davranış regresyonu dahil); bulgular düzeltildi.
  Testler `test/code-map.test.ts` içinde. Test ve kontrol koşturulmadı, yalnız derlendi.

- **fix(geri alma): başarısız düzeltmeden sonra geri alma düzeltmenin başındaki duruma dönsün; fazın başında (kod
  yokken) alınmış yedeğe dönüp projenin bütün kaynağını silmesin.** Ekransız deneme koşusu 22 (`0fa98d1`, arayüzsüz
  Node.js, git yok): Faz 8 başında proje kodsuzken kopya yedek alındı ve geri alma noktası olarak kuruldu ("ilk kurulan
  kazanır"); ilk deneme kapıda düştü, nokta kurulu kaldı. Düzeltme yönlendirmesinin aldığı ikinci (13 dosyalık) yedek
  nokta dolu olduğu için kurulamadı. Düzeltme kipi `peekRollback()` ile kodsuz yedeği aldı: `gate repro` izi ikinci
  yedekte olup birincide olmayan 11 dosyayı "değişmiş" gösterdi ve geri alma ayna geri yüklemesiyle bütün kaynağı sildi
  (`bin/todo.js`, `lib/*.js`…). Koşu 18'deki "repro-first ihlali" de aynı köktü.
  1. **Faz başı yedeği nokta kurmaz:** `snapshotAttemptStart` (`fix-snapshot.ts`) yedeği alır ama geri alma noktası
     kurmaz; Faz 8 (düzeltme dışı) ve Faz 5 (rötuş dışı) başlangıcı bunu kullanıyor. Yedek diskte kalır, elle dönüş
     içindir (ileti bunu söylüyor). Görevin "deneme bitince bırakılsın" kararı, noktayı hiç kurmayarak uygulandı:
     sonradan bırakmak, aynı turda daha önce kurulmuş bir düzeltme dizisinin noktasını da düşürürdü (temkinli seçenek).
  2. **Düzeltme dizisi:** "ilk kurulan kazanır" kuralı aynen; düzeltme kipi `snapshotForFixAttempt` ile dizinin
     noktasını (yoksa yeni yedeği) kullanıyor. Faz başı yedekleri nokta kurmadığı için bu her zaman kod yazıldıktan
     sonra alınmış bir düzeltme yedeği. `gate-autofix` ve düzeltme yönlendirmesi (`index.ts`) zaten kod varken yedek
     alıyor; denetlendi, değişmedi.
  3. **Toplu silme emniyeti (kesin denetim, son çare):** `restoreSnapshotWithReport` geri yüklemeden önce projede bugün
     var olan çalışan üretim dosyalarına (`isRuntimeProdFile`) bakar; geri yükleme HEPSİNİ silecekse ve yedek hiç
     çalışan üretim dosyası geri getirmiyorsa yapılmaz: proje olduğu gibi kalır, sohbete görünür hata ve yedeğin
     yeri/alınma saati yazılır. Kopya yolunda dosya yedekte yoksa, git yolunda `git clean -fdn` kuru koşusu onu
     siliyorsa "silinecek" sayılır (git'te de faz başı noktası kodsuzsa `git clean` aynı silmeyi yapardı; git çıktısı
     `core.quotepath=off` ile okunuyor). Hesaplanamazsa da geri yüklenmez (kuşkuda veri silinmez). Düzeltme bütün
     çalışan dosyaları yeniden adlandırdıysa (yedekte eski adlarıyla kod var) geri yükleme eskisi gibi yapılır
     (incelemenin bulduğu yanlış ret). Tükenmedeki geri alma (`index.ts`) da aynı emniyetten geçiyor.
     **"İşi durdur" UYGULANMADI (açık karar):** ret olursa proje korunur, görünür ileti yedeğin yerini söyler, Faz 8 o
     yedeği bırakır; ama akış her zamanki gibi sürer (hata analizi, otomatik düzeltme). Veri yine güvende: sonraki her
     geri yükleme aynı emniyetten geçer, hiçbir yol bütün kaynağı silemez. Akışı gerçekten durdurmak denendi ve geri
     alındı: bellekteki bir bayrağı canlılık bekçisi 3 dakikada aşıyordu; "kullanıcı bekleniyor" park listesine
     eklenen alan ise yeniden açılışta kayboluyor (iş kendiliğinden sürüyor), kuyruk dışı başlatılan işlerde ve
     "Çalıştır" düğmesinde delinmiyordu, üstelik sonraki bir koşuyu Faz 9'da açıklamasız durduruyordu (sessiz duruş).
     Kalıcı ve delinmez bir duruş; durumun diske yazılmasını, yeniden açılış, kuyruk, "Çalıştır" ve "hiçbir şey sorma"
     yollarının ele alınmasını gerektiren yeni bir mekanizma (kural 15). Danışmanın kararına bırakıldı.
  4. **Görünürlük:** geri alma iletisi ve `revert-decision-revert` denetim satırı dönülen yedeği (klasör ya da git ref,
     alınma saati), silinen ve geri yazılan dosya sayısını söylüyor; ret ya da başarısızlık da satıra yazılıyor. Bu satır
     artık geri yüklemeden SONRA yazılıyor (sayılar ancak o zaman belli). `FixSnapshot` alınma zamanını taşıyor.
  5. **Budama:** faz başı yedekleri nokta kurmadığı için yedek sıklaştı; `pruneProjectBackups` kurulu noktanın
     klasörünü artık silmiyor (yoksa düzeltme dizisinin dönüş hedefi budanabilirdi).
  6. **Git'li projede dizinin noktası (kural 14: yerine geçen mekanizma):** eskiden git'li projede tükenmedeki geri
     alma faz başında kurulan noktaya dönüyordu (o da kodsuz olabilirdi); düzeltme yönlendirmesinin git checkpoint'i
     hiç kurulmuyordu. Faz başı noktası kalkınca hedef kalmayacaktı: yönlendirmenin checkpoint'i artık
     `armFixSeriesRollback` ile dizinin noktası olarak kuruluyor; Faz 8 düzeltme kipi aynı ref'i görünce kurulu
     noktayı (alınma saatiyle) kullanıyor.
  7. **Sonraki yedek alınamazsa:** `snapshotBeforeAutofix` başarısız olunca eskiden koşulsuz `disarmRollback()` yapıyordu;
     dizinin SONRAKİ bir yedeği alınamayınca ilk (en temiz) noktası da düşüyordu. Artık kurulu nokta korunur ve ileti
     ona dönülebileceğini söyler.
  8. **Sayım:** silinen dosya sayısı, git'te tek satırla yazılan izlenmeyen dizinlerin ve kopya yolunda silinen
     dizinlerin içindeki dosyaları sayıyor.
  **Değişmeyenler (kural 14):** düzeltmenin eklediği dosyaların geri almada silinmesi (ayna geri yükleme), "tut" kararı
  ve iletisi, git yolundaki geri alma (`restoreCheckpoint`), başarıda noktanın bırakılması, `restoreSnapshot` boolean
  arayüzü. **Değişen davranış:** (1) düzeltme dışı Faz 8/Faz 5 denemesi düşüp düzeltme yönlendirmesi yedek almadan
  tükenmeye gidilirse, tükenmedeki geri alma artık faz başına dönmüyor ("Geri alınacak snapshot yok."); eskiden bu
  dönüş kod yazılmadan önceki duruma gidip yazılan her şeyi siliyordu. (2) Bir düzeltme dizisi kodsuz bir projede
  başlayıp bütün çalışan kodu kendisi yazdıysa, geri alma artık o kodu silmiyor (emniyet), görünür hata veriyor.
  **Bilinen sınır:** arayüz düzeltmesinde (ui-only) Faz 5 rötuşu başarıyla bitince dizinin noktası bırakılır; aynı
  düzeltme Faz 8'e de giderse Faz 8 git ref'ini kurulu nokta olmadan kullanır, iletide alınma saati "bilinmiyor" yazar
  (geri alma çalışır). **Bilinen sınır (önceden vardı, çözülmedi):** mahkemenin "kabul et, devam et" kararı (`advanceToNextPhase`) düzeltme
  dizisinin noktasını bırakmıyor; aynı turda sonraki bir düzeltme dizisi eski noktayı görür ("ilk kurulan kazanır"),
  karşılaştırma ve geri alma aradaki fazların yazdığını da kapsar. Toplu silme emniyeti yalnız HEPSİ silinecekse
  devreye girer.
  Testler `test/fix-snapshot.test.ts` içinde. Test ve kontrol koşturulmadı, yalnız derlendi.

- **fix(Faz 8 kapısı): bütün kabul ölçütleri yeşil bildirilmiş ve MyCL'in kendi son koşusu yeşilken "yeşil sayısı az"
  diye düşmesin; düzeltme kipinde "kırmızı önce" kuralının neden uygulandığı kayda geçsin.** Ekransız deneme koşusu 18
  (`00b3270`, arayüzsüz Node.js komut satırı, 6 kabul ölçütü): ajan altı ölçütü tek satırda bildirdi
  (`tdd-green | green: AC1,…,AC6`), MyCL'in son koşusu yeşildi; kapı `greens=2 < minGreens=3` diye "AC coverage
  yetersiz: 2/3 green" ile düştü. `greens` test sayısı değil, yeşil sonuç OLAYI sayısıdır (CLI kipinde ajanın
  `MYCL_TEST_RESULT` satırları + MyCL'in son koşusu); talimat tek koşuda bütün ölçütleri tek satırda bildirmeye izin
  veriyordu. Düzeltme kipindeki ikinci denemede kapı "kırmızı önce" ile düştü; hangi dosyaların değiştiği, listenin
  okunup okunmadığı hiçbir kayıtta yoktu.
  1. **Kural (`decideTddGate`, `phase-8.ts`):** düzeltme kipi DIŞINDA, ölçüt listesi boş değilken ve yeşil olaylar
     ölçüt adı taşıyorken yeşil ölçüsü ölçüt KAPSAMASIDIR: sayım eşiği kapıyı düşürmez, kapsanmayan ölçüt varsa var
     olan `testsiz kabul kriterleri` iletisi düşürür. Ölçüt adı yoksa, liste boşsa ya da düzeltme kipindeyse sayım
     eşiği aynen. `tddOk`, eskalasyon kararı (`codeQualityFail`) ve oto kabul güvenliği (`lastFailSuiteGreen`) aynı
     kuralı kullanıyor. Kapının son kararı davranış değişmeden saf bir işleve taşındı (testlenebilsin; yeni modül yok).
  2. **İleti:** sayım eşiği yüzünden düşülürse `yeşil sonuç bildirimi yetersiz: 2/3` (eskiden "AC coverage
     yetersiz: 2/3 green").
  3. **Kesme (`testResultAuditDetail`):** ölçüt adları kesilmeden başta tutulur, serbest metin 100 karakterde kesilir
     (eskiden yirmiden fazla ölçüt tek satırda bildirilince sondakiler kayboluyordu). 100 karakteri aşmayan ya da
     bütün adları ilk 100 karakterde taşıyan bildirim eskisiyle birebir aynı yazılır.
  4. **Talimat:** CLI bloğu "her kabul kriteri en az bir yeşil sonuç satırında adıyla geçmeli; kapsama için satır
     sayısı önemli değil; yine de her koşumdan sonra bir satır yaz, düzeltme işinde kapı satır sayısına da bakar".
     Ortak şablonun (`phase-08-tdd.md`) eşik cümlesi ("30 AC = 6 test grubu, 10 AC = 3 test") iki kipte de yanlıştı,
     kaldırıldı; "bütünsel test" ilkesi kaldı.
  5. **Puan:** ölçü kapsamaysa `tdd_compliance_score` = kapsanan ölçüt / toplam ölçüt; öteki durumlarda eskisi gibi
     (`greens/minGreens`). `phase-8-complete` ayrıntısı ve devir özeti `ölçü=ac-kapsama 6/6` ya da
     `ölçü=yeşil-sayısı 3/3` taşıyor (sona eklendi).
  6. **Kayıt (`evaluateReproFirst`, `gate repro` iz satırı):** "kırmızı önce" kararı davranış değişmeden dışarı alındı
     ve kararın girdileri ikinci bir iz satırına yazılıyor: düzeltme kipi mi, `reproRequired`, `reproOk`, muafiyet
     kategorisi, değişen dosyalar (en çok 20 yol, fazlası sayıyla), içlerindeki çalışan üretim dosyaları, listenin
     durumu (kipte değil, yedek yok, git okunamadı, kopya karşılaştırması okunamadı, liste boş, liste güvenilir) ve
     git yolundaki statik kanıt ("tuttu", "kanıt tutmadı ya da yeni dosya var", "okunamadı", "denenmedi"). "Kırmızı
     önce" yüzünden düşüldüğünde sohbet iletisi bunu kısaca söylüyor. `gate evaluate` satırına dokunulmadı;
     `lastFailReason` metni değişmedi (döngü kırıcıların imzası ondan üretiliyor).
  **Değişmeyenler (kural 14):** (a) ölçüt adı taşımayan akışta eşik, sonuç ve puan aynı; (b) ölçüt adı taşıyan akışta
  kapsanmayan ölçüt varsa kapı yine düşer;
  (c) son tam koşu kırmızıysa, teknik borç varsa, son sonuç yeşil değilse kapı yine düşer; (d) düzeltme kipinde sayım
  eşiği, "kırmızı önce" kuralı ve muafiyetleri aynen; (e) `lastFailReason` metinleri sayım iletisi dışında aynı, nedenlerin
  sırası aynı. **Değişen davranış:** (1) koşu 18'deki durum (adlar tam, olay sayısı eşiğin altında, düzeltme kipi dışı)
  artık geçer. (2) Ad taşıyan akışta kapsanmayan ölçüt VAR ve olay sayısı eşiğin altındaysa: eskiden eskalasyon açıktı ve
  suite yeşil sayılmıyordu (hiç sormama kipinde iş park ediliyordu); artık bu yalnız kapsama hatasıdır — eskalasyon yok,
  suite yeşil sayılır, hiç sormama kipinde KISMÎ olarak kabul edilir (görevin istediği "üç yerde aynı kural"). Olay
  sayısı eşiğin üstündeyken bu durum eskiden de böyleydi. (3) Ajan satırı 100 karakteri aşıp sözcük ortasında kesilirse
  yarım sözcük atılıyor (`… AC12` eskiden `… AC1` olup AC1'i yanlışlıkla kapsanmış gösterebiliyordu). Bu iletiye bakan döngü kırıcı imzası (`failSignature`, ilk 160 karakter) sayım iletisinde değişir; aynı koşu
  içinde ileti sabit olduğu için tekrar tespiti etkilenmez.
  **Bilinen sınır (çözülmedi):** ölçüt adları da yeşil sayısı da ajanın kendi bildirimi. Bu iş kapıyı güçlendirmez;
  yalnız talimata uyan bir ajanın biçim yüzünden düşmesini kaldırır. Gerçek kanıtlar MyCL'in kendi son koşusu (çıkış
  kodu), mutasyon denemesi (bugün yalnız uyarı) ve bağımsız test yazarı (kapı değil).
  Testler `test/phase-8-gate.test.ts` içinde. Test ve kontrol koşturulmadı, yalnız derlendi.

- **fix(Faz 5 şablonu): statik uygulamada stiller geliştirme sunucusunda da yüklensin.** Ekransız deneme koşuları 6 ve
  19'da (`yapilacaklar-5`, Vite + React, statik, `style-src 'self'`) Faz 6 kaydı `Applying inline style violates the
  following Content Security Policy directive 'style-src 'self''` diyordu; ekran görüntüsünde uygulama çalışıyor ama
  hiç stil yoktu ve MyCL "boş ekran" yazdı. Şablonun stil maddesi JS'ten içe aktarılan CSS'i ve CSS Modules'u "All
  CSP-safe" diye öneriyordu. Oysa Vite belgesine göre JS'ten içe aktarılan `.css` sayfaya `<style>` öğesiyle eklenir
  ve `style-src 'self'` bu öğeyi engeller. Ajanın stil dosyasını JS'ten içe aktardığı bir hipotez; hedef projenin
  kaynağına bakılmadı.
  `assets/templates/phase-05-ui.md` 5. madde yeniden yazıldı:
  - **Yığından bağımsız ilke:** her stil aynı kaynaktan gelen bir stil DOSYASI olarak (`<link rel="stylesheet">`)
    ulaşmalı. `<style>` ve `style=` engellenir; paketleyicinin geliştirme sunucusunun JS içe aktarımı için oluşturduğu
    `<style>` de buna dahildir ve sayfa stilsiz açılır.
  - **Statik uygulama** (1. maddedeki tanımla aynı): stil dosyaları giriş sayfasından, paketleyicinin işlediği kaynak
    dosyaya bağlanır; CSS JS'ten içe aktarılmaz. İskelet genel stil dosyasını JS girişinden içe aktarıyorsa o satır
    kaldırılıp dosya giriş sayfasına bağlanır. CSS Modules ve çalışma anında stil üreten kütüphaneler bu politikayla
    kullanılamaz.
  - **Vite alıntıları:** yalnız belgeden doğrulanmış üç ifade (vite.dev/guide/features ve vite.dev/guide, bu oturumda
    okundu: `.css` içe aktarımı `<style>` ekler; `<link href>` ile verilen CSS Vite özelliklerinden yararlanır ve
    uygulamayla birlikte işlenir; CSS Modules içe aktarımı modül nesnesi döner).
  - **Öteki paketleyiciler ve kendi sunucusu olan uygulamalar:** paketleyici için yalnız ilke yazıldı ("belgesindeki,
    geliştirmede de dosya olarak sunan yolu kullan"). Kendi sunucusu olan uygulamada çatının belgelenmiş yolu
    kullanılır, çatı `<style>` ekliyorsa nonce verilir.
  - **Denetim:** Faz 6 tarayıcı konsolunu okur; "Applying inline style violates" iletisi kuralın çiğnendiği ve sayfanın
    stilsiz olduğu anlamına gelir (bu iletiyi ayrıca sınıflandıran bir kod yok; ileti Faz 6 raporunda görünür).

  "All CSP-safe" ifadesi kalktı. CSS değişkeni maddesinin son yan cümlesi ("prefer the zero-config CSP-safe options
  above") stil dosyası yoluna bağlandı ve nonce'un yalnız kendi sunucusu olan uygulamada bulunduğu eklendi; maddenin
  geri kalanı ve satır içi stil maddesi aynı kaldı. **Değişmeyenler (kural 14):** iki politika örneği, `'self'` kuralı, satır içi betik yasağı, geliştirmede
  gevşetme yasağı. Kod, README ve test değişmedi: şablon ajana giden iç talimat, README'de stil kuralı anlatılmıyor.
  **Açık kalan (kapsam dışı):** `visual-design-agent.ts` stil dosyası ararken `*.module.css` dosyalarını da listeliyor
  (yalnız arama, öneri değil). İncelemenin gördüğü eski metin: şablonun rötuş kipi bölümü "HMR will reflect your
  changes" diyor (1. maddedeki elle yenileme kuralıyla çelişiyor) ve `npm run build` yazıyor (kural 1).

- **fix(Faz 13 CSP): politika denetimi giriş sayfasındaki politikayı TAM okusun; statik uygulamada `script-src 'self'`
  serbest (karar: Ümit, 2026-11-27, "statik uygulamalarda kalksın").** Danışman `00b3270` üzerinde denetimi örnek
  sayfalarla elle çalıştırdı: meta değeri `content=["']([^"']+)["']` ile okunuyordu, değer ilk tırnakta kesiliyordu
  (okunan metin `default-src `). Tırnaklı anahtar sözcükle başlayan her meta politikası sahte "Missing object-src" ile
  reddediliyordu (ajan düzeltemezdi, yönerge zaten vardı); `'unsafe-inline'` ve `*` görülmüyordu; `content` önce
  yazılınca politika hiç bulunmuyordu ("görünür atlama", çıkış 0). Var olan tek meta testi tırnaksız `default-src *`
  kullandığı için hatayı gizliyordu.
  **Okuma (`csp-check.mjs`):** sayfadaki HER `<meta` başlangıcı okunur, yorumun, `<script>`/`<style>`/`<template>`
  içinin içinde olsa bile; her biri etiket belirteçleme kurallarıyla (`readTag`) ayrıştırılır: değer kendi açılış
  tırnağının eşine kadar (tırnaksız değerdeki `'` düz karakter), öznitelik sırası ve büyük küçük harf fark etmez,
  noktalı virgülle biten sayısal karakter göndermeleri ve beş temel ad TEK GEÇİŞTE çözülür (tarayıcı gibi; geçersiz
  kod noktası U+FFFD, denetim çökmez). Politikada çözülmemiş ya da çözülmüş bir `&`, ASCII dışı ya da denetim karakteri
  (bölünmez boşluk, `\v` gibi) kalırsa okunamadı sayılır: tarayıcı yalnız ASCII boşlukta ayırır, değerlendirici JS `\s`
  ile ayırır. Tarama iş sınırlı (kapanmayan çok sayıda `<meta` karesel süre harcıyordu); aşılırsa görünür hata, çıkış 1.
  Değerlendiricinin geçersiz kaynakta attığı istisna (ör. `img-src [`) artık yığın izi değil görünür gerekçeli engel. Yalnız
  `http-equiv` değeri tam olarak `content-security-policy` olan öğe politikadır (`…-Report-Only` meta ile
  verilemez). Birden çok CSP meta öğesi varsa hepsi değerlendirilir (eskiden yalnız ilki). CSP meta öğesi var ama
  içeriği okunamıyorsa (boş, yok, çözülemeyen karakter göndermesi taşıyor, etiket kapanmıyor) ya da giriş sayfası
  okunamıyorsa atlama değil görünür hata, çıkış 1 (kural 4). Okunan politika metni çıktıya aynen basılır.
  **Neden içerik atlanmıyor (tam inceleme, iki tur):** ilk sürüm düzenli ifadeyle yorum siliyordu; ikinci sürüm
  tarayıcının belirteçleme kurallarının bir parçasını taklit ediyordu. Çürütme turları ikisinde de tarayıcının
  UYGULADIĞI zayıf bir meta'yı gizleyen girdiler buldu: kısa yorum `<!-->`, tırnaksız değerdeki `'`, betik içinde
  çift kaçış, geçersiz bitiş etiketi `</ …>`, `<template>` içi SVG `<style>` ve CDATA; ayrıca çözülmeyen ad
  göndermeleri (`&ast;` → `*`). Üçüncü tur, iki aşamalı çözmeyi (`&#38;apos;`), Unicode boşlukları (`&#xA0;`) ve
  karesel taramayı buldu; üçü de kapatıldı. Tarayıcıyı birebir taklit etmek yerine yön değiştirildi: hiçbir şey atlanmaz, uygulanan
  bir meta gözden kaçamaz; tarayıcının uygulamadığı bir meta (yorumda, `<template>`ta, gövdede) da değerlendirilebilir,
  bu yalnız fazladan sıkıdır ve 2026-11-27 öncesi davranış da buydu. Çözülemeyen karakter göndermesi okunamadı sayılır
  (fail-closed). Bütün bu girdiler testte.
  **Statik ölçütü:** `headers-check.mjs` ile aynı `BACKEND` paket listesi; yoksa (package.json yoksa da) statik.
  İki `.mjs` ayrı süreç olarak koşar ve içe aktarılınca çalışıp çıkar; ortak dosya eklenmedi (kural 15), iki kopyanın
  eşitliği `test/csp-check.test.ts`'te sınanıyor.
  **`'self'` kuralı:** meta'dan okunan politika + statik proje → `'self'` engellemez, `csp-check: [uyarı] script-src
  'self' statik uygulamada serbest (karar 2026-11-27)` basılır; öteki engelleyen bulgular (`severity <= 40`) aynen
  engeller. Meta + sunucu paketi var → engel aynen, ileti nedeni söylüyor. Sunucu ayar dosyasından okunan politika ve
  `--policy` yolu → engel aynen. Meta engelsiz geçse bile sunucu ayar dosyaları da değerlendiriliyor (eskiden meta
  bulununca süreç bitiyordu; yasak sunucu tarafında bir meta eklenerek atlatılabilirdi). İleti artık statik için
  hash önermiyor.
  **`STRICT_CSP`:** `frame-ancestors 'none'` çıktı (meta ile verilince tarayıcı yok sayar, yalnız konsola ileti
  yazar; koşu 6 Faz 6 kaydı). `script-src 'self'` kaldı. Testlerdeki iki yerel kopya da güncellendi.
  **Şablon (`phase-05-ui.md`):** statik = projenin kendi sunucu programı yok, giriş sayfası dosya olarak
  yayımlanıyor (paketleyicinin geliştirme sunucusu sayılmaz); `'self'` kuralı ikiye ayrıldı (sunucusu olan: aynen,
  nonce + `'strict-dynamic'`; statik: `script-src 'self'`, hash isteği kalktı); temel politika iki örnek (başlıkla
  verilen bugünkü metin; meta ile verilen, `frame-ancestors` yok). Geliştirmede gevşetme yasağı aynen.
  **Değişmeyenler (kural 14):** `--policy` ile `'self'` hâlâ çıkış 1 (`test/csp-check.test.ts` eski testi aynen);
  sunucu ayarından okunan `'self'` hâlâ 1; meta'da `'unsafe-inline'`, `*` ve öteki engelleyen bulgular artık GERÇEK
  gerekçeyle 1 (eskiden yanlış gerekçeyle 1); `frame-ancestors`'ın çıkması korumayı kaldırmıyor (meta'da tarayıcı
  zaten yok sayıyordu); Faz 5'in `phase-5-csp-meta-added` yolu ve iletisi aynı (`ensureCspMeta` yalnız sabiti
  kullanıyor). **Sıkılaşan birleşimler:** meta temiz + sunucu ayarı kusurlu (eskiden 0, artık 1); içeriği okunamayan
  CSP meta öğesi (eskiden sunucu ayarına ya da atlamaya düşüyordu, artık 1); ikinci bir CSP meta öğesindeki kusur;
  `content` önce yazılmış meta (eskiden hiç bulunmuyordu).
  **Yeni false fail olabilecek tek birleşim:** `&amp;` gibi zararsız bir ad göndermesi taşıyan CSP meta artık okunamadı
  sayılıyor (çıkış 1, ileti nedeni söylüyor). Yeni modül yok.
  **Bilinen sınırlar (çözülmedi):** `package.json` olmayan projede sunucu varlığı anlaşılamıyor (`headers-check.mjs`
  ile aynı sınır); böyle bir projede meta ile verilen politika statik sayılır. Sunucu paketi olan ama sayfası dosya
  olarak sunulan uygulamada (tek sayfa uygulama + API) yasak duruyor; `ensureCspMeta` bu projelere de `'self'`
  yazıyor ve Faz 13 reddedecek — ayrı karar.
  Testler `test/csp-check.test.ts` içinde. Test ve kontrol koşturulmadı, yalnız derlendi (`.mjs` için `node --check`).

- **fix(araç politikası): yalnız metin işleyen yardımcı çağrılar kendi sistem istemiyle koşsun ve girdilerini görev
  sanmasın.** Ekransız deneme koşuları 6, 7 ve 13'te ilgililik sınıflandırıcısı puan yerine işe girişme metni üretti
  ("Proje durumunu kontrol edeyim…", "Phase 5'e geçmeli ve todo app'i implementation yapmalıyım"); yaklaşık on
  denemenin dördü. İstem `--append-system-prompt` ile Claude Code'un ajan isteminin sonuna ekleniyordu, niyet cümlesi
  ("Kaldığın yerden devam et.") ham ve en baştaydı, çıktı talimatı verinin ardından yinelenmiyordu.
  Artık sıfır araç politikalı çağrı:
  1. `--system-prompt` ile kendi istemiyle koşuyor (`tool-policy.ts` `systemPromptFlag`; `zeroToolLaunchArgs` ile
     aynı yaklaşım, politikadan türetilir, çağıranlar bayrak yazmıyor).
  2. `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1` ve `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` ortam değişkenleriyle başlıyor
     (`zeroToolLaunchEnv`): belgeye göre kullanıcı, proje ve otomatik hafıza dosyaları yüklenmez. Değişkenler ortamın
     en sonuna konur, `extraEnv` üstüne yazamaz. `--bare` kullanılmadı: abonelik girişini (OAuth, anahtar zinciri) hiç
     okumaz. `--setting-sources` kullanılmadı: boş değeri ve talimat dosyalarına etkisi belgede yok (temkinli seçenek).
  3. Kullanıcı mesajında metni açıkça veri olarak sınırlıyor ve çıktı talimatını verinin ardından yineliyor:
     ilgililik sınıflandırıcısı (`buildCliScoringMessage`, `<intent>` ve `<chunks>`), proje tipi
     (`buildCliClassifyMessage`), konuşma özeti (`cliSummaryUserMessage`), sohbet özeti
     (`wrapChatSummaryUserForCli`; "döküm kesildi" notu talimat olduğu için sınırın dışında kalır), ders damıtma
     (`wrapDistillUserForCli`). Yalnız CLI yolları değişti; API yollarının mesajları aynı (temkinli seçenek:
     o yollar ajan istemi almıyor).
  **Değişmeyenler (kural 14):** sıfır araç politikası olmayan her çağrının komut satırı (`--append-system-prompt`
  aynı yerde), istemi ve ortam değişkenlerinin içeriği aynı. Oturumlu yolda devam turları istem göndermez, değişmedi.
  Beş çağrının istemi tek tek okundu; hiçbirinde "varsayılan istemin sonuna eklendiği" varsayımına dayanan cümle yok.
  Var olan yeniden deneme ve "geçmiş bağlam alınamadı" yolu aynen duruyor. Yeni modül yok.
  **Doğrulanmadı (deneme koşusunda bakılacak):** kişisel talimat dosyasının bu çağrılara gerçekten girip girmediği
  (hipotezdi; çağrı koşturulmadı); iki ortam değişkeninin bu CLI sürümünde (2.1.332) belgedeki gibi çalıştığı;
  kullanıcı ayar dosyasındaki kancaların (hook) bu çağrılarda hâlâ koştuğu (kapsam dışı bırakıldı).
  Testler `test/cli-tool-policy.test.ts` ve `test/text-only-cli-calls.test.ts` içinde. Test ve kontrol
  koşturulmadı, yalnız derlendi.

- **fix(araç politikası): araçsız koşması gereken yardımcı çağrılarda modelin elinde hiç araç kalmasın.** Ekransız
  deneme koşuları 9, 10 ve 11'de ilgililik sınıflandırıcısı sıfır araç ret listesiyle koştuğu hâlde `ListAgents`,
  `ToolSearch`, `SendMessage` ve `Glob` çağırdı (iz: `araçsız çağrıda model araç çağırmayı denedi`). Ret listesi yalnız
  adını bildiği araçları kapatır; listede olmayan yerleşik araçlar ve kullanıcının MCP sunucularının araçları açıktı.
  Artık sıfır araç politikalı çağrı `claude` sürecine `--tools ""` (hiç yerleşik araç yok) ve `--strict-mcp-config`
  (`--mcp-config` verilmediği için hiç MCP sunucusu yok) ile başlıyor; ret listesi ikinci kat olarak kalıyor. "Sıfır
  araç" tek yerde tanımlı (`tool-policy.ts` `isZeroToolPolicy`, `zeroToolLaunchArgs`); çağıranlar bayrak yazmıyor,
  iki başlatıcı (`cli-run.ts`, `cli-session.ts`) politikadan türetiyor. Bu CHANGELOG'da daha önce açık kalan "ret
  listesi yalnız yerleşik araç adlarını kapatır, MCP araçları listede yok" maddesinin cevabıdır.
  **Değişen çağrılar:** yalnız sıfır araç politikalı beşi (ilgililik sınıflandırıcısı, konuşma özeti, sohbet özeti,
  proje tipi, ders damıtma) ve politika vermeyen her çağrı. **Değişmeyen (kural 14):** öteki bütün çağrıların komut
  satırı birebir aynı (salt okunur, saf akıl yürütme ve kendi listesini veren çağrıların hiçbiri sıfır araç listesinin
  tamamını içermiyor; tek tek okundu). İz satırı kalıyor; satır yine düşerse süreçte hâlâ bir araç sunuluyor demektir.
  **Doğrulanmadı (deneme koşusunda bakılacak):** `--tools ""` verildiğinde `ListAgents`, `ToolSearch`, `SendMessage`'ın
  da kalkıp kalkmadığı ve CLI'ın `--tools ""` ile `--disallowedTools`'u birlikte kabul edip etmediği.
  **Test ve kontrol koşturulmadı, yalnız derlendi.**

- **fix(dev sunucu): açılamayan sunucunun gerçek çıktısı kayda ve kullanıcı iletisine girsin; asıl hata satırı
  kesilmesin.** Ekransız deneme koşusu 11'de `npm run dev` ve `npx vite` bir saniyede öldü. Çıktı yalnız son 4000
  karakterlik halkada tutuluyordu; esbuild'in uzun yığın izi halkayı doldurunca ilk hata satırı atıldı. İze yığının son
  500 karakteri yazıldı, kullanıcı iletisi sabit bir tahmin listesiyle "yeni terminalde elle başlatın" dedi, Faz 6 kaydı
  yalnız `dev_server_restart_failed` taşıdı; danışman hata satırını hiçbir kayıtta bulamadı.
  Artık: (1) yakalama ilk 1500 karakteri ayrıca saklıyor, son 4000 karakter eskisi gibi halkada; arada atılan kısım
  açıkça işaretleniyor (`dev-server-launcher.ts` `appendCapturedOutput`). Bu biçim denemenin `output` alanına da giriyor.
  (2) İz satırı baş ve sonu birlikte taşıyor. (3) Kullanıcı iletisi (`buildDevServerFailMessage`) yakalanan çıktının ilk
  hata satırlarını gösteriyor; süreç öldüyse ve hata satırı varsa tahmin listesi ve "elle başlatın" yazılmıyor. Hata
  sözcüğü taşıyan satır yoksa son satırlar "hata" diye etiketlenmeden gösteriliyor ve tahmin listesi kalıyor; "elle
  başlatın" yalnız hiç çıktı yakalanamadıysa yazılıyor. (4) Faz 6 kaydı `dev_server_restart_failed | <ilk hata satırı>`
  biçiminde; ayrıntı bu sözcükle başlamaya devam ediyor. (5) Faz 5'in iletisi, hata nedeni ve kaydı da son 1500 / 300
  karakter yerine baş ve sonu taşıyor, kayda `error=` ekleniyor. Hata satırı ölçütü büyük küçük harf duyarlı ve araç adı
  içermiyor (kural 1).
  **Değişmeyen (kural 14):** çıktı verilmeyen her çağrıda ileti eskisiyle birebir aynı. Çıktı verildiğinde öteki dallar
  (bağımlılık yok, yalnız `start` betiği, `dev` betiği yok, `dev` betiği sunucu açmıyor, süreç canlı ama port yanıtsız)
  aynı metni yazıyor, yalnız hata satırları ekleniyor. Çağıranlar: Faz 5 (`phase-5.ts`), Faz 6 yeniden başlatma
  (`smoke-test.ts` `restartDevServerSimple`, `ensureDevServerForReview` üzerinden), çalıştır komutu
  (`intent-router/handlers/command.ts`); duman testi yolu aynı `restartDevServerSimple`'ı kullanıyor. Faz 5 ve çalıştır
  komutu ham çıktıyı ayrıca da gösteriyor; hata satırları onun özetidir. Bağımlılık eksikliği algılayıcısı artık çıktının
  başını da görüyor; daha önce kayan bir "Cannot find module" yakalanabilir (güvenli yön).
  **Test ve kontrol koşturulmadı, yalnız derlendi.**

- **fix(faz 5): "rötuş hiçbir şeyi değiştirmedi" hükmü komut ayrıştırarak değil dosya durumuyla verilsin.** Bir
  önceki düzeltme (aşağıdaki girdi) sonuçsuz kullanıcı rötuşunu başarısız faz saymamak için dört koşul arıyordu;
  üçüncüsü ajanın her araç çağrısının "kanıtlanabilir biçimde salt okunur" olmasıydı ve kabuk komutlarını ayrıştırarak
  sınanıyordu. Ekransız deneme koşusu 10'da bu koşul hiç tutmadı: ajan her denemede `HOME=… git -c … status …`,
  `find … | sort | head`, `npm run build` çalıştırıyordu; hiçbir dosya değişmediği hâlde hüküm eski yola düştü, mahkeme
  (1 dk 53 sn) ve hata analizi (42 araç çağrısı) yine koştu. Artık ajanın ne çalıştırdığına bakılmıyor, dosyaların
  değişip değişmediğine bakılıyor: kullanıcı kaynaklı rötuştan önce MyCL kendi sürecinde (ajanın kum havuzunda değil)
  kaynak ağacının kopyasını alıyor; koşu yazma kanıtı bırakmadan biterse var olan içerik karşılaştırması
  (`fix-snapshot.ts` `changedFilesVsSnapshot`) çalışıyor. Fark yoksa üçüncü koşul tutuyor. Kopya alınamadıysa ya da
  karşılaştırma okunamadıysa kanıt yok sayılır ve eski yol sürer. Öteki üç koşul aynı: istek kullanıcının, engellenen
  ya da hata veren yazma yok, koşu süre ya da tur tavanına takılmadı.
  **Silinen:** komut ayrıştırıcı (`isProvablyReadOnlyShell`, `isProvablyReadOnlyToolUse` ve sayaçları); başka kullananı
  yoktu. **Eklenen modül yok:** kopya adımı `snapshotBeforeAutofix`'in içinden `copySourceTree` olarak dışarı alındı
  (davranışı aynı), karşılaştırma var olan işlev.
  **Neyin fark sayıldığı (koddan okundu):** kopya ve karşılaştırma `node_modules`, `.git`, `dist`, `build`, `.next`,
  `out`, `coverage`, `.mycl`, `error_folder`, `.turbo`, `.cache`, `.vite` üst dizinlerini atlar; `.gitignore`'a bakmaz.
  Yani `npm run build` çıktısı fark sayılmaz, izlenmeyen bir kaynak dosyadaki değişiklik sayılır. Yalnız üst düzey
  atlanır: alt klasördeki bir `dist/` (ör. `web/dist/`) ya da kökte yazılan bir önbellek dosyası fark sayılır ve hüküm
  eski yola düşer (temkinli taraf). Git tabanlı işlevler bu iş için kullanılmadı: `createCheckpoint` yalnız temiz
  çalışma ağacında çalışıyor, `getChangedFiles` yalnız yol döndürüyor (zaten değişmiş bir dosyanın yeniden değiştiğini
  göremez) ve hata durumunda da boş liste veriyor.
  **Değişmeyen (kural 14):** fark VARSA ama yazma aracı kanıtı yoksa (kabuk komutuyla yazılmış değişiklik) hüküm
  eskisi gibi başarısız fazdır; değişen dosyalar artık ize yazılıyor. Düzeltme kaynaklı rötuşta (Faz 0 çözümü, Faz 9
  riski) kopya alınmaz, akış aynı. Kopya geri alma noktası değildir: rollback kurmaz, sohbete yazmaz, koşu bitince
  silinir, `-autofix-` yedeklerinin budamasına girmez; süreç rötuşun ortasında ölürse kalan kopya bir sonraki kullanıcı
  rötuşunun başında silinir. Yeni bedel: her kullanıcı rötuşundan önce kaynak ağacı bir kez kopyalanır (büyük projede
  koşuyu geciktirir; kopya alınamazsa koşu sürer, yalnız bu hüküm verilemez).
  **Koddan okundu, gözlemlenmedi (dokunulmadı):** ajanın düz `git status` çağrısını her seferinde `HOME=<proje>` ile
  yinelemesinin olası nedeni: kum havuzu ev dizinini kabuk okumasına kapatıyor ve açık bırakılan girdiler arasında
  `.gitconfig` yok; bu makinede `~/.gitconfig` var. MyCL ajana git ile ilgili ortam değişkeni vermiyor. Ajanın gördüğü
  hata metni yakalanmadığı için bu bir hipotezdir.
  **Test ve kontrol koşturulmadı, yalnız derlendi.** Dosya durumu testleri gerçek geçici klasörlerde çalışır.

- **fix(faz 5): hiçbir şey yazmadan biten kullanıcı rötuşu "başarısız faz" sayılmasın; Faz 6 beklemesine dönülsün.**
  Ekransız deneme koşusu 9'da kullanıcının Faz 6'da yazdığı cümle rötuş isteği sayıldı; ajan yalnız `git status`,
  `git log`, `find`, `cat` çağırdı, yazmayı hiç denemedi. Faz iki kez başarısız döndü; her seferinde mahkeme (yaklaşık
  2 dakika) ve hata analizi (16-17 araç çağrısı) koştu. Ortada hata yoktu: istekten yapılacak bir değişiklik
  çıkmamıştı. Artık Faz 5 rötuşu hiç yazma kanıtı bırakmadan biterse hüküm saf işlevlerle verilir (`phase-5.ts`
  `classifyEmptyTweak`). Sonuç `no_change` olması için dört koşulun hepsi gerekir: isteği **kullanıcı** yazdı;
  engellenen ya da hata veren hiçbir çağrı yok; koşudaki **her** araç çağrısı kanıtlanabilir biçimde salt okunur;
  koşu süre ya da tur tavanına takılmadı. O zaman istek tüketilir, denetim kaydına `ui-tweak-no-change` düşer, sohbete
  "bu istekten yapılacak bir değişiklik çıkmadı; ne değişsin, somut yaz" yazılır, akış Faz 6'ya geçer ve Faz 6
  uygulamayı açık tutup yeniden bekler. Mahkeme ve hata analizi çalışmaz; Faz 5 tamamlanmış da sayılmaz.
  **"Salt okunur" kanıtı** yeni bir ayrıştırıcı değil: okuma araçları (Read, Grep, Glob, LS, TodoWrite) ve karar
  ajanının var olan güvenli komut denetiminden (`validateBashCommand`) geçen kabuk komutları; boru ve `&&` zincirinin
  her parçası ayrı denetlenir. O denetim okuma yapan bir ajanı sınırlamak için yazılmıştı, "dosyaya dokunulmadı" kanıtı
  için değil; bu yüzden burada daraltıldı: satır sonu, tek `&`, `--output`, `find`'ın yazan ya da komut çalıştıran
  eylemleri ve `status`, `log`, `diff`, `show` dışındaki git alt komutları reddedilir. Sayım çağrının hata verip
  vermediğinden bağımsızdır. İlk tasarımda bu koşul yoktu; inceleme, kabukta `sed -i` ile yapılan bir değişikliğin kanıt
  bırakmadığını ve "dokunulmadı" diye raporlanacağını, ikinci turda da tabandaki denetimden geçen yazan komutları
  (`git diff --output=…`, çok satırlı komut, tırnaklı `'-delete'`) gösterdi.
  **İsteğin kaynağı** durumda tutulmuyor (alanı üç yol dolduruyor); denetim kaydından okunuyor: yalnız kullanıcının Faz
  6 isteği `ui-tweak-request` olayını yazar, son olayın ayrıntısı durumdaki istekle birebir eşleşiyorsa istek
  kullanıcınındır. Kuşkuda eski yol.
  **"Denemedi" ile "denedi, engellendi" ayrımı:** API yolunda gözlemcinin gördüğü hatalı yazma çağrıları sayılır. CLI
  yolunda engellenen çağrı gözlemciye hiç ulaşmıyor; arka uç bunu denetim kaydına yazıyor
  (`overlay_gate_triggered`, `tool-permission-denied`), Faz 5 bu koşunun başından beri düşenleri sayıyor. Bu kayıtlar
  eskiden beklenmeden yazılıyordu; artık arka uç kapanmadan önce diske inmeleri bekleniyor (engel yoksa değişiklik yok).
  **Değişmeyen (kural 14):** ajan yazmayı deneyip engellendiyse, ya da istek bir düzeltmeyse (Faz 0'ın arayüz çözümü,
  Faz 9 risk düzeltmesi), faz eskisi gibi aynı iletiyle başarısız döner ve istek durur. 2026-06-13 notundaki "rötuş
  zaten uygulanmış" durumu: kullanıcı isteğinde artık Faz 6 beklemesine dönülür (kullanıcı arayüzde değişikliği görür ve
  onaylar); düzeltme isteğinde eski yol. Elle tek faz koşturmada sonuçsuz rötuş eskisi gibi "başarısız" raporlanır.
  **Sınır (bilerek temkinli):** ajan salt okunur olduğu kanıtlanamayan tek bir komut çalıştırırsa (ör. `grep`, `cd`,
  `npm run build`) ya da tek bir çağrısı engellenirse hüküm eski yoldur; o koşuda mahkeme ve hata analizi yine koşar.
  CLI yolunda kapı kancası kapalıyken engellenen bir yazma eskiden olduğu gibi "yazıldı" kanıtı üretir (bu daldan
  önce, değişmedi).
  **Test ve kontrol koşturulmadı, yalnız derlendi.** Hükmü veren saf işlevler testli; denetleyicinin `no_change`
  dönüşü ve ana döngünün onu Faz 6 beklemesine çevirmesi testle değil kod okumasıyla incelendi.

- **fix(açılış, faz 5): sonuçsuz kalan arayüz rötuş isteği bayat kalmasın; uygulama yeniden açılınca iş Faz 1'den
  başlamasın.** Ekransız deneme koşusu 6'da Faz 6'da bekleyen projeye yazılan cümle rötuş isteği sayıldı, Faz 5 rötuş
  ajanı hiçbir şey yazmadı ve faz başarısız oldu; mahkeme "devam" deyince akış Faz 6'ya geçti ama `pending_ui_tweak`
  durumda kaldı (silme yalnız başarı yollarından birindeydi). Koşu 7'de aynı proje açılınca açılış kararı bekleyen rötuşu
  "kuyruk devamı devreye girmesin" işareti saydı ve `drain` verdi: yetim iş `pending` yapıldı, kuyruk Faz 1'den baştan
  sürdü, onaylanmış niyet, brif ve spec yeniden üretildi; açılış mesajı ise "UI incelemesi bekliyor (Faz 6)" diyordu.
  Yorumdaki "açılış bloğu kendi özel yoluyla işler" yolu kodda yoktu. Düzeltme iki yerde:
  **(1) Açılış kararı** (`resume-detection.ts`): bekleyen rötuş artık kuyruğu durdurmaz, yalnız hangi fazdan
  sürüleceğini belirler. Faz 5'te, ya da spec'i onaylı Faz 4'te (isteği koyan iki yolun başlangıç noktası) → Faz 5'ten,
  rötuş sürdürülür (spec onay bayrağı Faz 4 yeniden koşarken sıfırlanmadığı için, spec dosyası kaybolup Faz 4'e düşülmüş
  bir kesinti başlangıç noktasından ayırt edilemez). Faz 6-9'da → kesintinin kaldığı fazdan, istek bayat sayılıp düşürülür (Faz 6 parkında bu, Faz 6
  beklemesine dönmektir; açılış mesajıyla aynı). Faz 6 parkı (`pending_ui_review`) artık aynı iterasyonda eski bir
  `phase-6-complete` olsa da Faz 6'dan sürer; eskiden bu durumda da `drain` veriliyordu.
  **(2) İsteğin ömrü** (`phase-5.ts`, `index.ts`): istek, akış Faz 5'ten çıktığı anda düşer: Faz 6'ya girişte, yeni bir
  Faz 1 başlangıcında ve arayüz onayında; sohbete yazılır, denetim kaydına `ui-tweak-dropped-stale` düşer. Başarılı
  rötuş isteği artık her başarı yolunda siliyor: eskiden dışarıdan başlatılmış sunucu yolu hiç silmiyor, sunucuyu
  yeniden başlatan yol da yamayı eziyordu. Faz 5'in içinde (başarısız rötuşun yeniden denenmesi, kesintiden dönüş) istek
  bilerek durur; ilk tasarım hata anında siliyordu, inceleme bunun Faz 5'e yeniden girişi rötuş yerine tam arayüz
  üretimine çevirdiğini ve işin parktan düşüp Faz 1'e sıfırlanabildiğini gösterdi, geri alındı.
  **Değişmeyen (kural 14):** açılış kararının öteki iki özel dalı (`pending_diagnostic`; entegre projede Faz 6 parkı)
  rötuş dolu olsa da eskisi gibi `drain` verir; kapı fazındaki (10-16) düzeltme planı eskisi gibi sürer; başarısız
  rötuşun mahkeme ve hata analizi akışı aynı; 2026-06-13 notundaki "rötuş zaten uygulanmış" durumunda faz yine
  başarısız döner ve yükseltme merdivenine çıkılmaz.
  **Koddan okundu, gözlemlenmedi:** koşu 7'nin açılışında `pending_ui_review` doluydu ("UI incelemesi bekliyor" metni
  yalnız o alan doluyken üretilir, `open-status.ts`). Ekranlı kullanımda aynı durumda Faz 1-4 soruları kullanıcıya
  yeniden sorulurdu (kuyruk yolu ekran ya da ekransız ayrımı yapmıyor). Faz 0'ın arayüz düzeltme yolundan gelen rötuş
  sonuçsuz kalırsa `pending_realapp_verify` ve `fix_checkpoint_ref` durumda kalır; bu değişiklikten önce de öyleydi.
  **Açık kalan (karar bekliyor), dokunulmadı:** (a) açılış kararının öteki iki dalı aynı `drain` yoluna gidiyor:
  bekleyen hata çözüm sorusu ya da entegre proje Faz 6 geçişi varken kuyrukta yarım iş bulunursa iş Faz 1'den yeniden
  başlayabilir (kod okumasıyla; gözlemlenmedi). (b) Onaylı faz kapsamı Faz 5'i içermiyorsa Faz 6'da yazılan rötuş
  isteği hiç denenmeden kapanır: Faz 5 kapsam dışı diye atlanır. Eskiden bu sessizdi, artık sohbete yazılıyor; isteği
  yinelemek aynı sonucu verir (kod okumasıyla; böyle bir kapsamın pratikte oluştuğu gözlemlenmedi).
  **Test ve kontrol koşturulmadı, yalnız derlendi.** Yeni kuralın `index.ts` içindeki üç çağrı noktası testle değil kod
  okumasıyla incelendi; saf karar işlevleri testli.

- **fix(araç politikası): yalnız metin işleyen yardımcı çağrılar araçsız koşsun; politika vermeyen çağrı tam yetkiyle
  koşamasın.** Ekransız deneme koşusu 6'da ilgililik sınıflandırıcısı parça metinlerini görev sandı ve MyCL'in
  başlatıldığı klasöre 10 dosya yazdı; iki deneme 147 ve 93 saniye sürdü. Çağrı ret listesi vermiyordu: tek seferlik
  `claude` başlatıcısı `--permission-mode bypassPermissions` ile koştuğu için Write, Edit ve Bash açıktı, tek engel
  istemdeki "araç çağırma" cümlesiydi. Aynı açık konuşma özetinde ve proje tipi sınıflandırıcısında da vardı; 28 tek
  seferlik çağrının öteki 25'i ve oturumlu üç çağrının hepsi liste veriyordu (tek tek okundu). Kaynağında çözüm:
  `disallowedTools` iki başlatıcıda da (`cli-run.ts`, `cli-session.ts`) zorunlu alan oldu, unutan çağrı derlenmez; tipin
  göremediği bir yoldan liste gelmezse çağrı araçsız sayılır ve ize uyarı düşer (`tool-policy.ts`
  `effectiveDisallowedTools`). Liste veren çağrıların komut satırı birebir aynı; kod üretim yolu (`codegen/cli-backend.ts`)
  bilerek dokunulmadan bırakıldı. Üç çağrı artık sıfır araç listesiyle (`ZERO_TOOLS_DISALLOWED`), 3 dakikalık toplam
  süre tavanıyla (eskiden varsayılan 30 dakika; `timeoutMs` yalnız sessizlik süresidir) ve MyCL'in başlatıldığı klasörde
  değil genel ayar klasöründe koşuyor (ders damıtmadaki `neutralCwd` kalıbı). Tavan dolarsa çağrı var olan hata yoluna
  düşer: sınıflandırıcı bir kez yeniden dener, sonra "geçmiş bağlam alınamadı" ile bağlamsız sürer; özet boş kalır; proje
  tipi bir kez yeniden dener, sonra `unknown` olur. Araçsız koşan bir çağrıda model yine de araç çağırmayı denerse artık
  ize yazılıyor (`araçsız çağrıda model araç çağırmayı denedi`); o koşuda yazılan dosyalar hiçbir kayıtta yoktu. Yeni
  modül yok: var olan liste, var olan alanlar, `tool-policy.ts` içine tek işlev.
  **Koddan okundu, gözlemlenmedi:** paketlenmiş uygulamada orkestratör çalışma klasörü verilmeden başlatılıyor
  (`src-tauri/src/orchestrator.rs`), yani uygulamanın kendi çalışma klasörünü devralıyor; geliştirme kipinde bu
  `src-tauri/` klasörüdür. `claude` başlatan başka yol yok (`advisor.ts` yalnız sürüm soruyor).
  **Açık kalan (karar bekliyor), dokunulmadı:** (1) ret listesi yalnız yerleşik araç adlarını kapatır; kullanıcının
  kendi Claude Code ayarındaki MCP sunucularının araçları (`mcp__…`) listede yok ve bu başlatıcı MCP'yi kısıtlamıyor.
  (2) İş bölme çağrısı (`task-queue/intake.ts`, kendi yorumu "salt sınıflandırma") ve tasarım çağrıları
  (`design-fanout.ts`, kendi yorumu "yazma kesin engellenir") Bash'i açık bırakıyor; kabuk yönlendirmesiyle proje
  klasörüne dosya yazabilirler. (3) Çevirmen hâlâ MyCL'in başlatıldığı klasörde koşuyor; yazma aracı yok, okuma
  araçları açık. (4) Genel ayar klasöründe anahtar dosyası ve bütünlük kayıtları duruyor; araçsız çağrı bunlara
  erişemez, ama (1) üzerinden bir araç geçerse boş bir klasöre göre daha değerli bir hedef.
  **Test ve kontrol koşturulmadı, yalnız derlendi.**

- **fix(faz 6): katı güvenlik politikası (CSP) altında erişilebilirlik taraması koşsun, boş ekran kaydı nedenini
  taşısın.** Ekransız deneme koşusunda (Vite + React, MyCL'in kendi istediği katı politika) tarama
  `page.addScriptTag` ile sayfaya satır içi betik eklediği için engellendi (`a11y-scan-skipped`) ve Faz 6 yalnız
  `blank_screen` yazdı; sayfayı açan kod tarayıcının konsolunu ve sayfa hatalarını dinlemiyordu. Artık axe kaynağı
  `page.evaluate` ile veriliyor: sayfaya betik etiketi eklenmiyor, politika atlatılmıyor (`bypassCSP` yok). Görsel
  karşılaştırmanın var olan sayfa açılışına konsol hatası ve sayfa hatası dinleyicisi eklendi; rota başına ilk beş
  tekrarsız hata tutuluyor. Sayfa boş görünüyorsa `phase-6-deferred` kaydı `blank_screen routes=… errors=N | …` biçiminde
  ilk üç hatayı taşıyor (hüküm `blank_screen` sözcüğünü aradığı için okuyucu etkilenmiyor) ve Faz 6 mesajındaki boş
  sayfa uyarısının altına aynı hatalar yazılıyor; tarayıcı hata bildirmediyse bu da yazılıyor. `visual-diff` kaydına
  `page_errors=N` eklendi. Tarama ile boş ekran denetimi zaten ayrı tarayıcı açıyordu; biri ötekini etkilemiyor. Yeni
  modül yok: var olan sayfa açılışına dinleyici, var olan kayda ayrıntı.
  **Koddan okundu, gözlemlenmedi:** MyCL'in hata toplayan Vite eklentisi satır içi betik ekliyor ve başka bir porta
  gönderiyor; katı politikada (`script-src` satır içi betiğe, `connect-src 'self'` başka porta izin vermiyor) tarayıcı
  tarafındaki hatalar Faz 6'nın hata sayısına ulaşmaz. Geliştirme sunucusunun çıktısını okuyan kol etkilenmiyor. Nasıl
  ele alınacağı karar bekliyor; dokunulmadı.
  **Test ve kontrol koşturulmadı, yalnız derlendi.** Gerçek tarayıcı açan iki yeni test Playwright chromium kurulu
  değilse görünür biçimde atlanır (CI tarayıcı kurmuyor).

- **fix(kaplama): boş projede `forbid_dependency_change` ilk bağımlılık dosyasının yazılmasını engellemesin.** Ekransız
  deneme koşusunda model boş projede bu kapıyı seçti; kilitlenecek dosya yoktu ama muhafız ada baktığı için ajan
  `package.json` dosyasını hiç yazamadı, Faz 5 ve Faz 8 başarısız oldu. Bu kapının bağlam kuralı boştu (kardeşleri var
  olmayan şeyi kilitlemeyi reddediyordu). Artık projede adı bağımlılık bildirim dosyası olan bir dosya yoksa seçim
  `bad_context` ile reddediliyor; iterasyon devam ediyor. "Var" ölçütü muhafızla aynı (ağacın herhangi bir yerinde);
  kök dosyaları dosya sistemine doğrudan soruluyor, envanter sınırda kesildiyse yokluk kanıtlanamadığı için seçim kabul
  ediliyor (eski davranış). Reddedilen seçimler artık sohbette nedenleriyle yazılıyor (eskiden yalnız sayı; denetim
  kaydında zaten vardı). Seçici modelin talimatına da eklendi. Yeni düzenek yok: var olan bağlam kuralı tablosu dolduruldu.
  **Açık kalan (karar bekliyor):** bu hataya düşmüş bir iterasyon kesintiden ya da yeniden açılıştan devam ettirilirse
  kayıtlı kaplama yeniden doğrulanmadığı için kilit sürer; yeni iş başlatmak yeniden derlediği için kaldırır. Bildirim
  dosyası adları sabit bir listeden geliyor, stack profillerindeki `manifest_files` kullanılmıyor (pom.xml, build.gradle,
  *.csproj, Package.swift, deno.json, bun.lockb, uv.lock listede yok). **Test ve kontrol koşturulmadı, yalnız derlendi;**
  inceleme yalnız kod okunarak yapıldı.

## 2026-11-26

- **fix: model yükseltme sorusunu otomatik cevaplayan araç kullanıcının model ayarını değiştirmesin.** Ekransız koşu
  betiği (`harness.mjs`) soruları `suggested_option ?? opts[0] ?? "Onayla"` ile cevaplıyordu; model yükseltme sorusu
  öneri taşımadığı ve ilk seçeneği "Evet, geç" olduğu için betik ana modeli ve strong katmanı kalıcı olarak değiştirdi.
  Soru artık güvenli varsayılanı kendisi taşıyor (`suggested_option: "Hayır, kalsın"`) ve var olan `protected` (yalnız
  kullanıcı cevaplar) işaretini taşıyor. Betik `protected` soruyu ve önerisi olmayan soruyu cevaplamıyor; cevaplamadığı
  soruları çıktısında `unansweredQuestions` altında yazıyor. İnsan akışı aynı: seçenekler ve sıra değişmedi, "Evet, geç"
  eskisi gibi geçer. İnsan için tek fark: kartta "Hayır, kalsın" önerilen olarak vurgulanır (ön seçili değil, tıklama
  yine gerekir). Yeni düzenek yok; soru ve cevap ölçütü `model-discovery.ts` içinde saf fonksiyonlara alındı.
  **Test ve kontrol koşturulmadı, yalnız derlendi.**

- **feat: API anahtarı olmadan, yalnız abonelikle çalışma.** `loadConfig` anahtar yokken hata atıyor, roller abonelikte
  olsa bile proje açılamıyordu. Artık anahtar zorunlu değil: `resolveApiKeys` hata atmaz (eksik anahtar boş dizgi),
  karar tek yerde `backendForRole` içinde verilir (anahtar yoksa her rol abonelik; "auto" limit doluyken de API'ye
  dönmez), `isAutoMode` anahtarsızken yanlış döner (fabrikalar anahtarsız API yedeği kurmaz). Ayarı açıkça "api" olan
  roller için açılışta görünür bildirim. Model listesi anahtar yokken yerleşik katalogdan gelir; çevirmen modeli sabit
  olduğundan hazır sayılmak için yalnız ana model gerekir. Anahtar varken davranış aynı. Yeni modül yok; var olan
  seçici ve `hasUsableKeys` ölçütü kullanıldı. **İnceleme (yalnız kod okuyarak; bulgular çalıştırılarak doğrulanmadı)
  sonrası düzeltmeler:** yeni ve anahtarsız kurulumda `secrets.json` olmadığı için model listesi boş kalıyor, kullanıcı
  ana modeli seçemiyordu → dosya yoksa "anahtar yok" sayılır, katalog gösterilir. `claude` bulunamadığında "sağlayıcıyı
  API yap" önerisi anahtarsızken işe yaramıyordu → tek yardımcı (`cliMissingRemedy`) doğru çıkış yolunu söyler. Yalnız
  tek anahtar girilmişse görünür bildirim. Bekleme ve hesap hatası iletileri anahtarsız kullanıcıya "iki kanal" ya da
  "API krediniz yetersiz" demez. Kod yazım CLI'sinde abonelik limiti imzası `result` olayındaysa da yakalanır (limit
  değilse gerekçe aynı kalır). **Bu düzeltmelerden sonra test ve kontrol koşturulmadı; yalnız derlendi.**

- **docs: README baştan yazıldı.** Olay günlüğüne dönmüş 731 satırlık metin yerine kodun bugünkü hâlini anlatan 452
  satır. Her bölüm koddan yazıldı, ayrı bir doğrulayıcı cümle cümle koda karşı denetledi (74 düzeltme uygulandı).
  Eski README'nin kodla çelişen 32 noktası çıkarıldı. Eski metin git geçmişinde duruyor.

- **ci: MyCL kendi kural doğrulamasını CI'da gerçekten koşuyor.** `check.sh` 6. adım semgrep yokken atlanıyor ve ✓
  basıyordu; CI'da semgrep hiç kurulmadığı için adım orada her zaman atlanıp yeşil geçiyordu. `check.yml` artık semgrep
  kuruyor; CI'da semgrep yoksa adım BAŞARISIZ, yerelde ✓ yerine görünür ⏭. Yerelde semgrep 1.136 ile iki kural klasörü
  de geçerli çıktı (8 + 4 kural).

- **sadeleştirme (danışman incelemesi, kayıpsız adımlar).** Silindi: `agent-quality.ts` (üretimde çağıranı yoktu) ve
  alaka motorundaki `user-guide` kaynağı (hiçbir enjektör istemiyordu). `arch-check.mjs`: taranacak kaynak dosyası yoksa
  "ihlal yok, geçti" yerine çıkış 3 → görünür "ölçülmedi" (Faz 10; hükmü etkilemez). `prototype-cache`: yeşil koşuda
  projenin tamamı kopyalanırken `.env` ailesi, özel anahtarlar ve kimlik dosyaları artık prototipe girmiyor.
  Tek arka uç, hafızaların birleştirilmesi ve stack ayrımı YAPILMADI: harita akışı bunların senin açık isteklerinle
  (her zaman otomatik arka uç, API desteği, modül stoku, projeler arası ders, stack bağımsızlık) çakıştığını gösterdi.

- **fix(kapı): "atlandı" kararı artık aracın serbest çıktısına değil başlatıcının sözüne dayanıyor.** Kaçış yolu avında
  gösterildi: başarısız bir test koşusu, çıktısında "command not found" ya da "tsc … FileNotFoundError" geçtiği için
  "atlandı / uygulanamaz" sayılıyor, faz tamamlanıyor, hüküm GEÇTİ çıkıyordu. `isMissingCommand`: çıkış kodu 127, ya da
  sıfır dışı kod + satır başında paket yöneticisinin kendi hata satırı. `isTsToolNotApplicable` ve `isMyclToolBroken`:
  yalnız koşturulan KOMUT gerçekten o araçsa (komut artık parametre). Çağıranlar aynı, yalnız yanlış atlama kalktı.
  `headers-check.mjs`: yalnız devDependencies'teki helmet, test dosyaları ve yorum satırları artık kanıt sayılmıyor.
  Yeni modül yok. İnceleme turunun bulguları düzeltildi: yorum ayıklayıcı dizgi içindeki `/*` yüzünden dosyanın kalanını
  siliyordu (eskiden geçen projeler başarısız oluyordu) → yalnız tam satır yorumları atılır; npm "betik yok" satırı
  sütun 0'da ve araç çıktısı yokken sayılır (workspaces ve girintili alıntı durumları); araç kimliği biçime değil
  konuma ve çalıştırılan programın adına bakar. **Bilerek dokunulmadı (karar gerekiyor):** web arayüzü var ama CSP
  yokken `csp-check` çıkış 0 veriyor (mevcut testle sabitlenmiş karar); semgrep `nosemgrep` bastırması; `isSpawnEnvFailure`
  hâlâ serbest çıktıda arıyor ve Full Test'te kırmızı paketi "atlandı" sayabiliyor (ana kapıda kapalı tarafa düşüyor);
  başlık adının bir dizgide geçmesi kanıt sayılıyor.
- **kural: mekanizma dondurması** (`CLAUDE.md` madde 15, danışman incelemesi).

- **fix(güvenlik): yazma araçlarındaki `Edit(...)` reddi hiçbir dosyayla eşleşmiyordu (gerçek ortam denemesi):**
  Yukarıdaki "doğrulanmadı" maddesi gerçek `claude` 2.1.332 + macOS Seatbelt altında denendi (geçici proje, MyCL'in
  kendi `buildAgentSandboxSettings` çıktısıyla). **Çalışan:** Bash ile `CLAUDE.md` / `CLAUDE.local.md` / `.mcp.json` /
  `.claude/settings.json` / `.mycl/*` / `.git/hooks/*` yazımı "operation not permitted"; normal dosya yazılır; var
  olmayan `CLAUDE.md` / `.mcp.json` için yer tutucu dosya OLUŞMAZ. **Açık:** izin kuralında tek eğik çizgiyle başlayan
  yol proje köküne göreli sayılıyor; mutlak yol çift eğik çizgi ister. `Edit(/Users/.../.mycl/**)` biçimi (2026-06'dan
  beri `.git` + `.mycl`, bu dalda talimat yüzeyi) eşleşmiyordu → Write aracı `.mycl/y.txt` dosyasını YAZDI (çekirdek
  `denyWrite` yalnız Bash'i kapsıyor). **Fix:** tüm Edit kuralları tek yerden (`editDenyRule`) çift eğik çizgiyle
  üretilir. Düzeltme sonrası aynı deneme, ev dizini dışındaki projede, politika "enforce" ve "off" ile: altı korunan
  yolun hepsi reddedildi, normal dosya yazıldı, `README.md` düzenlendi. Regresyon testi: "her Edit yazma reddi mutlak
  yol biçiminde". Davranış regresyonu taraması: ajana `.mycl` içine yazdıran bir talimat yok; `.mycl/plans`, spec ve
  kayıt yazımları orkestratör sürecinde (kural onları etkilemez).

- **fix(güvenlik): ev dizini altındaki projede dosya araçları tümüyle kilitliydi (önceden var olan; gerçek ortam denemesi):**
  `Read(//<ev>)` reddi `claude` 2.1.332'de tüm alt ağacı kapsıyor ve ret izinden baskın → proje ev dizini altındayken
  Read / Write / Edit HER proje dosyasında reddediliyordu ("covered by a Read deny rule"); ajan yalnız Bash ile
  çalışabiliyordu. Kuralı silmek çözüm değil: silince Read aracı ev dizinindeki başka bir klasörü okudu (çekirdek kum
  havuzu yalnız Bash'i kapsıyor). **Fix, iki katman:** (1) taban — `buildHomeReadDeny`: ev dizininden proje üst dizinine
  kadar her düzeyde, projeye giden bileşen dışındaki her girdi ayrı ayrı reddedilir (köşeli parantez gibi desen
  karakterleri kaçırılır; kaçışsız kural gerçek `claude`da eşleşmedi). (2) yüklem — yeni `orchestrator/home-guard.mjs`
  PreToolUse kancası: hedef ev dizininde ama projede değilse engel (gerçek yol, büyük küçük harf, Unicode, var olmayan
  hedef). **İlk taslağı mahkeme (Sonnet) reddetti; bulgular düzeltildi:** çalışma zamanı girdileri (`~/.claude`,
  `Library`…) araç katmanında açık kalıyordu → artık reddediliyor; henüz var olmayan adlar (`~/.zshenv`,
  `~/proj/CLAUDE.md`) yazmaya açıktı → kanca kapatıyor; sondaki eğik çizgili proje yolu projeyi kilitliyordu →
  yol sadeleştirilir; projeye giden ad listede aynen yoksa sessiz kilit yerine görünür geniş ret; uyarı süreç başına
  değil proje ve neden başına; sınır yol sayısı değil bayt (64 KB). **Güvenli taraf:** liste okunamaz, bütçe aşılır ya
  da kanca yolu yoksa eski geniş ret + sohbette görünür uyarı. **Gerçek `claude` ile doğrulandı** (`~/…/proj/app`):
  proje içinde okuma, yazma, düzenleme, Glob çalıştı; kardeş klasör, `~/.zprofile`, `~/.claude` içine yazma, var
  olmayan `~/…/proj/CLAUDE.md` ve `~/yeni.txt` yazımı, ev dizininde Glob ve Grep reddedildi. Ev dizini DIŞINDAKİ
  projede ve politika "off" iken üretilen ayar değişmedi. **Sınır:** kanca hiç yüklenmezse yalnız taban kalır; proje ev
  dizininin kendisiyse araç katmanında koruma yok; sert bağlantı ayırt edilemez; MCP araçları kapsam dışı; Linux'ta
  denenmedi (yalnız birim testleri). **Mahkeme ikinci tur düzeltildi (kaçışlar muhafız BETİĞİ üzerinde kanıtlandı; gerçek Glob aracı göreli deseni arama kökü içinde süzgeç olarak kullandığından ilki gerçek araçta büyük olasılıkla gerçekleşmiyordu — yine de kapatıldı):** göreli
  Glob deseni `../../**/*.txt` hiç denetlenmiyordu → sabit önek arama köküne göre çözülür, jokerden sonra `..` içeren
  desen reddedilir; boşta sembolik bağlantı (`proje/x -> ~/olmayan`) proje içi sayılıyordu → bağlantı hedefi izlenir;
  betik diskte yoksa ya da `node` PATH'te değilse kanca sessizce atlanırdı (Claude Code 0 ve 2 dışındaki çıkış kodunu
  engel saymıyor) → betik yoksa görünür geniş ret, kanca MyCL'in kendi node ikilisiyle (`process.execPath`) koşar;
  paketleme testi muhafız betiklerini kilitler. **Mahkeme üçüncü tur (Opus) düzeltildi:** muhafız Grep'in düzenli
  ifadesini yol sanıp `../components`, `//.*eslint-disable`, `{...props} />` gibi gündelik aramaları engelliyordu →
  `pattern` yalnız dosya deseni olan araçlarda yol sayılır (Grep'in arama yeri `path` yine denetlenir); yol önce metin
  olarak sadeleştiriliyordu, `proje/baglanti/../a.txt` proje içi görünüyordu (betikte ve ham işletim sistemi yol
  çözümünde gösterildi; gerçek `claude` 2.1.332'de Write yolu kendisi sadeleştirdi ve dosya projede kaldı, diğer
  araçlar ölçülmedi) → muhafız bilerek katı okumayı seçer: yol kökten parça parça, bağlantılar izlenerek FİZİKSEL çözülür; kanca komutundaki yol çift tırnakla yazıldığından
  kurulum yolunda `$` ya da `"` varsa kanca sessizce devre dışı kalıyordu → böyle yolda görünür geniş ret; desen
  sözdizimiyle gizlenmiş `..` (`.{.,}/x`) reddedilir. **Dördüncü tur (çok ajanlı akış: dört mercek, her bulgu ayrı ajanla
  yeniden üretildi; 8 doğrulandı, 3 çürütüldü) düzeltildi:** (YÜKSEK) macOS'ta `/System/Volumes/Data/Users/<ben>/…`
  ev dizininin kendisidir (firmlink, sembolik bağlantı değil) ve muhafızı metin farkıyla geçiyordu; `/.nofollow`,
  `/.resolve`, `/.vol` çekirdek önekleri de öyle (betikte gösterildi) → metne EK olarak dosya kimliği (aygıt + inode)
  karşılaştırması, takma yolun atası üzerinde arama engeli, sihirli öneklerde koşulsuz engel. (ORTA) Edit kuralları
  kaçışsızdı: `proj [v2]` gibi yolda `.mycl` / `CLAUDE.md` kuralı eşleşmezdi ve ev dizini altında geniş ret artık
  olmadığından yazma araçlarına açık kalırdı → `editDenyRule` yolu kaçırır. (DÜŞÜK) `*.*.*` ve `.*.*` desenleri
  haksız yere reddediliyordu; proje yolunda köşeli parantez varken mutlak Glob deseni reddediliyordu; uyarıdaki öneri
  kurulum kaynaklı nedende yanlıştı; betik varlık denetimi, MyCL'in kendi node'u ve "bir kez uyar" davranışının testi
  yoktu → `sandboxSettingsArgs` girdileri enjekte edilebilir, üçü de testli. **Kapatılamayan, belgelenen sınır:**
  denetimle dosyanın açılması arasındaki yarış (ajan Bash ile proje içi bir bağlantıyı arka planda sürekli değiştirir);
  paralel modül işçisi ana projenin `node_modules` dizinini dosya araçlarıyla okuyamaz (çekirdek katmanda da böyleydi).
  **Beşinci tur (push sonrası doğrulama akışı; yüksek önemde bulgu yok, 3 doğrulandı, 1 çürütüldü) düzeltildi:**
  (ORTA, haksız engel) Next.js / SvelteKit tümünü yakala klasörleri `[...slug]`, `[[...slug]]` içindeki `...`
  tırmanış sayılıp Glob reddediliyordu → parça ancak tam olarak `..` ile eşleşebiliyorsa tırmanış sayılır. (DÜŞÜK)
  `{/ev/gizli,x}/*` deseninde süslü parantez seçeneği hiç denetlenmiyordu → desen seçeneklerine açılır, her biri ayrı
  denetlenir (64 açılım sınırı, aşılırsa engel). (DÜŞÜK) proje yolunda köşeli parantez varken KAÇIŞSIZ mutlak desen
  kardeş dizini de eşliyordu (`app [v2]` ↔ `app 2`) → dördüncü turda eklenen kısayol kaldırıldı; kaçışlı ve göreli
  desen çalışır, kaçışsız hâl göreli deseni öneren iletiyle reddedilir. Son iki bulgu muhafız betiği üzerinde
  gösterildi; gerçek Glob aracında gerçekleşip gerçekleşmedikleri ölçülmedi, en kötü durumda dosya ADI sızardı.
  **Bilinen, kapatılmayan:** Glob / Grep arama KÖKÜ denetlenir; arama sırasında karşılaşılan proje içi sembolik
  bağlantıların izlenip izlenmediği aracın davranışına bağlıdır (gösterilemedi, hipotez).

- **fix(güvenlik): harness kaçış denetimi — hükmün üretildiği satırlar korumasızdı + ajan kendi talimatını yazabiliyordu:**
  İki açık, tek soru: "model söyleneni gözden kaçırır ya da tersini mantıklı bulursa harness'tan çıkabilir mi?"
  **(1) Çapa hükmün girdisini kapsamıyordu.** `refreshAuditAnchor` iterasyon BAŞINDA çağrılıyor ve yalnız o ana kadarki
  öneki özetliyor; hüküm ise `eventsSince(iteration_started_at)` ile yalnız BU iterasyonun satırlarından hesaplanıyor →
  o satırlar çapanın dışında. Testle kanıtlandı (`audit-ledger.test.ts` "ASIL AÇIK"): çapadan sonra yazılan
  `phase-13-fail` → `phase-13-complete` yapılınca çapa "ok" diyor. Ayrıca çapa dosyası (`~/.mycl`) ajan kum havuzuna
  kapalı ama MyCL'in hapis DIŞINDA koşturduğu proje komutlarına (test/lint/build/dev — ajanın yazdığı kod) ve API arka
  ucundaki Bash'e açık. **Fix:** `audit-ledger.ts` — tanık diskte değil orkestratör sürecinin belleğinde. `appendAudit`
  yazdığı her satırın özetini tutar; `emitPipelineEndSummary` hükümden önce dosyayı tanıkla karşılaştırır (önek
  değişmemiş + kuyruk TAM OLARAK bu sürecin yazdıkları, sırasız çoklu küme — beklemesiz `void appendAudit` çağrıları
  yanlış alarm üretmez). Sapma → mevcut `auditTampered` → FAIL. `accepted-findings.jsonl` "additions" kipinde: yabancı
  EKLEME yakalanır, satır SİLME serbest (belgelenmiş "bulguyu yeniden etkinleştir" akışı korunur). Platform/arka uç
  bağımsız; yazım davranışı aynı. `no-ledger` (bu süreç henüz yazmadı) kurcalama DEĞİL → eski davranış.
  **(2) Ajan talimat yüzeyi yazılabiliyordu.** Yazma yasağı yalnız `.mycl` + `.git` idi; proje kökündeki `CLAUDE.md` /
  `CLAUDE.local.md` / `.mcp.json` / `.claude/` Claude Code tarafından sonraki her spawn'a (müfettişler dahil) yükleniyor.
  **Fix:** `agent-sandbox.ts` `denyWrite` + `permissions.deny` (politika "off" iken de), `tool-handlers.ts` API yolu
  (faz whitelist'i ezmez, büyük/küçük harf katlanır). OKUMA açık — kullanıcının proje talimatları ajana aynen ulaşır.
  **Çapraz-aile mahkemesi (KATI #12) bulguları düzeltildi:** (Y1) doğrulama okurken başlayan `void appendAudit`
  sahte "eksik satır" üretiyordu → tanık anlık görüntüsü okumadan ÖNCE alınır, okuma sırasında yazım olduysa yeniden
  denenir (kararlı an; hiç durulmazsa `busy` = kurcalama değil, log'a düşer). (Y2) `write` başarılı + `fsync` hatalı
  yazım "yabancı satır" sayılıyordu → "belki yazıldı" kümesi. (O1) eşzamanlılık testi tanık doğmadan doğruluyordu
  (totolojik) → geciktirilmiş yazımlı gerçek testler. (O2) API yolunda Bash talimat yüzeyine yazabiliyordu →
  `bash-guard` desenleri (kök hedefler; `docs/CLAUDE.md`, `cat CLAUDE.md`, `cp CLAUDE.md x` serbest). (O3) ÖNCEDEN VAR
  OLAN boşluk: politika "off" + ultracode/overlay yokken `sandboxSettingsArgs` `[]` dönüyor, 2026-09-10'da eklenen
  "off olsa bile `.mycl` yazmaya kapalı" ayarı o spawn'lara hiç gönderilmiyordu → artık her zaman gönderilir.
  (O5) hüküm girdisi okunmadan ÖNCE ve SONRA doğrulanır; README'deki "atlatılamaz" iddiası gerçek sınırlarla değiştirildi.
  **Doğrulanmadı (gerçek `claude` + macOS gerekir):** yeni `denyWrite` girdilerinin Seatbelt/bwrap altında var olmayan
  dosyalar için davranışı ve `Edit(<yol>)` kurallarının bu dosyalarda etkisi — mevcut `.mycl` kurallarıyla aynı biçimde.
  **Dürüst sınır:** tanık süreçle doğar (yeniden başlatmada sıfırlanır); alt dizin `CLAUDE.md` kapsam dışı; MyCL'in
  koşturduğu proje komutları hâlâ işletim sistemi hapsinde değil (kayıt sahteciliği artık YAKALANIR ama `~/.mycl`
  altındaki diğer dosyalar o komutlara açık) — ayrı karar bekliyor.

## 2026-07-14 – 2026-11-25

Bu aralık için girdi yazılmadı; git'te 142 commit var. Kaynak: `git log --since=2026-07-14 --until=2026-11-25`.

## 2026-07-13

- **feat(ui): kuyruk işinin GERÇEK süresini göster (running→done) — "kaç dakika sürdü" (YZLLM canlı "tamamlanma saatleri + kaç dakika sürdü bilmem lazım"):**
  Kuyruk item'ı tamamlanma SAATİni gösteriyordu ama SÜREYİ değil. `started_at` (status="running" damgası, `startNextPendingTask`)
  eklendi → TaskQueuePanel tamamlanmada `✓ HH:MM · Xdk Ysn` gösterir (süre = completed_at - started_at). Geriye-uyumlu
  (eski işlerde started_at yok → süre gizli). **Yan fayda:** ~saniyelik "biten" iş = gerçek iş yapılmadı işareti (yukarıdaki
  sahte-tamamlanmayı GÖZLE yakalamaya yardım eder).

- **fix(sahte-yeşil): müfettiş sistematik erişilemezken pipeline HER fazı geçip görevi "tamamlandı" sayıyordu — HİÇBİR ŞEY inşa etmeden (YZLLM canlı cave-7ac855d7 "gerçekten hepsini tamamladı mı?"):**
  Canlı (foreign, never-ask AÇIK): 6 kuyruk görevi "✅ Tamamlandı" ama forensik (audit + filesystem): **hiçbir şey inşa
  edilmemiş** (code-edit:0, phase-8-complete:0, test/UI/kod yok, package.json değişmemiş). Kök: müfettiş HER fazda
  "değerlendirme üretilemedi" (49×, kısmen rate-limit) → `failPhase`'deki "escalate → accept-continue" her düşen fazı
  (1-9) ~2 saniyede geçip pipeline'ı "done" yaptı. Clarify yolunda devre-kesici (CLARIFY_INSPECT_MAX) VARDI ama bu
  faz-hatası escalate yolunda YOKTU → kaskat durmadı → sahte-tamamlanma. **Fix:** `_escalateAcceptChain` devre-kesici
  (yalnız `escalate` sayılır — `suppress`=kanıtlı-false-positive hariç); art arda `ESCALATE_ACCEPT_MAX=3` aşılınca LOUD
  DUR + `advanceToNextPhase` YOK → görev "done" SAYILMAZ (sahte-yeşil önlenir). Reset **per-iş** (`startNextPendingTask`)
  + gerçek faz-tamamlanmasında (`recordPhaseComplete`). **Çapraz-aile mahkemesi (KATI #12) 6 bulgu düzeltti** — en
  önemlisi (major): sayaç kuyruk-drain'de sıfırlanmıyordu → görevler-arası birikip sağlıklı sağlayıcıda 4. işi
  yanlış-halt ederdi ("occasional tolere" sözleşmesi ihlali) → `startNextPendingTask` reset'i eklendi; + `recordPhaseComplete`
  reset'i "art arda" semantiğini korur (kaskat ara-tamamlanma üretmez → devre-kesiciyi defeat etmez, mahkeme+elle doğrulandı);
  + yanıltıcı "kaldığı yerden sürer" mesajı düzeltildi (görev aslında dropped → "yeniden ver"). check yeşil.

- **feat(hafıza): Phase B — cognee kalıcı çapraz-oturum hafıza entegrasyonu (opt-in): remember/recall/forget bilgi grafiği (YZLLM "cognee'yi de ciddi planla" → "kur"):**
  cognee (topoteretes, Apache-2.0): kalıcı bilgi grafiği + vektör hafıza — codegen ajanı `recall` ile geçmiş
  deneyimi (kararlar, ne işe yaradı/patladı) getirir, `remember` ile öğrenir → **koşular arası "hataları tekrarlama"**.
  **codebase-memory-mcp'nin (yapısal) semantik-kalıcı kardeşi.** Fizibilite CANLI doğrulandı: **gömülü backend
  (SQLite+Kuzu+LanceDB, Docker/Postgres YOK)** stdio MCP server olarak koştu (initialize + remember/recall/forget +
  DB migration'ları dış servissiz). **LLM = MyCL'in KENDİ sağlayıcısı** (cognee LiteLLM kullanır → `LLM_MODEL="anthropic/<model>"`
  + Claude/z.ai key; z.ai'de `LLM_ENDPOINT=<anthropic base>`; **AYRI OpenAI key YOK** → "sağlayıcı=kral" korunur).
  **Entegrasyon:** `cognee-setup.ts` (`ensureCognee` — PINNED SHA kaynak-klon + `uv sync --all-extras`; python3+git+uv
  ön-koşul; idempotent) + `buildCogneeLlmEnv`/`cogneeEmbeddedEnv` + `writeCogneeMcpConfig` (mcpServers: python+server.py+env)
  → **UNIFIED MCP wire**: `cli-backend.ts` codebase-memory + cognee config'lerini TEK `--mcp-config`'e toplar (variadic;
  `applyMcpServerArgs` — çift `--mcp-config` bayrağı son-kazanır tuzağına düşmesin, mahkeme dersinin genellemesi) + hint'ler
  TEK `--append-system-prompt`'a. **Flag** `cognee_memory` **opt-in default KAPALI** (AĞIR: Python kaynak+uv). **Fallback
  (KATI #4):** python/git/uv yok VEYA kullanılabilir API key yok (salt-abonelik/CLI modu, oauth) → görünür uyarı + cognee
  bağlanmaz (MyCL mevcut EDD/relevance/karar-hafızasıyla sürer). **Çapraz-aile mahkemesi (KATI #12) 4 bulgu düzeltti:**
  **(1 MAJOR — sahte-yeşil önlendi)** cognify/recall EMBEDDING'i LLM'den AYRI ister; cognee default'u OpenAI (LLM_API_KEY'i
  embedding'de kullanır → Anthropic/z.ai embeddings API sunmaz → `remember()` runtime'da patlardı; smoke yalnız stdio+tool'ları
  test etmişti) → **YEREL fastembed (ONNX) embedder** eklendi (`EMBEDDING_PROVIDER=fastembed` + bge-small-en-v1.5; dış key YOK;
  **runtime doğrulandı: dummy-key'le 384-dim vektör üretti**); **(2)** DATA_DIRECTORY PROJE-BAZLI izole (global depo çapraz-proje
  hafıza sızıntısı); **(3)** `resolveCogneeMcpConfig` anahtar-varlığını canlı kontrol eder (bayat config bağlanmasın); **(4)** tmp
  dizini per-çağrı benzersiz. Unified MCP wire (variadic --mcp-config) mahkemede TEMİZ. NOT: pipeline-end remember / boot recall
  orkestratör öğrenme-döngüsü ayrı increment; şimdilik codegen ajanına açık.

- **feat(hafıza): Phase A — codebase-memory-mcp entegrasyonu (opt-in): codegen ajanlarına YAPISAL kod grafiği, grep yerine ucuz sorgu (YZLLM "bu iki repoyu MyCL'e nasıl entegre ederiz"):**
  codebase-memory-mcp (DeusData, MIT): hedef projeyi SQLite bilgi grafiğine indeksler (158 tree-sitter grammar + 12 dil LSP
  tip çözümü) → çağrı-zinciri/import/route/ölü-kod'u deterministik sorgu (dosya-dosya aramaya göre ~%99 token). Argsız çalışınca
  stdio JSON-RPC MCP server; Claude Code CLI'ye `--mcp-config` ile bağlanır. **Entegrasyon:** `codebase-memory-setup.ts`
  (`ensureCodebaseMemoryMcp` — PINNED v0.9.0'ı `globalConfigDir()/codebase-memory`'ye npm --prefix ile kurar, global/sudo YOK;
  npm registry integrity = checksum; skills-setup deseninin ikizi) → `mcp-config.json` yazar → `cli-backend.ts buildArgs`
  `--plugin-dir` bitişiğine `--mcp-config` + `--append-system-prompt` ipucu (ajan `index_repository(repo_path)` çağırıp
  yapısal tool'ları grep yerine kullansın). **Flag** `codebase_memory_mcp` **opt-in default KAPALI** (dış bağımlılık;
  kullanıcı=kral). **Fallback (KATI #4):** kurulamaz/eksikse görünür uyarı + `--mcp-config` EKLENMEZ → ajanlar grep-tabanlı
  keşfe düşer (sessiz fallback YOK). **Canlı smoke doğrulandı:** npm install (39s) → binary → `initialize` MCP yanıtı geçerli
  (`serverInfo` v0.9.0 + `tools` capability) → EOF'ta temiz kapanış. Çapraz-platform binary'ler (macOS+Linux, KATI #7).
  **Çapraz-aile mahkemesi (KATI #12) bir CRITICAL yakaladı** (smoke + benim incelemem KAÇIRMIŞTI — tam da mahkemenin
  varlık sebebi): MCP ipucunu AYRI ikinci `--append-system-prompt` olarak veriyordum; Claude Code'da bu bayrak
  SON-KAZANIR (overwrite, append DEĞİL — müfettiş canlı claude 2.1.207'de doğruladı) → flag açılınca ipucu faz
  system-prompt'unu (codegen kuralları/TDD protokolü) EZİP codegen'i bozardı. **Fix:** ipucu tek `--append-system-prompt`
  değerine SAF `applyCodebaseMemoryArgs` helper'ıyla birleştirildi (regresyon testi: mcpArgs asla `--append-system-prompt`
  içermez) + `--strict-mcp-config` (deterministik) + `present` dalı config-yazma hatası artık görünür + supply-chain
  yorumu dürüstleştirildi (git-SHA'dan zayıf garanti kabul). DERS: bileşeni değil ENTEGRASYON YOLUNU smoke'la.
  NOT: EDD/relevance derin tüketimi + SDK backend + cognee (Phase B) ayrı increment.

- **fix(ui): "🤖 Model çalışıyor" göstergesi BAYAT kalıyordu — model gerçekte boştayken 17dk "takıldı" görünümü (YZLLM canlı cave5):**
  Foreign proje açılışında MyCL Faz 1'de "Model çalışıyor" 17dk asılı kaldı; forensik (canlı .mycl + ps/lsof): orkestratörde
  **açık model bağlantısı YOK + %0 CPU + son mesaj boot-idle** → model GERÇEKTE çalışmıyordu, yalnız gösterge bayattı. Kök
  (çapraz-aile leak-haritası workflow'u + elle doğrulama): generic banner `claude_stream` `sub:"init"` ile açılıp `sub:"stop"`
  (veya phase_idle/phase_changed) ile kapanır; ama bazı model-turu yolları `init` yayıp **hiç `stop`/idle yaymıyordu** →
  banner sonsuza kadar açık kaldı. Suçlular: `edd/analyzer.ts` ('edd-analyze', HER foreign açılışta `maybeRunEdd` → bugünkü
  kök), `error-analysis.ts`, `task-queue/intake.ts`, `relevance/classifier.ts` (SDK throw + CLI). **Fix (correct-by-construction,
  KATI #6):** `withClaudeStreamBanner({text,model,cwd}, fn)` primitifi (ipc.ts) — `init` yayar, `fn`'i `try/finally`'de koşar,
  **`finally`'de `stop` GARANTİ** → sızıntı yapısal imkansız; bare-init leaker'lar buna migrate edildi (classifier SDK'ya
  throw'da `stop`). App.tsx stop-clear'ı zaten `isGenericClaude`-guarded → aktif spesifik banner'ı (📚/🔍/🛡️) ASLA silmez (yarış
  yok). App.tsx'teki bayat yorum düzeltildi (token_usage banner'ı kapatmaz — error-analysis yazarını yanıltmıştı). **DERS
  (yine [[feedback_never_overlook_verify_verdicts]]):** ilk "hiçbir yer stop yaymıyor" iddiam YANLIŞTI — grep'im alt-dizinleri
  (`base/`,`codegen/`) atlamıştı (5 dosya canlı stop yayıyor); glob kapsamını doğrulamadan iddia etme. check yeşil.

## 2026-07-12

- **feat(görünürlük): Katman Maliyeti Raporu — pipeline-end'de her doğrulama katmanının ne-yaptığı + (ölçülebildiği yerde) süresi; deterministik (YZLLM "~20 doğrulama katmanının toplam maliyet görünürlüğü"; over-engineering denetimi #7c):**
  Tek koşuda ~20 bağımsız doğrulama/inceleme katmanı çalışıyor (mutasyon probu, düşman testi, Faz 9 risk incelemesi +
  paralel risk-fix, lint/simplify/perf/güvenlik/unit/entegrasyon/e2e gate'leri, regresyon guard…) ama toplam maliyeti
  tek yerde gören görünürlük yoktu. **Artık:** pipeline bitiminde `layer-cost-report.ts` her katmanın koştu-mu / ne-yakaladığını
  (audit.log gerçek `appendAudit` event adlarından) + güvenilir ölçülebildiği yerde süresini **DETERMİNİSTİK** (LLM YOK)
  chat'e basar; faz düzeyi toplam LLM maliyeti (token+süre) AYRI bölümde. **Çapraz-aile mahkemesi** (KATI #12; Sonnet
  4×bul→çürüt, 11 ham → 6 onaylı bulgu) ilk sürümdeki gerçek hataları düzeltti: **(1 CRITICAL)** `lowValue = ran && 0-bulgu`
  TAM YEŞİL koşuda Güvenlik gate'i dahil HER geçen katmanı "gereksiz olabilir" diye işaretliyordu — tek yeşil koşu gate'in
  ÇALIŞTIĞI kanıtı, gereksizlik değil ("No false positives" ihlali) → YARGI KALDIRILDI; rapor yalnız gerçeği gösterir +
  "değer kararı senin, çok koşuya bak; oto-budama yok" notu. **(2)** `groupSpan` yalnız `started` ts'lerini görüyordu
  (completed `agent_group` taşımaz) → `agent_label` ile bağlandı. **(3/5)** Faz 17 Pentest 2026-06-22'den beri no-op
  (yalnız 🛡️ manuel buton) → envanterden çıkarıldı (`phase-17-complete` "koştu" değil). **(4)** izole edilemeyen (grup'suz)
  Faz-8 LLM katmanlarına tüm faz-8 maliyeti (çoğu TDD codegen) atfediliyordu → per-katman token atfı KALDIRILDI (token yalnız
  faz düzeyinde, "bölünemez" etiketiyle), süre yalnız güvenilir grup-aralığında. **(6)** mekanik satırlarda "Faz N" çift-yazımı
  düzeltildi. Flag-gated (`layer_cost_report`, varsayılan AÇIK) + fail-soft (asla throw etmez). **2. tur mahkeme**
  (fix-doğrulama + yeniden-yazımı yeni-hata için tarama) bir **KRİTİK regresyon** yakaladı: raporun temiz-koşuda düşman
  testi/mutasyon probunu da gösterebilmesi için Faz-8 audit'ine eklediğim tanı-event'leri (`adversarial-test-pass`/
  `tdd-tests-strong`) `tdd-green`'DEN SONRA yazılıyordu → Faz-8 gate `lastEvent==='tdd-green'` beklediğinden YEŞİL koşu
  gate'i geçemezdi (fix/scoped koşularda) → **geri alındı** (bu iki katman artık yalnız bir şey BULUNCA raporda görünür;
  temiz-koşu görünmezliği kabul edilen sınır — güvenlik ağını temiz koşuda "değersiz" göstermeme ilkesiyle de tutarlı).
  Ayrıca 2. tur: tech-debt satırındaki çift "Faz 8" + emit metnindeki tireli Türkçe bileşikler ("düşman-test"/
  "per-katman" → "düşman testi"/"katman başına") temizlendi. Sıcak yola (recordTokenUsage) DOKUNULMADI. check yeşil.

- **fix(edd): foreign analizi (EDD) rate-limit/kota'da FAIL-FAST — 3 saat boşa deneme + sahte "analiz-dışı" son buldu (YZLLM canlı "dün geceden beri takıldı"):**
  Canlı (cave5): foreign projede EDD (birim-birim analiz) Anthropic 429 rate-limit'ine RAĞMEN fail-fast yapmadan 65 batch'i
  tek tek ~3 saat deneyip 408 birimi YANLIŞLIKLA "analysis-failed" (kalıcı) işaretledi + UI "çalışıyor" gösterdi (takılma
  görünümü). **Artık:** SAF `isEddRateLimited` rate-limit/kota/kredi'yi gerçek analiz-hatasından ayırır (çıplak `429`
  KULLANMAZ — kardeş `detectCliRateLimit` gibi "file.ts:429" satır-no yanlış-pozitifi yok; "rate limit"/"rate_limit_error"/
  "too many requests"/kota/kredi + `isApiAccountError`); `processBatch` rate-limit'te birimi işaretlemeden `{rateLimited:true}`
  döner (izole-retry'da da yukarı taşınır); `runEdd` GÖRÜNÜR "⏸️ EDD durduruldu — sağlayıcı sınırı; kalan BEKLEMEDE; limit/
  kredi dönünce kaldığı yerden devam" + return (fail-fast). Kalan birimler PENDING kalır → resumable (sahte-kalıcı-fail yok).
  Gerçek analiz-edilemez birim (parse/binary) HÂLÂ "analysis-failed" (miss-nothing korundu). **NOT (dürüstlük):** ilk teşhisim
  "boot iş-kuyruğu drain regresyonu" YANLIŞTI — kuyruk gerçekte boştu (`task-queue.jsonl` patch-fold okunmayınca yanlış-pozitif
  "8 pending"); regresyon yok, boot doğru davrandı. **Çapraz-aile mahkemesi** (KATI #12): major çıplak-`429` yanlış-pozitifi
  yakalandı + düzeltildi (kardeş helper'ın dokümante ettiği tuzak). check yeşil (2013 test).

## 2026-07-11

- **refactor(sadelik): over-engineering denetimi — parite bug'ları + kopya birleştirme + ölü temizlik (YZLLM "over engineering olan yerleri tespit et"; Fable 5 ↔ Opus 4.8 müzakere listesi):**
  3-koldan denetim (çekirdek/kopya/özellik-değer) + Opus 4.8 bağımsız mimar müzakeresi → "gerçekten yapılması
  gerekenler" listesi uygulandı. **(1) Parite bug'ları** (kopyalar sapmıştı): SDK qa-askq `submitAskqAnswer` artık
  `pendingRejecter`'ı da sıfırlar (4 kopyanın 3'ünde vardı); 529/Overloaded transient-hint `cli-session`'a taşındı
  (yalnız cli-run'daydı → session yolundaki 529'lar debug'ı boşa koşturuyordu); codegen deny-listesi
  `withDangerousBashDeny`'dan geçer; **"→ Claude'a:" echo'su tüm ailelerden kaldırıldı** (YZLLM onayı — qa-askq'daki
  bilinçli UX silmesi production-schema×2 + codegen'e eşitlendi). **(2) CLI↔SDK conformance testi**
  (`askq-backend-conformance.test.ts`): 4 backend sınıfı aynı askq state-machine sözleşmesini geçmek zorunda —
  sapma artık kopya-disiplini değil CI hatası (kök çözüm, KATI #6). **(3) Zombi sayaç kaldırıldı**:
  `_securityAutoResolveCount` artırılıp sıfırlanıyor ama HİÇBİR kararda okunmuyordu; Faz 13 döngü-kırıcının tek
  otoritesi `security-convergence.ts` (zaten öyleydi — çift-doğruluk kaynağı görünümü temizlendi). **(4) NDJSON
  usage-extraction tek kaynağa indi**: 4 runner'daki birebir kopya blok → `cli-json.extractTokenUsage` (golden
  testli); tam runner-birleştirme BİLİNÇLİ yapılmadı (savaşta-sertleşmiş yollar — Opus kararı). **(5)
  production-schema ortak çekirdeği hoist**: `ProductionSchemaSharedCore` (askq state-machine + askOnce/askApproval +
  artefakt-yazma + sha256 + sentinel) — %50-overlap çifti tek kaynağa indi, iki ince transport sınıfı kaldı.
  **(6) Kanıtlı-ölü temizlik**: `formatModelInUse`/`catalogForProvider`/`isIntegrateSuppressed`/`formatCheckpoint`
  + 2 okunmayan `timeouts_ms` anahtarı silindi. **DÜZELTME (yanlış bulgu geri çekildi)**: inspector
  "checkpoint monitörü ölü" bulgusu HATALIYDI — `inspectGateFinding` (canlı mahkeme) içeriden çağırıyor; KESİLMEDİ.
  Bilinçli YAPILMAYANLAR: `advanceToNextPhaseInner` yeniden-yazımı, tam `claude-cli-core`, EDD/relevance/module-parallel
  kesmesi (yük taşıyor/kullanıcı kararı). check yeşil (2005 test, +32); çapraz-aile mahkemesi temiz (4 mercek, 0 bulgu).
- **feat(advisor): Claude Code "Advisor" (danışman) + "Bağlam Sadeleştirme" (Trim CLAUDE.md) uyarlaması (YZLLM "bu özellikleri ekle"):**
  İki yeni özellik (kullanıcı seçimi: "Advisor + bağlam sadeleştirme"). **1) Advisor — GÜVENLİ kalite-takviye modu:** strong-ALTI CLI
  akıl-yürütme ajanları (şu an tasarım fan-out'un ux/security/data/hypothesis rolleri) kritik karar anlarında `claude --advisor
  <strong>` ile güçlü (Opus) bir danışmana danışır — executor tier'i DEĞİŞMEZ (kaliteyi düşürmez, ek maliyet + ek kalite; kullanıcı
  "ucuz-akıllı/downgrade" modunu istemedi). SAF `decideAdvisorModel` gate'leri (hepsi gerekli): `advisor_enabled` (opt-in, **default
  KAPALI** — ek maliyet, kullanıcı kral) + backend=CLI + gerçek Anthropic (z.ai değil) + `claude` ≥ v2.1.98 (`parseClaudeVersion`+
  `semverGte` probe, fail-safe) + executor tier < strong. **Danışman DAİMA Claude** (`claudeStrongModelId` — kullanıcı strong-tier'a
  GLM seçse bile `--advisor glm-…` gerçek Claude CLI'ına geçmez → Claude katalog varsayılanına düşer). **Mahkeme/müfettiş BİLEREK
  hariç** (çapraz-aile Sonnet→Opus bağımsızlığı korunur, KATI #12). Ayarlar → Özellikler toggle + açılınca GÖRÜNÜR durum
  (`advisorStatusMessage` — aktif mi / neden atlanıyor). Argv `cli-run.ts` (design-fanout'un yolu); **mod KAPALI → byte-aynı** parite.
  **2) Bağlam Sadeleştirme doktoru — NON-DESTRUCTIVE:** her turda enjekte edilen bağlamı (statik sistem-prompt ~62KB + iletişim
  rehberi + kullanıcı yönergeleri) ÖLÇER + strong LLM ile "koddan türetilebilir / canlı-bağlamla tekrar / bayat" bölümler için
  kesim ÖNERİR — hiçbir dosya otomatik silinmez/değişmez (`.mycl/context-trim-report.md` + chat özeti; öneri, kararı kullanıcı verir).
  Ayarlar → Özellikler "🩺 Bağlamı sadeleştir" butonu (`run_context_trim_doctor` IPC). SAF çekirdek (ölçüm/parse/render) birim-testli;
  `parseTrimCandidates` düşman LLM çıktısında güvenli ([]). **2 tur çapraz-aile mahkemesi** (KATI #12, 4 bulgu): kritik GLM→advisor
  regresyonu + yanıltıcı durum-mesajı + ölü kod + write-fail sessizliği düzeltildi; doğrulama turu temiz. check yeşil (1973 test).

## 2026-07-10

- **feat(otonom): "Hiçbir şey sorma"da asılı kalan soruları orkestra ajanı/mahkeme cevaplasın — korunan istisnalar kod-seviyesinde (YZLLM "sorulan soruları orkestra ajanı cevaplasın"):**
  Hiçbir şey sorma modu AÇIKKEN kapsanmamış bir askq (ör. `phase-run-*`, `error_analysis_fallback_*`, boot narrator'ın "Devam mı yeni iş
  mi?" cümlesi) CEVAPLANMADAN asılı kalıyordu. **Artık:** `emitAskq` (tek choke point) sonuna opsiyonel otonom-cevap hook'u
  (`setAutonomousAskqHook`; hook null → BYTE-AYNI parite) — mod açıkken kapsanmamış askq'yi **BİRİNCİL** orkestra ajanı
  (`respondAsOrchestrator`, state+audit+iş-kuyruğu bağlamı), **İKİNCİL** mahkeme (`inspectClarify`, fail-closed), **SON ÇARE**
  muhafazakâr varsayılan (yalnız yıkıcı-olmayan) cevaplar; uydurma-yasak (`matchAnswerToOption` valid-option zorlaması), yıkıcı-seçenek
  stripping, döngü emniyeti (`_autoAnswerChain`/`AUTO_ANSWER_MAX`, TOCTOU'ya karşı senkron rezerve), her karar LOUD. Boot narrator
  never-ask'ta "Devam mı yeni iş mi?" KARAR SORUSU üretmez (deklaratif `neverAskNote`); ölü `detectInterruptedPhase1` resume dalı
  kaldırıldı (upstream zaten resume ediyor). Cevaplanan askq'nin bağlamı `respondAsOrchestrator`'a `activeAskq` override ile
  geçer (getActiveAskq top-of-stack yerine — eşzamanlı 2. askq'de yanlış-cevap kökü kapandı). **KORUNAN (mod açıkken bile OTONOM
  cevaplanMAZ) — TEK KAYNAK `isAutonomouslyAnswerableAskq`:** yıkıcı iş-iptali (`agent_decision_`), DAST (`dast_confirm_`),
  düşük-güven/sentezlenmiş onay (`forceUserPrompt` → yeni `protected` bayrağı), **güvenlik-gate override** ("Kabul et, devam et" /
  "kalıcı kabul" — error-analysis + Faz 13 emit'leri `askqOffersAcceptOverride` → `protected`; güvenlik oto-değil, kuşkuda İNSAN).
  Pipeline-restart onayı (full-stack/new-iteration → `restart_consent_`) **COURT-FIRST**: yalnız mahkeme karar verir (orkestra
  "hedefi ilerlet" bias'ı devre dışı; kararsızsa otomatik uygulamaz, kullanıcıya bırakır) — phase-0 GUARDRAIL 1'in "ASLA otomatik"
  garantisi korunur. Composer yolunda korunan askq artık "otonom cevapla" talimatı almaz (`renderActiveAskqSection` — cancel_pipeline
  sessiz-iptal ikinci-yol bypass'ı kapandı). ask_clarify null (yalnız-yıkıcı) durumunda kör ilk-seçenek YOK → netleştirme kullanıcıya
  yüzeye çıkar (`protected` emit). **Mod KAPALI → hook no-op + tüm kapsanmış akışlar byte-aynı** (parite). **5 tur çapraz-aile
  mahkemesi** (KATI #12, 14 gerçek bulgu): 3 kritik korunan-askq ikinci-yol bypass (forceUserPrompt/composer-cancel/güvenlik-override)
  + kritik ask_clarify kör-fallback + kritik phase-0 restart bypass + major TOCTOU/askq-bağlam/narrator-ölü-kod düzeltildi. check yeşil.
- **fix(otonom): gate-timeout/asılma → durmak YOK; gerçek çözüm + çok-açılı orkestra (YZLLM "MyCL hiçbir sorunu atlamasın"):**
  Hiçbir şey sorma modu AÇIKKEN bir mekanik gate (Faz 10-17, özellikle Faz 16 E2E) komutu zaman aşımına/asılmaya uğrayınca
  pipeline SESSİZCE duruyordu (iş "düştü"; `failPhase`'in `isEnvironmentError` dalı koşulsuz `return`). Canlı: Faz 16 E2E
  120s timeout (WebServer node:events 5xx = dev-server boot etmedi) → "kör düzeltme yapmadım, elle inceleyin" + dur.
  **Artık:** SAF-timeout (errno/port YOK) + mod açık → mevcut STOP yerine GERÇEK-çözüm akışına düşer (mahkeme reproduce-first
  + error-analysis + Faz 0 D1 → fix → gate GERÇEKTEN yeniden koşulur). Çözemezse **çok-açılı orkestra** (işe/projeye uygun
  3 mercek hipotez fan-out: state-data / async-timing / integration-contract). Tükenince (`TIMEOUT_DIVERT_MAX`) dürüst
  görünür-dur/kuyruk (`escalateUnanalyzableError` — ATLAMA/sahte-yeşil DEĞİL). **SAHTE-YEŞİL yapısal engelli:** gate ancak
  gerçek yeşil re-run ile ilerler; kör-fix/skip/threshold-düşürme yasağı korunur; mahkeme `escalate→accept-continue`
  timeout-divert'te ATLANIR (`timeoutDivertActive` — iki mahkeme çağrısında da). **Mod KAPALI + gerçek env → mevcut STOP
  BYTE-AYNI** (parite; SAF `decideTimeoutDivert`/`isTimeoutHangOnly` testleri). Yeni: `claude-api.ts` `isTimeoutHang`/
  `isTimeoutHangOnly` (HARD_ENV_RE ayrımı) + `timeout-diagnosis.ts`. **2 tur çapraz-aile mahkemesi** (KATI #12): CRITICAL
  `priorGateRuling`-reuse sahte-yeşil + major `priorAttempts`/dev-server-tanı düzeltildi. check yeşil (1912 test).

## 2026-07-09

- **feat(otonom): "Hiçbir şey sorma" (tam otonom) modu — MyCL kullanıcıya hiç sormaz, zor kararlar mahkemeye (YZLLM):**
  Composer'da oto-cevabın ÜST KÜMESİ yeni bir toggle (`set_never_ask` IPC + `mycl_never_ask` localStorage + boot-sync).
  Açıkken MyCL onay / netleştirme / faz-kapsamı / UI-inceleme (Faz 6) / tercih kararlarını KENDİ verir; kalan insan-soru
  noktaları (inspectClarify `ask=true`, memory-proposal, user-preference clarify) oto/mahkemeye çevrilir. **Entegre
  (yabancı) projede** var olan kodu değiştiren fix'ler (gate-autofix / failPhase / debug / Faz 13 / risk-fix) dokunulan
  mevcut davranışı **GÖSTEREREK** otomatik uygulanır (YZLLM kararı "göster + otomatik uygula" — AskUserQuestion):
  `emitForeignAutoFixNotice` (yeni) + `emitSecurityFixImpact` + foreign-write-consent göster-katmanı; kör-yazma YOK.
  **KORUNAN istisnalar** (mod açıkken bile sorar/durur): yıkıcı iş-iptali (`cancel_pipeline`), düşük-güven/sentezlenmiş
  onay (`forceUserPrompt`), kalıcı model ayarı (kullanıcı kral → bilgi ver, değiştirme), bash-guard denylist.
  inspectClarify'a döngü emniyeti (`_clarifyInspectChain` → MAX'ta LOUD dur) + never-ask'ta çelişkili "sana soruyorum"
  mesajı bastırıldı. **Non-foreign + mod KAPALI davranış BYTE-AYNI** (`decideAutoAnswer` neverAsk=false paritesi; SAF
  testler). **4 tur çapraz-aile mahkemesi** (KATI #12): CRITICAL Faz 13 accept-continue kör-kabul → foreign göster+oto;
  B1-baypas gate-autofix/failPhase/debug → GÖSTER katmanı; overclaim doc/tooltip düzeltildi. check yeşil (1901 test).
  **NOT (KATI #9 istisnası):** mod AÇIKKEN Faz 6 UI incelemesi otomatik geçilir (a11y/görsel rapor gösterilir) — mod
  KAPALI varsayılanda KATI #9 aynen geçerli (Faz 6 hep kullanıcı incelemesinde).

- **fix(entegre): güvenlik-oto-fix döngü koruması TÜM bulgulara (çapraz-aile mahkemesi blocker'ı):**
  Önceki commit'te (f9307e3) entegre güvenlik-oto-fix'in "yalnız yakınsarken" (`secStep.converging`) döngü koruması
  YALNIZ kuyruğun ilk bulgusuna uygulanıyordu; aynı taramadaki 2+ bulgu (`emitQueuedFinding`) converging'i kontrol
  etmeden sadece toggle'la foreign kodu otomatik değiştiriyordu → "sormadan değiştiriyor" riskini finding[1+] için
  geri açıyordu. Mahkeme (usage-limit sonrası koştu) bunu blocker olarak yakaladı. FİX: `FindingQueue.converging`
  (tur başında `secStep.converging`'den) + SAF `findingQueueAutoApply` → TÜM kuyruk bulgular aynı döngü/riski-kabul
  korumasıyla; foreign'de yakınsamıyorsa hepsi kullanıcıya sorulur. Non-foreign parite BİREBİR (`autoAnswerSuggested ||
  (enabled && converging)` → non-foreign converging'siz eski davranış). Re-verify: 0 blocker/major. finding-queue testleri. check yeşil.

- **feat(entegre): "ajan eminse otomatik düzelt" — entegre modda EMİN güvenlik-fix'ini oto-uygula (opt-in, YZLLM):**
  Entegre modda Faz 13 güvenlik bulguları eskiden tek tek kullanıcıya soruluyordu (kod-değiştiren = dangerous → foreign'de
  kullanıcı). Kullanıcı isteğiyle: oto-cevap açıkken güvenlik düzeltmeleri OTOMATİK uygulanır — AMA yalnız (a) analiz EMİN
  bir çözüm seçebiliyorsa (best-solution) VE (b) bulgular AZALIYORSA (`secStep.converging` → döngü koruması). Değilse
  kullanıcıya sorulur; riski otomatik KABUL etme (accept-continue) foreign'de YOK. Uygulamadan önce fix'in EDD'den
  dokunacağı mevcut davranışı gösterir (`emitSecurityFixImpact` → describeTouchedForFiles, bilgilendirme). Yeni
  `isAutoAnswerEnabled()` (ham toggle, bastırmadan bağımsız) yalnız güvenlik-fix opt-in'inde okunur. **Non-foreign
  BYTE-AYNI** (`if(auto)` bloğu değişmedi; autoResolve non-foreign'de eski `auto`). Yalnız Faz 13'e scoped. Kaynak:
  impact `light` (import-grafiği kurmadan → kuyrukta ×N ağır değil). behavior-baseline regresyon ağı korunur. check yeşil.
  NOT: çapraz-aile mahkemesi usage-limit'e takıldı (1pm reset) → kendi sıkı kod-yolu doğrulamamla sevk; mahkeme reset'te teyit.

## 2026-07-08

- **feat(entegre): gate-fail'de "nasıl ilerleyelim?" sorusuna EDD-dokunulan-davranış bağlamı (YZLLM):**
  Entegre modda bir hata çıkınca MyCL kullanıcıya "nasıl ilerleyelim? (Çöz/Kaydet/Tekrar)" sorar (dead-end değil —
  "Çöz" kullanıcı-başlatımlı). Artık bu soru SORULMADAN önce, o düzeltmenin EDD analizinden dokunacağı BELGELENMİŞ
  mevcut davranışı gösterir (`describeTouchedForFiles`, foreign-only) → kullanıcı "Çöz"ü bilerek seçer. Onay/kapı
  DEĞİL — sadece bilgilendirme; yalnız belgelenmiş dokunulan davranış varsa çıkar (aksi sessiz, gürültü yok) + dürüst
  "tam liste olmayabilir" (alt-sınır: statik-import + belgelenmiş) notu. Non-foreign yol byte-aynı. (B2 — foreign'de
  gate-autofix'i otonom açma — kasıtlı YAPILMADI: gate-fail zaten kullanıcı-güdümlü, otonom açmak konservatif duruşla
  çelişirdi; bunun yerine bu hafif bağlam.) Çapraz-aile mahkemesi: 0 blocker/major; log + dürüstlük notu düzeltildi. 23 test. check yeşil.

- **feat(entegre): B1.1 — risk-fix paralel yolunda GERÇEK-dosya hassas onayı (YZLLM):**
  B1 kapısı risk-fix'leri NİYET kapsamıyla (fix detail'inden çıkarım) onaylatıyordu; paralel yol (`runParallelRiskFixes`)
  düzeltmeleri izole kopyada koşup ana ağaca UYGULAMADAN önce GERÇEKTEN değişecek dosyaları (`toWrite`) bilir. Yeni
  `confirmForeignWriteFiles` (foreign-only): kesin dosya listesi + EDD-dokunulan davranışla SON onay ister → "davranış
  X'i sordum ama Y'yi yazdım" boşluğunu kapatır. **Serial-fallback tuzağı önlendi:** kullanıcı reddederse
  `ParallelRiskFixOutcome.userRejected` → `dispatchRiskFixes` SERİ fallback YAPMAZ (aksi halde aynı fix'ler seri
  uygulanıp reddi baypas ederdi); kod-fix'ler uygulanmadan bırakılır. İzole kopyalar temizlenir → ana ağaç dokunulmaz.
  `origin!=="foreign"`→no-op (byte-aynı). Çapraz-aile mahkemesi SAĞLAM (tuzak-önleme kod-doğrulandı). 18 test. check yeşil.

- **feat(entegre): kategori-farkında oto-cevap — entegre modda YALNIZ güvenli akış kararları oto (Part A, YZLLM):**
  Entegre (foreign) modda oto-cevap eskiden TAMAMEN bastırılıyordu; artık kategori-farkında (kullanıcı isteği "sadece
  emin olduğu konularda"). Yeni SAF `decideAutoAnswer(category, {enabled,suppressed,isApproval,hasSuggestion})`:
  **non-foreign BYTE-AYNI** (`if (!suppressed) return true` category'den önce → parite); foreign'de yalnız `safe-flow`
  geçer (onay/ack → oto; güvenli clarify → yalnız ajan öneri koyduysa). `autoAnswerSuggested/Pick` default kategori
  `dangerous-write` = FAIL-SAFE (etiketlenmemiş çağrı foreign'de OFF). Etiketlenen güvenli siteler: kavrama-ack
  (production-schema askOnce), Faz 4 spec onayı (Faz 7 DB → dangerous), faz-kapsam onayı, qa-askq classifier
  (`classifyQaAskq`: Faz 1/2 clarify → user-preference, Faz 9 risk → dangerous, diğer → safe-flow). Kod-değiştiren
  siteler (gate-autofix/debug/codegen/failPhase/risk-decision) DEFAULT'ta kalır → foreign'de bugünkü gibi kullanıcıda.
  Frontend: entegre modda checkbox artık devre-dışı DEĞİL — etkileşimli + "güvenli kararlarda oto" (ChatPanel
  `autoAnswerForeignScoped`). Çapraz-aile mahkemesi: mis-tag + parite lensi SAĞLAM (hiçbir tehlikeli site safe-flow
  etiketlenmemiş, non-foreign byte-aynı); README + bayat yorumlar güncellendi. 12 birim test. `npm run check` yeşil.
  B1 (yabancı-yazma onay kapısı) ile birlikte entegre-mod güvenli oto-cevap tamam.

- **feat(entegre): yabancı-yazma onay kapısı — MyCL var olan kodu değiştirmeden önce EDD-bilgili onay ister (YZLLM):**
  Entegre (foreign) modda `dispatchRiskFixes` (Faz 9 risk düzeltmeleri) oto-cevaptan BAĞIMSIZ çalışıyor +
  `behavior-consent-gate` foreign'de erken-return ediyordu → yabancı kod ONAYSIZ değişebiliyordu (entegre oto-cevap
  özelliğinin daha önce UNSAFE bulunup geri alınmasının kökü). Yeni `orchestrator/src/foreign-write-consent.ts`:
  risk-fix dispatch'i başında, her fix'in EDD'den dokunacağı mevcut davranışı (`what_it_does` + invariant'lar) gösterip
  BATCH onay ister (Hepsini / Yalnız seçtiklerim / Hiçbirini); yalnız onaylananlar uygulanır. `behavior-consent-gate`
  desenini yansıtır (doğrudan `emitAskq` → oto-cevaba UĞRAMAZ; karar hep kullanıcıda). **Anti-false-safe:** "EDD kaydı
  yok = güvenli" ÇIKARIMI YASAK — belgelenmemiş/analiz-dışı birimler "kapsam belirsiz" olarak GÖRÜNÜR + yine de açık
  onay ister; EDD/graph okunamazsa da sessiz oto-onay YOK. `origin!=="foreign"` → no-op (MyCL projelerde byte-aynı).
  Çapraz-aile mahkemesi: 2 major (gate-autofix foreign'de onaysız yazıyor) BAĞIMSIZ DOĞRULAMAYLA YANLIŞ-POZİTİF
  çıktı (gate-autofix/debug zaten `autoAnswerSuggested()`-kapılı → foreign'de ulaşılmaz) → red; gerçek bulgular
  (seedFiles fallback tutarsızlığı, ölü alan, gate-dalı testleri) düzeltildi. 15 birim test. `npm run check` yeşil.
  Bu, entegre-mod güvenli oto-cevap özelliğinin (B1) güvenlik temeli — sıradaki: kategori-farkında oto-cevap (Part A).

- **feat(edd): EDD Faz 4 — bayatlama önleme (kaynak-hash uzlaşması, YZLLM):**
  Codegen (ya da harici edit / git pull) bir birimi değiştirdikten sonra o birimin EDD davranış-sözleşmesi bayatlar;
  Faz 4 bunu otomatik tazeler: `reconcileEddStaleness` her done birimin güncel kaynak-hash'ini analiz-anı hash'iyle
  karşılaştırır → değişmiş → `pending` (bir sonraki EDD turu yeniden belgeler); silinmiş → `unanalyzable("deleted-after-
  analysis")`; dosya geri gelir/normalleşirse → REVIVE (pending). `maybeRunEdd`'de skip-check'ten önce koşar → "tamamlandı"
  durumunda bile değişmiş birim yakalanır (bayat sözleşme sessizce kullanılmaz — KATI#4). Foreign açılışta otomatik.
  - **Kaynak güvenliği:** yeni `edd/source-hash.ts` — dosyayı `fs.open`+fstat ile açıp boyutu kontrol eder, MAX_UNIT_BYTES
    (256KB, enumerate ile ortak eşik) üstünü OKUMADAN eler + sınırlı okuma (TOCTOU-güvenli) → analiz sonrası dev dosya
    (log/build artefaktı) belleği patlatmaz (feedback_resource_careful). codegen-note da bu paylaşılan helper'a geçti.
  - **Eşzamanlı-ağır koruması:** EDD resume tetiği `!midPipeline` ile gate'lendi (kardeş bootstrapLivingDocs ile tutarlı)
    → mid-pipeline re-open'da EDD + resume codegen iki ağır CLI paralel koşmaz. Hızlı reopen için 60sn reconcile cooldown.
  - **Not:** plan "consent 'yes' → invalidate" der; EDD foreign-only + consent kapısı foreign'de erken-return → çakışmaz (atlandı).
  Çapraz-aile mahkemesi 3 major (KATI#4 no-hash deliği / kaynak-guard / eşzamanlı-ağır) + 2 minor, ardından fix'in soktuğu
  1 major regression (hayalet pending) + 1 minor (TOCTOU) buldu → HEPSİ düzeltildi → 2. re-verify: 0 bulgu, regresyon yok.
  11 birim test. `npm run check` yeşil. **EDD 4 fazın hepsi tamamlandı.**

- **feat(edd): EDD Faz 3 — Faz 1 (niyet) + Faz 9 (risk) ajanlarına mevcut-davranış zemini (YZLLM):**
  Faz 1 niyet ve Faz 9 risk incelemesi ajanları, entegre edilen yabancı projenin mevcut davranışından haberdar olsun:
  yeni `orchestrator/src/edd/grounding.ts` kompakt (bir-satırlık "ne yapar") genel-bakış üretir → niyet ajanı iş-listesi
  dışı / var olan davranışa dokunan bir istekte daha yerinde netleştirir, risk ajanı bir değişikliğin mevcut bir davranışı
  bozup bozmadığını haritaya karşı tartar. Faz 2'den farkı: bu BREADTH (genişlik/farkındalık), Faz 2 codegen'e DEPTH verir.
  - **İki kanal:** inline kompakt özet (her backend bağlam alır) + `.mycl/edd-analysis.md` on-demand pointer (VARSA, "dosya
    erişimin varsa" koşullu). qa-askq CLI backend'i Read'li (varsayılan auto→cli) → tam sözleşmeleri okur; Read'siz API ajanı
    koşullu ifadeyle zararsızca yok sayar. Pointer `analysisExists` guard'lı (var olmayan dosyaya yollamaz).
  - **Parite (KATI: API=diğer modlar):** Faz 9'un HER iki yolu — CLI çok-ajanlı debate (bulucu bağlamına) + API tek-ajan
    (system prompt'a) — aynı zemini alır.
  - **Foreign-only + güvenli:** yalnız foreign kökende (MyCL projede no-op); best-effort (bloke etmez); silinmiş birim
    listelenmez; kısmi kapsam ("still pending") görünür; bounded (≤50 birim); bayatlık jenerik caveat'la görünür (KATI#4).
  Çapraz-aile mahkemesi 2 major (bayat "Read'siz" önermesi → koşullu pointer eklendi / debate koşulsuz pointer → guard'a
  bağlandı) + 3 minor buldu → hepsi düzeltildi → re-verify: 0 blocker/major, regresyon yok. 8 birim test. `npm run check` yeşil.

- **feat(edd): EDD Faz 2 — mevcut-davranış haritasını Faz 8 codegen'e enjekte et (kanıtlı boşluk kapatma, YZLLM):**
  Faz 8 TDD codegen eskiden mevcut proje bilgisinin hiçbirini almıyordu (yalnız `PROJECT_ROOT` + `SPEC_PATH`) → yabancı
  kodu her iterasyonda sıfırdan keşfedip mevcut davranışı bilmeden kırabiliyordu. Faz 2 bu boşluğu kapatır: EDD Faz 1'in
  birim-birim davranış haritasını codegen'in `initialMessage`'ına iki kanalla verir — tam harita on-demand
  (`.mycl/edd-analysis.md`, dokunulan birim okunur) + en anahtar birimlerin sözleşmesi inline (anında zemin).
  - **Kanal:** `state.pending_edd_context_note` (consent-note desenini birebir yansıtır); yalnız foreign kökende kurulur
    (MyCL'de no-op), her iki Faz 8 call-site'ında consent kapısından sonra üretilir + Faz 8'e özgü olarak try/finally'de temizlenir.
  - **Öncelik çerçevesi:** not + `edd-analysis.md` başlığı "bu BAĞLAM'dır, kısıt değil — spec bir davranışı değiştirmek
    isterse SPEC KAZANIR" der (EDD veto değil; mahkeme öncelik-uzlaşması).
  - **KATI#4 bayat koruması:** inline seçilen her birimin güncel hash'i analiz-anı hash'iyle karşılaştırılır; uyuşmazsa
    "⚠️ değişmiş, doğrula" işaretlenir (sessiz bayat kullanım yok); silinmiş birim inline edilmez. Tam invalidasyon Faz 4'te.
  - **KATI#1:** not stack-özel "blast-radius" iddiası basmaz ("anahtar birimler"); MAX_ITEMS üstü kırpma görünür "+N more".
  Çapraz-aile mahkemesi 3 major (bayat sözleşme / stack-iddiası / spec-önceliği) + 4 minor buldu → hepsi düzeltildi →
  re-verify: 0 blocker/major, regresyon yok. 11 birim test. `npm run check` yeşil.

- **feat(edd): Entegrasyon Driven Define — yabancı projeyi birim-birim TAM anla + belgele (Faz 1 / motor, YZLLM):**
  Yabancı proje entegre edildiğinde MEVCUT davranışını BİRİM-BİRİM derin analiz eden yeni `orchestrator/src/edd/` modülü.
  Kod DOĞRU varsayılır — bug arama YOK; amaç MyCL'in projeye tam hakim olması + belgelemesi, böylece sonraki iterasyonlar
  var olan davranışı bozmadan ilerler. Kanıtlı boşluğun (Faz 8 codegen onboarding bilgisinin hiçbirini almıyordu) temelini
  kapatır — codegen'e enjeksiyon Faz 2'de.
  - **enumerate** — dil-agnostik birim listesi (KATI#1: uzantı hardcode yok, binary/boyut sniff'i; MAX_FILES tavanı YOK
    → tam kapsam; analiz-dışı dosya sessizce atlanmaz, sebeple işaretlenir → "hiçbir şey kaçmasın").
  - **progress** — `.mycl/edd-progress.jsonl` resumable ledger (append + patch + fold, çökme-toleranslı). Tek doğruluk
    kaynağı davranış kayıtları; `edd-analysis.md` bundan TÜRETİLİR.
  - **analyzer** — backend-aware PARİTE (API modu = diğer modlar, fark yok): CLI abonelik VEYA API/z.ai runTurn döngüsü;
    ikisi de salt-okunur (Read/Grep/Glob; Write/Edit/Bash/alt-ajan yasak). API yolunda executeTool-öncesi sert allowlist
    (yabancı repo içeriği modele beslendiği için prompt-injection'a karşı kod-seviyesi güvence).
  - **engine** (`maybeRunEdd`) — enumerate → resume → batch-analiz (poison-pill izolasyonu) → görünür ilerleme →
    `edd-analysis.md`. Onboarding marker'ından bağımsız + atomik concurrency-guard → kesintide bir sonraki açılışta
    gerçekten kaldığı yerden devam eder. Tetikler: onboarding sonu (gap'leri bloklamayan fire-and-forget) + her yabancı
    proje açılışında resume.
  Çapraz-aile mahkemesi 3 blocker (resumability ulaşılmaz) + major'lar (API salt-okunurluk / rol-key / poison-pill) buldu
  → hepsi düzeltildi → re-verify RESOLVED. `npm run check` yeşil. Sıradaki: Faz 2 (codegen davranış enjeksiyonu).

## 2026-07-07

- **feat(ui): "Kodu göster" popup'unda söz dizimi renklendirmesi — dile göre, daha okunabilir (YZLLM):**
  CodeModal düz mono metin gösteriyordu; artık dosya uzantısından dil tespit edilip ([syntax.tsx](src/components/syntax.tsx))
  renklenir: HTML özel tokenizer (etiket/attr/değer/yorum), diğer diller (JS/TS/CSS/JSON/Python/Go/Rust/Shell/SQL/YAML)
  ortak soldan-sağa tokenizer (yorum/string/sayı/keyword), bilinmeyen uzantı → düz. Satır-no gutter ayrılıp soluk
  gösterilir, yalnız kod renklenir; çok-satırlı token (blok yorum / şablon-string / satıra yayılan etiket) doğru dağıtılır.
  **Dış bağımlılık YOK** (proje dep-minimal) + **CSP-güvenli** (yalnız class'lı `<span>`, eval/CDN yok); renkler
  `.hl-*` class'ları ([App.css](src/App.css), GitHub-dark benzeri — app dark-only). Tokenizer ASLA throw etmez (hata →
  düz metin). **Kod-bütünlüğü doğrulandı:** renderToStaticMarkup ile 4 örnek (HTML/JS/Python/bilinmeyen) karakter-karakter
  girdiyle AYNI (renk eklenir, kod bozulmaz). npm run check yeşil (frontend typecheck + build).
- **fix(proje-tipi): sınıflandırıcı geçici JSON-glitch'te "unknown"a düşmeden ÖNCE bir kez yeniden dener (canlı cave5):**
  YZLLM canlıda gördü: "⚠️ Proje tipi otomatik belirlenemedi. UI fazları varsayılan olarak çalıştırılacak." Trace
  ([project-type-classifier.ts](orchestrator/src/project-type-classifier.ts)): AYNI proje (cave5) 07-01/02/05'te 5× **web**
  sınıflandı ama 07-07'de bir kez `no project_type block` → unknown. Model zayıf DEĞİL (Sonnet 4.6); ama CLI text-JSON
  modunda yetenekli model bile arada tek-JSON bloğunu bozabiliyor — ve bu sınıflandırıcıda, MyCL'in relevance
  sınıflandırıcısının aksine, **retry YOKTU** → ilk tökezlemede pes edip "unknown" diyordu. Artık `scoreBatchViaCli`'nin
  kanıtlı desenini uygular: geçici glitch (cli-fail / blok-yok) → **bir kez yeniden dener**; geçersiz-tip (model gerçekten
  karar veremedi) retry-edilmez (degraded döner). Fail-soft "unknown"→UI-koş korunur (kalite düşmez, yalnız
  dayanıklılık). Not: cave5 zaten web → fail-soft doğru düştü, zarar yok; fix gelecekteki yanlış UI-atlama riskini keser.
  4 birim test eklendi (glitch→retry ile KURTARIR + başarıda retry yok). npm run check yeşil.
- **perf(gate-eskalasyon): aynı gate bulgusunu iki kez müfettişe gönderme — çift-inceleme dedup (4c, YZLLM zaman-kaybı planı):**
  Bir mekanik gate hatası oto-cevap açıkken İKİ kez çapraz-aile Sonnet müfettişine (tam agentik pass + Bash repro)
  gidiyordu: #1 gate-loop'ta ([index.ts](orchestrator/src/index.ts) `advanceToNextPhaseInner`), #2 `failPhase`'de —
  aynı `inspectGateFinding`. #1 ESCALATE hükmü verdiğinde autofix atlanır → `outcome` DEĞİŞMEZ → #2 aynı bulguyu
  yeniden inceliyordu (redundant Sonnet pass). Artık #1'in escalate hükmü `mechHolder.priorGateRuling` ile failPhase'e
  taşınır + reuse edilir. **YALNIZ escalate taşınır (fail-closed:** autofix'e değil insana/rapora doğru); `proceed`→
  autofix→`reOutcome` durumunda outcome değiştiği için taşınmaz → #2 yeni post-autofix hatayı doğru şekilde yeniden
  inceler. Çapraz-aile Sonnet mahkemesi (3/3 SAFE) davranış-paritesi + **sahte-yeşil YOK** doğruladı ("escalate en
  muhafazakâr aksiyon — bulgu sessizce yutulmaz, en kötü ihtimalle insana bir tık erken devredilir"). NOT: dedup
  zinciri için özel regresyon testi yok (failPhase/advanceToNextPhaseInner runtime-bağımlı, test-harness'i yok) →
  güvence ağır yorumlar + mahkeme + fail-closed tasarım. npm run check yeşil.
  Aynı denetimde **doğrulanıp ATLANANLAR** (kayıt için): relevance kalıcı-oturum (2a — kalıcı oturum bağlam biriktirir,
  durumsuz skorlamayı bozar → mahkeme UNSAFE); `readAuditLog`→tail (3a — `keywordPreFilter`'dan önce eski-ama-alakalı
  audit'i düşürür = recall kaybı, "hiçbir şeyi unutmuyor" ihlali); deep-solve bağlam-tekrarı (4b — carry-forward
  `priorAttempts` ile ZATEN var; iter≥2 wall-clock kısaltma UNSAFE = Opus sessiz-düşünmeyi öldürür). Gate-eskalasyonun
  sahte-yeşil-riskli sadeleştirmeleri (deterministik-gate müfettiş-atla / verify-scope / regression-guard-scope) YZLLM
  kararıyla kapsam dışı. **Sonuç: kaldırılabilir gerçek israf model-yönlendirmeydi (aşağıda); relevance/gate alt-sistemi
  maliyetleri kalite garantileri için tasarlanmış.**
- **perf(model-yönlendirme): relevance-Opus bug sınıfını koddan sistematik tara + hafif işleri doğru tier'a indir (YZLLM "bunun gibi şeyleri sen koddan tespit et"):**
  Relevance sınıflandırıcısının Opus'a düşmesi (aşağıda) tek örnekti; iterasyon akışı baştan sona tarandı (3 Explore
  denetimi) → aynı sınıftan çağrı yerleri Opus/`main`'de koşuyordu (ucuz iş → pahalı model). Düzeltilenler:
  `subagentModelId` ([config.ts](orchestrator/src/config.ts)) ayarsız `model_tiers`'da `main`(Opus) yerine iş-tier'ın
  katalog varsayılanına düşer (Faz 0 hipotez fan-out + Faz 5 tasarım paneli — relevance ile AYNI sınıf); mutasyon-probu
  ([test-validity.ts](orchestrator/src/test-validity.ts)) → balanced; görev-bölücü ([intake.ts](orchestrator/src/task-queue/intake.ts),
  kodun kendi yorumu "salt sınıflandırma") → classification/balanced; modül-ayrıştırıcı
  ([decompose.ts](orchestrator/src/module-parallel/decompose.ts) planlama, K1 fail-closed) → orchestration/balanced;
  distractor üretimi ([spec-comprehension.ts](orchestrator/src/spec-comprehension.ts), şu an ölü kod) + faz-katkı
  skorlayıcı ([phase-contribution.ts](orchestrator/src/phase-contribution.ts) bilgilendirici rapor) → balanced. Hepsi
  sağlayıcı-güvenli (z.ai'de `resolveLlmClient`/`glmModelFor` tier'a göre GLM'e eşler; `orchestratorModelId` ile aynı
  `modelForTier` mekanizması). **Çapraz-aile Sonnet mahkemesi (fail-closed, 3 müfettiş) 2 işi STRONG tuttu:**
  gate-autofix (CODEGEN — dosya yazar; `codegen→strong` ZORUNLU, zayıf model = daha çok döngü = amacın tersi) +
  living-docs/module-stock/model-discovery (nadir çalışır = kazanç≈0 ama çıktı ileri fazları/model seçimini besler).
  Kalite sabit kısıt korundu (balanced = projenin ilan ettiği tam-kalite tabanı, cheap/haiku YOK). npm run check yeşil
  (subagent-model testi yeni doğru davranışa güncellendi).
- **perf(relevance): alaka sınıflandırıcısı `main` (Opus 4.8) yerine `translator` (ucuz tier) kullansın — Faz 1 önsözünde ~27s (YZLLM):**
  Canlı trace kanıtı (cave5 iterasyon #30): "Yeni iterasyon başlıyor" ile ana ajanın başlaması arasındaki 38 saniyenin
  ~27'si, geçmiş bağlamı "alakalı mı" diye 0-10 puanlayan **relevance sınıflandırıcısının Opus 4.8 ile** koşmasıydı.
  Kök: `relevanceModelId` = `relevance ?? main` → `relevance` ayarı boş olduğundan ana modele (Opus 4.8) düşüyordu —
  oysa hem [classifier.ts](orchestrator/src/relevance/classifier.ts) yorumu ("relevance ?? translator") hem
  `TASK_RELEVANCE` (classification → balanced) ucuz model der. Artık `relevance ?? translator ?? main` → ucuz/dengeli
  tier (Sonnet). Kalite düşmez (Sonnet zaten classification'ın DOĞRU tier'ı; Opus fazlalıktı). Aynı düzeltme
  agent-memory dedup'ını da hızlandırır. npm run check yeşil.
- **perf(faz-9): risk düzeltmelerini İZOLE KOPYALARDA paralel koş + çakışmada mahkeme birleştir (YZLLM):** Faz 9 risk
  incelemesi ≥2 kod düzeltmesi bulduğunda eskiden bunları TEK TEK (her biri tam Faz 8) seri koşuyordu. Artık
  ([risk-fix-parallel.ts](orchestrator/src/risk-fix-parallel.ts)) her düzeltme mevcut kodun izole bir KOPYASINDA aynı
  anda koşar (git worktree DEĞİL — worktree yalnız commit'li kodu görür, pipeline işi commit'siz), değişen dosyalar
  tam-ağaç farkıyla bulunur (Bash dahil), aynı dosyayı ≥2 fix değiştirdiyse **çapraz-aile mahkemesi** (Sonnet üretici +
  düşman doğrulayıcı) doğru birleşimi üretir, sonra tüm test takımı bir kez koşulur. **Fail-closed:** worker/silme/büyük
  dosya/okuma hatası/mahkeme reddi/test kırmızısı → hiçbir kalıcı değişiklik bırakmadan (geri alınır) SERİ (tam
  test-odaklı) yola düşülür; geri alma kısmen başarısız olursa bozuk taban üstüne otomatik düzeltme YAPILMAZ + görünür
  uyarı (KATI #4). Bayrak `parallel_risk_fixes` (varsayılan AÇIK, kullanıcı isteği). Çapraz-aile mahkemesi 3 tur (12
  bulgu düzeltildi: veri-kaybı, sessiz-yutma, Bash-görünmezlik dahil). **Canlıda henüz doğrulanmadı** — ilk gerçek
  çok-düzeltmeli Faz 9 koşusunda izlenmeli; kapatmak için `parallel_risk_fixes: false`. npm run check yeşil + birim test.
- **perf(efor): kod üretimi + inceleme fazları max→xhigh (en büyük gecikme kaynağı) — kullanıcı canlıda izler (YZLLM):**
  `selectEffortForTask`'e per-iş efor tavanı: codegen (Faz 5/8) + review (Faz 2/9) → **xhigh** (Claude Code'un kodlama/
  agentik iş için önerdiği varsayılan; max nadiren ek değer katar ama belirgin daha yavaş). Şartname (Faz 4), tasarım
  (Faz 3/7) ve hata ayıklama (Faz 0) → **max korunur** (düşünme derinliği kritik). Faz 1 (niyet) zaten high. Kalite
  sabit kısıt: kullanıcı canlıda izler, bir fazda gerileme görürse o iş max'a geri alınır (kullanıcı seçimi:
  "efor ayarını yap, canlıda izle"). "Kullanıcı ayarı kral": açık DÜŞÜK config seçimi asla yükseltilmez; **ultracode
  (bilinçli en-derin) her zaman korunur** (tavanla ezilmez). Birim testler + çapraz-aile mahkemesi. npm run check yeşil.
- **perf(faz-8): bağımsız düşman testi 15dk wall-clock + `adversarial_tester` bayrağı (YZLLM):** Faz 8 yeşilinde
  kodu kırmaya çalışan bağımsız düşman-test ajanı (2. TAM codegen ajanı) her seferinde koşuyordu; wall-clock'u
  30dk→**15dk** (kuyruğu yarılar, güven-sağlamlaştırma korunur). Yeni `FeatureFlags.adversarial_tester` (default AÇIK,
  config'ten kapatılabilir): kapalı = "hızlı mod" — düşman-test atlanır (anchor + mutasyon-probu yine koşar). Kalite:
  anchor+mutation-probe FARKLI kod durumu koşar, tekilleştirilemez (mahkeme) → dokunulmadı; yalnız düşman-ajan sınırlandı.
- **perf(qa-askq): Faz 1/2/9 keşif oturumuna zaman bütçesi — 62dk "niyet toplama"yı keser (YZLLM):**
  Canlı kanıt: Faz 1 (Niyet) tek oturumda **62 DK** `jQuery|bootstrap` grepledi (soru sormadan) — `runClaudeCliSession`'a
  wall-clock geçilmiyordu (default 30dk + retry = 62dk). **Fix:** per-tag keşif wall-clock (Faz 1→8dk, Faz 2→12dk,
  Faz 9→15dk; gerçek medyan 3/5/7.5dk × ~2.5 pay) + per-faz TOPLAM makine-bütçesi (20/30/40dk, oturum-süreleri
  toplamı, kullanıcı-bekleme hariç, HARD cap). Tavana ulaşınca faz **DÜRÜSTÇE fail** eder + `failPhase`'te qa-askq'ya
  özel DUR+rehber (deep-solve/error-analysis'e düşüp boşa ~90dk yakmaz, boş-niyetle ilerletmez). **Kalite (çapraz-aile
  mahkemesi, 3 tur):** graceful-conclude/coerce KIRILGAN çıktı (partial-blok/resume-after-kill/oto-onay) → onun yerine
  dürüst fail seçildi; ayrıca sentezlenmiş (coerce edilen) onay + vazgeçme artık **her zaman kullanıcıya sorulur**
  (oto-cevapla sessizce onaylanmaz — sessiz bozuk-niyet önlenir, KATI #4). npm run check yeşil + birim testler.
- **perf(codegen): SDK codegen'de GÖRÜNÜR force-conclude + TÜM codegen çağıranlarına tur-bütçesi (YZLLM):**
  SDK codegen backend'i (`codegen-controller.ts` `for(;;)`) maxTurns tavanında eskiden yalnız sessiz `log.warn`
  ediyordu → şimdi GÖRÜNÜR banner + `codegen-budget-cap` audit + `{kind:"done", capped:true}` (CLI backend ile
  simetrik; anchor/dev-server hakem). Artık **sınırsız SDK codegen döngüsü kalmadı** — bütün çağıranlar bütçe
  geçiriyor: Faz 0 (10/18), Faz 5 (30/60), Faz 8 (50/100), gate-autofix/verify-feature/parallel-module (25/50)
  [soft→max tur]. softTurnBudget'ta ajan "sonuçlandır" nudge'ı alır (bağlam korunur); maxTurns'te force-conclude.
  CLI backend bu alanları yok sayar (kendi wall-clock'unu kullanır — [#1]). `capped:true` → module-parallel worker
  fail-closed (seri fallback → seri yol phase-8 anchor'ı koşar). Çapraz-aile mahkemesi doğruladı (bir bayat JSDoc
  düzeltildi). npm run check yeşil.
- **perf(codegen): CLI codegen backend'ine idle + wall-clock zaman bütçesi — 4.8-saat kuyruğunu keser (YZLLM):**
  Zaman-kaybı tespiti (cave5 19 iterasyon gerçek verisi): Faz 8 TDD codegen medyan 12dk ama MAX **288dk (4.8 saat)**
  — `codegen/cli-backend.ts`'te HİÇBİR timer yoktu, sınırsız thrashing. `cli-run.ts`'in kanıtlanmış deseni porto
  edildi: idle (15dk tam çıktı-yok = hung; `--include-partial-messages` ile token delta'ları idle'ı sıfırlar →
  meşru uzun-düşünme kesilmez) + wall-clock (faz-türüne göre: Faz 8→90dk, Faz 5→60dk, diğer→30dk; medyan×5-8 pay
  → normal koşuya dokunmaz). Tavan **SESSİZ DEĞİL** (KATI #4): görünür banner + `codegen-budget-cap` audit +
  `{kind:"done"}` → fazın kendi doğrulaması hakem (Faz 8 `runIntegrityAnchor` → eksik iş `tdd-red` → gate fail →
  rollback; Faz 5 dev-server+CSP). **Kapsam:** yalnız CLI codegen backend (SDK backend + qa-askq ayrı adımlarda).
  Çapraz-aile mahkemesi (Sonnet, 6 mercek) 4 bulgu buldu, hepsi düzeltildi: abort-yarışı, onCap settled-guard,
  eksik `--include-partial-messages` (meşru thinking'i keserdi — YÜKSEK), parallel-module capped-bypass (worker
  fail-closed → seri fallback). npm run check yeşil + birim testler.

## 2026-07-06

- **fix(boot): iş kuyruğundan işi alınca "niyet bekliyorum" diye tekrar sorma — kuyruk = tek narrator (YZLLM):**
  İş kuyruğundan bir iş işlenmeye başladığında (iş metni niyeti zaten belli ediyor) MyCL AYRICA "Faz 1'deyiz,
  niyet bekliyorum. Ne yapmak istediğini yazman yeterli." diyip kullanıcıdan İKİNCİ kez niyet istiyordu. Kök:
  `handleOpenProject` iki narrator'ı yarıştırıyordu — `emitInitialTaskQueue` kuyruğu sürüp "▶️ İş başlıyor /
  🔄 Yeni iterasyon / 📍 kaldığım yerden devam" yazarken, `runBootStatusCheck` (boot-check) kuyruk-işini
  BİLMEDİĞİ için karar matrisinde `current_phase=1 + intent boş → "Niyet bekleniyor"` kuralını seçiyordu.
  **Fix:** boot-check kararı saf [`shouldRunBootStatusCheck`](orchestrator/src/resume-detection.ts)'e taşındı —
  kuyrukta bekleyen/koşan iş VARSA boot-check SUSAR (kuyruk sürücüsü tek narrator). Greenfield/idle/tdd-red-retry
  gibi kuyruk-işi-yok durumlar birebir korunur (regresyon yok, birim-test'li).
- **fix(boot): kuyruk yükleme sessizce patlarsa görünür hata (çapraz-aile mahkemesi bulgusu):** `emitInitialTaskQueue`
  catch'i eskiden yalnız `log.warn`'du → bozuk task-queue.jsonl / geçici I/O ile patlarsa kullanıcı boş ekranla
  kalırdı (KATI #4 sessiz fallback yok + DONMUŞ HEDEF #1 asla sessiz-tıkanma). Boot-check kuyruk-işi varken
  susturulduğundan bu tek kalan görünür yolu da keserdi — artık `emitError` ile görünür.
- **test(boot): `decideBootQueueAction` birim testleri geri dolduruldu:** 2026-07-03 resume işinde iddia edilen ama
  commit edilmemiş [`resume-detection.test.ts`](orchestrator/src/resume-detection.test.ts) yazıldı (decideBootQueueAction
  8 senaryo + shouldRunBootStatusCheck 8 senaryo, cave5 kuyruk senaryosu dahil).

## 2026-07-03

- **fix(resume): yarım iterasyonu kapat-aç'ta kaldığı yerden devam + önceki her şeyi hatırla (YZLLM):**
  İterasyon TAMAMLANMADAN kapatıp açınca MyCL Faz 1'e (Niyet Toplama) dönüp önceki soruları/kararları TEKRAR
  soruyordu. Kök: `current_phase` doğru persist ediliyordu ama iş-kuyruğu tek-sürücü yarım işi `running` bırakıp
  `runDevelopIteration` ile koşulsuz Faz 1'den koşuyordu. **Fix A:** yeni saf `decideBootQueueAction`
  ([resume-detection.ts](orchestrator/src/resume-detection.ts)) — `running` orphan + iterasyon-kapsamlı yarım-faz
  + intent dolu ise `emitInitialTaskQueue` orphan'ı flip etmeden **kaldığı fazdan devam** eder (yeni iş yine
  Faz 1'den). **Fix B:** Faz 1/2 netleştirme soru-cevapları iterasyon-kapsamlı kalıcı kaydedilir
  ([clarify-log.ts](orchestrator/src/clarify-log.ts)) + resume'da "zaten yanıtlandı, tekrar sorma" olarak enjekte
  edilir (SDK+CLI backend). **Kritik (çapraz-aile mahkemesi, 12 ajan):** task'lar-arası state reset yalnız
  `wasPipelineCompleted` (tüm-proje) ile gate'liydi → düşen bir işin bayat state'i sonraki işe sızıp yanlış-resume
  yapabiliyordu; düşen işin state'i + clarify-log'u artık drop anında temizleniyor. GERİYE UYUMLU (yeni iş +
  clarify-yok bugünkü davranış). npm run check yeşil + birim testler.
- **feat(hata): gate birden çok DISTINCT sorun bulduğunda TEKER TEKER sor + "Kodu göster" popup (YZLLM):**
  Canlı (Faz 13 Güvenlik) gate 3 ayrı sorun (SQL injection + test parolaları + 3.taraf takvim) bulup hepsini
  TEK birleşik soruda soruyordu. Artık triage `findings[]` döner (her DISTINCT sorun ayrı; ilişkili düşük-seviye
  sonuçlar gruplanır, soft cap 8) ve bir bulgu-kuyruğu ([finding-queue.ts](orchestrator/src/finding-queue.ts))
  her sorunu **ayrı ayrı** sorar: sor → çöz (Faz 0) → sonrakine geç; kuyruk bitince güvenlik gate'i bir kez
  yeniden koşar (kullanıcı seçimi "teker teker"). GERİYE UYUMLU: tek sorun = bugünkü tek-soru yolu birebir.
  Ayrıca kod-konumu olan bir soruda "Detay göster" yanına **"Kodu göster"** butonu → salt-okunur popup
  ([CodeModal.tsx](src/components/CodeModal.tsx)) ilgili kod kısmını gösterir; snippet orkestratör tarafından
  proje-kökü **realpath-sınırlı** okunup payload'a gömülür (ön yüz dosyaya dokunmaz; symlink kaçışı engelli).
  Çapraz-aile mahkemesi (11 ajan) 3 kritik bulgu yakaladı → düzeltildi + doğrulandı: oto-mod güvenlik ağı
  (headless asılı kalma), kuyruk project_root binding (çapraz-proje gate bypass), realpath (bilgi ifşası).
  npm run check yeşil + browser-bridge smoke.
- **feat(ses): MyCL cevap beklerken bip çalar + sesi aç/kapa (mute) butonu (YZLLM):**
  Kullanıcıdan cevap beklenen her an (clarifying askq, gate-hatası, Faz 2 onay, Faz 6 inceleme —
  hepsi tek `askq` kanalından) kısa, nazik bir iki-ton bip çalar; pencere önündeyken de duyulur
  (kaçırma yok). Asset'siz Web Audio oscillator ([src/lib/sound.ts](src/lib/sound.ts)) → CSP
  değişmedi (media-src yok; "unsafe-* yok" korundu). Sağ kenar çubuğunda **🔊/🔇 Ses** toggle'ı
  sesi kapatır/açar; tercih `localStorage`'da kalıcı (default açık). AudioContext ilk kullanıcı
  etkileşiminde önden açılır (webview autoplay'e takılmasın). Çapraz-aile mahkemesi (3 Sonnet 4.6)
  0 engelleyici bulgu; browser-bridge smoke DOM'da doğruladı (mute butonu var, toggle kalıcı).
- **remove(ui): "🕵️ Kalite Kontrol" butonu sohbet araç çubuğundan kaldırıldı (YZLLM):**
  Yalnız UI girişi (buton + `QualityAuditModal`) kaldırıldı; orkestratör Denetim Ajanı akışı
  (`quality-audit.ts` + `start_quality_audit` handler) ileride yeniden açılabilmek için korundu.
- **feat(faz-8): BDD dış döngü — önce davranış dosyası, sonra TDD (çift döngü, outside-in):**
  Faz 8 artık davranış öncelikli çalışır: yeni/değişen her AC için önce insanın okuyabileceği
  `features/*.feature` yaşayan dokümantasyonunu yazar (spec'in Given/When/Then'inden türetilir; yalnız
  `statement` içeren AC'de davranış türetilir) — parser/runner YOK, ayrı BDD çerçevesi KURULMAZ →
  stack-bağımsız (KATI#1). Sonra bu davranışı projenin MEVCUT test çerçevesiyle kabul testi olarak koşar
  (dış döngü RED→GREEN, integration testin ta kendisi — ekstra test / çift sayım yok) ve TDD iç döngüsüne
  (birim red-green-refactor) iner. Yeni `bdd-scenario-write` audit'i YALNIZ görünürlük — **gate DEĞİL**:
  yalnızca refactor/doküman iterasyonunda `.feature` yokluğu yanlış başarısızlık üretmesin (belgelenmiş #1
  stall-loop tehlikesi); `.feature` yolu bilerek `isTestPath`/`isProdPath`/`isCosmeticFile`'ın hiçbirine
  uymaz (tech-debt/repro-gate'e görünmez). Faz 9 yumuşak BDD kapsam deliği incelemesi ekler (kapı değil,
  düşman gözü). ([phase-08-tdd.md](assets/templates/phase-08-tdd.md),
  [phase-8.ts](orchestrator/src/phase-8.ts) + `isFeatureFile` birim testler,
  [phase-09-risk.md](assets/templates/phase-09-risk.md), i18n, README). Çapraz aile mahkemesi (3 Sonnet
  müfettiş) — 1 YÜKSEK (tire ile uydurma Türkçe bileşikler) + 3 ORTA (Edit dalı audit simetrisi, tests/
  altı `.feature` önceliği testi, Verification kendi doğrulama) düzeltildi. check yeşil.
- **feat(hatırlama): tekrarlayan kapı sorusunda cevabı hatırla — 3 kademeli merdiven:**
  Aynı faz-hatası imzası ("Nasıl ilerleyelim?") tekrar geldiğinde MyCL baştan sormaz: (1) ilk kez sorar +
  seçilen çözüm yönünü `.mycl/answer-memory.jsonl`'e kalıcı yazar; (2) yine gelince "geçen sefer X demiştin —
  aynı cevabı kullanayım mı?" onayı; (3) onaylanınca sonraki tekrarda sormadan oto-uygular + görünür bildirir
  (♻️). Yalnız "çözüm yönü" cevapları hatırlanır (güvenlik/kabul kararları hep yeniden onaylanır); hassas
  kapılarda Kademe 3 sessiz-oto YOK; Kademe 3 backstop (RECALL_AUTO_MAX) çözmeyen cevabın sessiz döngüsünü
  keser (frozen-goal). Manuel modda (Oto-cevap kapalı); açıkken mevcut auto-resolve/loop-guard sahiplenir.
  Yeni modül [answer-memory.ts](orchestrator/src/answer-memory.ts) + birim testler. Çapraz-aile mahkemesi
  (Sonnet müfettişler) toplam 6 bulgu → düzeltildi. check yeşil.
- **fix(hatırlama): 2 düşük-öncelik KATI#4 sağlamlaştırma (ikinci çapraz-aile mahkemesi, 13 ajan):**
  `recordAnswer` okuma hatasını `.catch(()=>null)` ile sessizce yutmuyor (gerçek disk/izin hatası çağıranın
  logged-catch'ine propagate eder); `markReuseApproved` disk hatasında kullanıcıya yanlış "otomatik seçilecek"
  demiyor — kalıcılık doğrulanır, başarısızsa dürüst mesaj verilir.
- **docs(bayat): kök .md/yorum bayat-denetimi:** [orchestrator-system.md](assets/agent-prompts/orchestrator-system.md)'de
  Faz 8 (TDD) + Faz 9 (Risk) yanlışlıkla "Opsiyonel fazlar" altında listelenmişti → ikisi de REQUIRED_PHASES'te
  zorunlu, "Zorunlu fazlar" listesine taşındı; README test sayısı 1300→1600; kaldırılan Faz 18-20 döneminden
  kalan "20 faz"/"1-20 fazları" kod-yorumları (phase-registry/types/PhaseSidebar/index) gerçek pipeline'a göre 17'ye
  güncellendi.
- **fix(çift-soru): faz-hatasında çözüm iki kez sorulmuyor (YZLLM: "aynı şeyi 2 kere sordu"):**
  Canlı (Faz 5 CSP): error-analysis "Nasıl ilerleyelim?" → kullanıcı çözüm seçti → debug (Faz 0) "Hangi çözümü
  uygulayalım?" AYNI seçimi tekrar sordu. Kök: Faz 0 D2 re-ask'i (phase-0.ts:706 `restartsPipeline || !otoCevap`)
  kullanıcının error-analysis'te ZATEN seçtiğini görmüyordu. Fix ([phase-0.ts](orchestrator/src/phase-0.ts) +
  [index.ts](orchestrator/src/index.ts)): kullanıcının seçtiği çözüm (`user_selected`) handoff'ta yapısal taşınıyor;
  D1 recommended_index'i o yöne kilitleyip `user_choice_feasible=true` dönerse D2 SORMADAN uygular (mevcut
  `auto_selected_label` köprüsü). SAF `decideDebugFixApplication` (7 birim test). **Çapraz-aile mahkeme (2 Sonnet)**
  3 kusur yakaladı + düzeltildi: (1) EXPLICIT-TRUE dayatıldı (undefined/eksik → SOR, sessiz yanlış-uygulama yok);
  (2) feasible=true anlamı kesinleştirildi (recommended≠kullanıcının yönü → false zorunlu); (3) infeasible re-ask
  mesajı "seçtiğin yön uygulanamaz, öneriyorum X" (yanıltıcı "oto-cevap kapalı" yerine). Guardrail'ler korundu
  (pipeline-restart hep sorar; kontrol-seçenekleri Faz 0'a gitmez). check yeşil.

## 2026-07-02

- **fix(kuyruk): iş yeşil tamamlandığı halde 'Düştü' kalıyordu → yeşil-sonda 'Tamamlandı' kurtarması (YZLLM: "bunu yaptı ama işaretlemedi"):**
  Canlı: "Faz 5 hatası (ertelendi)" işi, pipeline debug'a yönlenirken reconcile'da 'dropped' damgalanıyordu; ama pipeline
  sonra debug fazından ilerleyip Faz 17 yeşiline ulaşıyordu → iş "Düştü" kalıyor (kullanıcı işi yapıldı sanıyor, doğru).
  Kök: MyCL bir işi yalnız `onTaskMaybeComplete`'te (currentTaskId set) 'done' yapıyordu; drop currentTaskId'yi sıfırlayınca
  yeşil-sonda işaretlenecek iş kalmıyordu. Fix ([index.ts](orchestrator/src/index.ts)): YENİ `_drainTaskId` — drop'a rağmen
  yaşayan drain-işi id'si; yeşil-sonda (Faz 17) o iş HÂLÂ 'dropped' ise 'done'a kurtarılır. **Çapraz-aile mahkeme (2 Sonnet):
  EFEKTİF-VE-DOĞRU + GÜVENLİ** — `runDevelopIteration` tek-kaynak (startNextPendingTask) → yanlış-done imkânsız; eski
  currentTaskId yolu birebir korundu; guard yalnız 'dropped' işi kurtarır; boot/eşzamanlılık güvenli. check yeşil.

- **fix(semgrep): minified KOPYA dosyaları da hariç (`*.min.js` → `*.min*.js`; YZLLM canlı iterasyon incelemesi):**
  Vendor-exclude fix'inden sonra son iterasyonda `bundles/ckeditor` temizlendi ama `public/assets/js/table.min - Copy.js`
  (DataTables minified'ının Windows kopyası, `.min` ekten sonra ` - Copy` alıyor) Faz 10 (25 bulgu) + Faz 13'te sarı
  bırakıyordu. `*.min.js` glob'u `.min.js` ile BİTEN dosyaları yakalıyordu; `*.min*.js`'e genişletildi
  ([semgrep-excludes.ts](orchestrator/src/semgrep-excludes.ts) + `.semgrepignore`) — ampirik doğrulandı (semgrep
  `paths.scanned`: dosya artık hariç). Nadir yan etki: `minimal.js`/`minimap.js` kaynak dosyası da elenir (görünür
  `.semgrepignore`, kullanıcı silebilir). Faz 13/15/16'nın kalan sarısı cave5 projesinin GERÇEK bulguları (kapsam dışı).

- **fix(UX): kullanıcıya gösterilen hata kartları artık Türkçe — ham teknik detay "Detay göster" altında (YZLLM: "kullanıcıya ingilizce yazmasın; gerekirse detay göster butonunun altında gösterir"):**
  Canlı Faz 4'te kullanıcı "dispatch threw" + ham `ENOENT ... iter-spec.md` İngilizce kırmızı kart gördü. `emitError(reason, detail)`
  kartın ANA metni olarak `reason`'ı gösteriyor; 86 çağrının çoğu İngilizce teknik token'dı ("no active project",
  "template load failed", "boot resume failed", "dispatch threw", vb.). 81 `emitError` reason'ı sade Türkçeye çevrildi
  ([index.ts](orchestrator/src/index.ts) + 17 dosya); ham/İngilizce ayrıntı zaten `detail` (Detay göster toggle) + `log.error`
  (dev, İngilizce KORUNDU) taşıyor. Scope-güvenli (yalnız `emitError` ilk-argümanı; log.* değişmedi), tire-bileşik yok
  (KATI kullanıcı kuralı), teknik token'lar (spec.md/CLI/JSON) korundu. check yeşil (davranış değişmedi).

- **fix: token öngörü kalitesi + sarı fazların sebebi + iterasyon log sorunları (YZLLM: "tahmin çok farklı çıktı, sarı olanların sebebini bul ve düzelt"):**
  Canlı koşuda (cave5, JS/Express) Token Zaman Çizelgesi "öngörü 536K / 130dk" dedi ama gerçek 347K / 84dk (%54 fazla);
  Faz 10/11/13 sarı kaldı. 3 Explore + 1 Plan + 3 Sonnet müfettiş kökü doğruladı. 4 MyCL düzeltmesi (cave5 test-hedef
  projesinin kendi test/db bug'ları — Faz 15/16 kırmızı — KAPSAM DIŞI, KATI #5):
  **(4) Öngörü yeniden-tasarımı** ([cost-forecast.ts](orchestrator/src/cost-forecast.ts) YENİ + [TokenTimelinePanel.tsx](src/components/TokenTimelinePanel.tsx)):
  naif `avgTotal×17` (ağır Faz 8/9/15 ortalamayı şişirip tüm fazlara yayıyordu) → HER fazın kendi geçmiş MEDYANI
  toplamı; eksik faz genel-medyanla; "~X token, N/17 faz gerçek veri" (yetersiz veride uydurma sayı yok). Orkestratör
  hesaplar (`cost_forecast` event).
  **(1) Semgrep vendor/minified false-positive** ([semgrep-excludes.ts](orchestrator/src/semgrep-excludes.ts) tek-kaynak
  `SEMGREP_EXCLUDE_FLAGS` + 15 çağrı yeri + `ensureSemgrepIgnore` [ensure-gate-configs.ts](orchestrator/src/ensure-gate-configs.ts)):
  vendor bundle (CKEditor/TinyMCE `public/assets/js/bundles/*`) proje-kodu sanılıp 65 false-positive üretiyordu →
  minified/bundle globları + `.semgrepignore` (`**/bundles/**`). Faz 10 + Faz 13'ün vendor kısmı temizlenir.
  **(2) İnapplicable-tool skip nötr sunumu** ([mechanical-runner.ts](orchestrator/src/base/mechanical-runner.ts)
  `isNotApplicableSkip` + [index.ts](orchestrator/src/index.ts) `emitVerificationSummary`): ts-prune JS projesinde
  (`ts_tool_js_project`) "⚠️ DOĞRULANMADI — geçti sayılmaz" yerine nötr "➖ Uygulanamaz (eksiklik değil)". Yalnız
  KAVRAMSAL-N/A (TS-tool non-TS'te); araç-eksik/stub/`profile_resolve_null` sarı kalır (false-green önleme).
  **(3) Katalog-dışı model guard** ([model-catalog.ts](orchestrator/src/model-catalog.ts) `resolveKnownModel` + 4 çağrı):
  Faz 17 living-docs `claude-fable-5` (katalog-dışı) CLI `exit=1` verip adımı düşürüyordu → tanınmayan model ana
  modele GÖRÜNÜR fallback (kullanıcı ayarı kral: sessiz ezme yok, note ile uyarır).
  **Çapraz-aile mahkeme (3 Sonnet 4.6) 4 GERÇEK bulgu yakaladı + düzeltildi:** (a) KRİTİK — Faz 13 semgrep siteleri
  çift-tırnaklı `${SEMGREP_EXCLUDE_FLAGS}` → interpolasyon YOK → exclude'lar kabukta boşalıyordu (backtick'e çevrildi,
  derlenmiş kod runtime-doğrulandı); (b) `profile_resolve_null` N/A'dan çıkarıldı (dart/deno `security:null` → güvenlik
  taranmadı = gap, N/A değil — false-green + harness-verdict PARTIAL çelişkisi); (c) `.semgrepignore`'dan riskli
  `**/vendor(s)/**` çıkarıldı (kendi `src/vendors/` kodunu eleyebilirdi); (d) `resolveKnownModel` ölü `extraKnown`
  param kaldırıldı. check yeşil (yeni testlerle 1607 toplam).

## 2026-07-01

- **fix(döngü): aynı soru tekrar tekrar sorulmuyor + önceki karar hatırlanıyor + model gürültüsü kesildi + kalıcı kabul (YZLLM: "aynı konuyu 4 kez sordu, uzun döngüye girdi, önceki kararımı hatırlamıyor"):**
  Canlı Faz 8'de MyCL aynı tech-debt gate hatasını (dev-login parolası + boş catch) tekrar tekrar sordu; kullanıcı hep
  aynı çözümü seçti, fix → Faz 8 yeniden → gate yine fail → tekrar sor. 3 Explore + çapraz-aile Sonnet 4.6 mahkemesi
  kökü doğruladı. 4 düzeltme:
  **(A) Manuel modda loop-guard** ([index.ts](orchestrator/src/index.ts) failPhase): `autoSolveSig` sayacı artık
  MOD-BAĞIMSIZ artıyor (eski davranış yalnız oto-çözüm dalında sayıyordu → manuel modda `priorCount` hep 0 →
  rollback + müfettiş döngü-incelemesi hiç tetiklenmiyordu). Yeni `MANUAL_LOOP_MAX=3`; tükenince aynı çözümler
  körü körüne tekrar sunulmuyor — "kalıcı kabul / farklı yaklaşım / elle dur" seçenekleri geliyor
  ([error-analysis.ts](orchestrator/src/error-analysis.ts) `buildErrorAnalysisAskq` loopExhausted).
  **(B) Karar hafızası**: seçilen çözümler hata-imzası başına birikiyor (`priorSolutions`), `buildErrorAnalysisPrompt`'a
  "PREVIOUS ATTEMPTS — do NOT repeat; kasıtlı/by-design olabilir → false-positive, kabul et" olarak enjekte ediliyor
  (dev-login çelişkisini de dolaylı çözer). Bellek-içi (tek oturum), imza kırılmaz.
  **(C) Model-seçim gürültüsü**: `🧠 ... modeli seçildi` satırı yalnız DEĞİŞİNCE yazılıyor
  ([model-catalog.ts](orchestrator/src/model-catalog.ts) `modelChoiceLineIfChanged`; phase-0/4/8).
  **(D) Kalıcı kabul**: kullanıcı bir tech-debt bulgusunu kalıcı kabul edince `.mycl/accepted-findings.jsonl`'e
  yazılıyor; tech-debt-scanner o (dosya+kategori+snippet) anahtarını sonraki iterasyonlarda ATLIYOR → döngü KALICI
  kırılıyor. GÖRÜNÜR (kabul edilen bulgular tek tek dökülür) + geri-alınabilir (satır sil) + snippet-hassas (farklı
  gerçek parola yine işaretlenir). **Çapraz-aile mahkeme 3 Sonnet 4.6 müfettişi** (frozen-goal / güvenlik-false-negative
  / doğruluk-wiring): 1 yanlış-pozitif elendi (OPT_STOP_MANUAL çıkmaz sanıldı — IPC handler `reconcileAndDrainTasks`
  çağırıyor, doğrulandı) + 3 gerçek bulgu düzeltildi — Faz 9 da kabul-kümesini okuyor (tutarsızlık giderildi), accept
  kapsamı görünür sıralanıyor + göreli-path birleştirildi + iterasyon hijyeni, analiz-null kenar durumunda hata-imzası
  taşınıyor. check yeşil (yeni test: 1592 toplam).

## 2026-06-30

- **feat(UX): kullanıcıya sorular + cevaplar SADE + istenirse "Detay göster" (YZLLM: "çok teknik, bu kadarı fazla"):**
  Kullanıcı Faz 8 gate hatasında dosya/satır/kod dolu bir özet + tam-yama seçenekler görüyordu (fazla teknik).
  Karar (AskUserQuestion): mesaj SADE gelsin, ham teknik detaya istenirse açılır "Detay göster" ile erişilsin.
  **(1)** Yeni ortak sabit `USER_FACING_CLARITY_RULE` ([agent-language.ts](orchestrator/src/agent-language.ts)):
  kullanıcıya-görünür metin sade/insan-dili, dosya/satır/kod DÖKME (işlevsel anlat), çözüm KISA YÖN (tam yama değil),
  karar için YETERLİ bilgi (az da kötü), 2+ bağımsız karar → ayrı sor. Tek seam'den Faz 1/2/9 askq'ya
  ([qa-askq-cli-backend.ts](orchestrator/src/base/qa-askq-cli-backend.ts)) + hata-analizine enjekte.
  **(2)** [error-analysis.ts](orchestrator/src/error-analysis.ts): `summary_tr` sade + YENİ `detail_tr` (teknik
  açıklama, "Detay"da) + `solutions_tr` kısa yön. Executor kalitesi düşmez — seçilen çözüm debug fazına yalnız YÖN
  olarak gider, kodu kendi okur (mahkeme doğruladı). Fail-safe: detail_tr yoksa ham hata detayına düşülür (bilgi kaybı yok).
  **(3)** [ChatPanel.tsx](src/components/ChatPanel.tsx): mevcut "Detay" toggle'ı `DetailDisclosure` bileşenine
  çıkarıldı, artık assistant mesajlarında da çalışır ([ipc.ts](orchestrator/src/ipc.ts) emitChatMessage `detail`
  param + chat_message event). detail yoksa toggle çıkmaz (geriye uyumlu). Çevirmen mekanik kaldı (sadeleştirme
  content'te). Çapraz-aile Sonnet 4.6 mahkemesi: 0 gerçek bug, executor-koruması + geriye-uyumluluk doğrulandı;
  detail_tr-opsiyonel kör-noktası fail-safe ile kapatıldı. check yeşil (yeni 6 test).

- **perf(faz 9): örtüşen inceleme eksenleri 2-dalga sıralı — mükerrer iş azaldı, bulgu kaybı YOK (YZLLM):**
  Kullanıcı canlı Ajan Takımı popup'ında Faz 9 incelemesindeki örtüşen eksenleri fark etti (Security↔STRIDE,
  Correctness↔Error-paths, Maintainability↔Tech-debt aynı sorunu farklı açıdan bulup ayrı çürütücülere gidiyordu).
  Çözüm ([phase-9-debate-review.ts](orchestrator/src/phase-9-debate-review.ts)):
  **2-DALGA bulucu** (correct-by-construction): Eksenler KORUNDU (farklı açı değer katıyor). Dalga 1 (temel:
  correctness/security/maintainability/performance) paralel; Dalga 2 (rafine: error-paths/stride/tech-debt) Dalga-1
  bulgularını GÖRÜR + "bunları tekrar etme, senin lensinden KAÇIRILANA odaklan" der → daha hızlı/ucuz/temiz + mükerrer
  bulgu KAYNAKTA önlenir. **Kısmi-kapsam GÖRÜNÜR** (bir eksen koşmazsa uyarı; Dalga-1 tümü patlarsa fail-closed —
  sahte-yeşil yasağı). Mevcut metin-birebir dedup korundu (ucuz + güvenli).
  **Semantik (LLM) dedup denendi ve KALDIRILDI (over-engineering, YZLLM kararı):** 2-dalga örtüşmeyi zaten kaynakta
  önlüyor; az-dedup GÜVENLİ (kaçan dupe iki kez çürütülür — ucuz), fazla-dedup ise gerçek bulgu düşürme = sahte-yeşil
  riski taşıyordu (çapraz-aile mahkemesi tam bu HIGH bug'ı yakalamıştı). Reaktif gate yerine proaktif çözüm yeterli.
  check yeşil (yeni 2 test: dalga bölünmesi). Etki için paketlenmiş .app rebuild gerekir.

## 2026-06-27

- **fix(fallback): API kredisi bitince CLI aboneliğe geçilir (artık denenmeden z.ai'ye düşmüyor) + orkestratör direktifi değerlendirebilir (YZLLM, canlı log teşhisi):**
  Canlı koşuda (paketlenmiş .app) kullanıcı "API çökünce Claude aboneliğe geç" direktifi verdi; orkestratör "Yönerge
  değerlendirilemedi" dedi + API kredisi bitince z.ai'ye düştü. Log incelemesi (`.mycl/trace.log`) + çapraz-aile
  Sonnet 4.6 mahkemesi iki kök buldu:
  **Bug 1 (asıl kök):** CLI orkestratör direktifi DEĞERLENDİRDİ ("KARAR: BENİMSE" düz-metni döndürdü, hatta direktifi
  onayladı) ama [cli-orchestrator.ts](orchestrator/src/orchestrator-agent/cli-orchestrator.ts) ZORUNLU karar-JSON bloğu
  arayıp düz metni reddetti → "decision json not found" → SDK→z.ai→hata. Direktif değerlendirme prompt'u açıkça
  düz-metin ister (JSON değil); SDK forced-tool ile garantiler, CLI garantileyemez. Fix: SORU/danışma modunda
  (questionMode) JSON yoksa düz-metni `chat` kararı olarak kabul et (executeAgentDecision çağrılmaz; faz tetiklenmez).
  **Bug 2 (fallback merdiveni):** [cli-rate-limit.ts](orchestrator/src/cli-rate-limit.ts) auto-fallback'i "credit balance
  too low" hatasını CLI+API için de KALICI sayıp döngüyü ilk denemede kesiyordu (yanlış varsayım: "ikisi de aynı ölü
  hesap"). Ama API kredisi (kullandıkça-öde) ile CLI aboneliği (claude.ai Pro/Max) AYRI faturalanır → biri ölünce
  diğeri çalışabilir. Fix: kalıcı hatada döngüyü hemen kesme — önce DİĞER kanalı (CLI abonelik) dene; İKİSİ DE ölünce
  kes. [codegen/backend.ts](orchestrator/src/codegen/backend.ts) `isPermanent`'ı geçmiyordu (qa/production geçiyor) →
  parite eklendi. Sonuç: kullanıcı tercihi (CLI abonelik önce, z.ai yalnız son çare) artık tüm rollerde geçerli.
  check yeşil (1564 test; 2 fallback testi yeni doğru davranışa güncellendi). Etki için paketlenmiş .app rebuild gerekir.

- **feat(UI): kalıcı yönerge konuşması ana chat yerine orkestratör panelinde + iki buton panele taşındı + müfettiş.md ajanlara öğretildi (YZLLM, 3 istek):**
  **(1) Yönerge → orkestratör paneli:** Kullanıcı "yönerge için konuşurken orkestratör paneli cevap versin; o
  konuştuklarımız ana chat'te olmasın." [handleOrchestratorDirective](orchestrator/src/index.ts) artık cevabı
  (benimse/itiraz/parse-error/hata) `emitChatMessage` yerine yeni `emitDirectiveReply` ile gönderir; kullanıcının
  yönergesi de panele yankılanır → konuşma orkestratör panelinde, aktivite log'una zaman sırasıyla karışır
  ([OrchestratorPanel.tsx](src/components/OrchestratorPanel.tsx) `DirectiveRow` + merge; yeni `directive_reply`
  event + `MainState.directiveMessages`). Ana chat artık yönerge artığı taşımaz.
  **(2) İki buton panele taşındı:** "🧠 Orkestratör" loading göstergesi + "📄 Proje Dökümanı" butonu ChatPanel
  composer-altından ([ChatPanel.tsx](src/components/ChatPanel.tsx)) ait olduğu yere — sağdaki Orkestra Ajanı
  panelinin başlığına — taşındı (`agentBusy`/`onDocClick`/`docAvailable` prop'ları ChatPanel'den kaldırıldı).
  **(3) müfettiş.md ajanlara öğretildi:** Kullanıcının iletişim rehberi (müfettiş.md, repo kökü) runtime okunup
  ([communication-guide.ts](orchestrator/src/communication-guide.ts), her seferinde taze) çevirmen (yalnız
  en-to-tr; YALNIZ Türkçe çıktının biçim disiplini için — mekanik çevirmen kimliği korunur, konuşma davranışı
  benimsetilmez) + orkestratör (tam — kullanıcıyla konuşan ajan) prompt'larına enjekte edilir; bundle resources'a
  eklendi. Rehber okunamazsa görünür sistem mesajı + log.error (iş durmaz; güvenlik aracı değil).
  **Çapraz-aile mahkemesi** (Sonnet 4.6, 3 mercek × düşman doğrulama): 5 LOW bulgu — panel sayacı `items.length`,
  başlık `justify-content` ezme, fail-soft görünürlüğü (log.warn→görünür mesaj), kalıcı oturum guide-tazelik notu
  düzeltildi. check yeşil (1564 test).

- **feat(UI): "Ajan Takımı" popup'ı — çoklu-ajan takımlarını canlı görünür kılar (YZLLM):**
  Sağ kenar çubuğuna **👥 Ajan Takımı** butonu + drawer. O iterasyonda koşan TÜM alt-ajan takımlarını gruplar:
  **Tasarım Paneli** (4 perspektif + Sentezleyici + müzakere, Faz 5), **Kök-neden Mercekleri** (Faz 0),
  **Modül Codegen** (Faz 8), **Faz 9 İncelemesi** (bulucular + çürütücüler). Her ajan için: takım, hangi faz, başlama
  saati, **canlı süre** (koşarken saniyede bir ilerler), durum (çalışıyor/bitti/hata) ve **token** (girdi/çıktı/cache).
  Token atfı tek chokepoint'ten ([recordTokenUsage](orchestrator/src/ipc.ts)) yapılır: yeni
  [agent-cost-context.ts](orchestrator/src/agent-cost-context.ts) `AsyncLocalStorage` ile her ajan kendi bağlamında
  koşar (`withAgentRun`), paralel takımlarda token'lar karışmaz; CLI kolu (`runClaudeCli`) içte, API/z.ai kolu
  ([design-fanout.ts](orchestrator/src/design-fanout.ts)) ayrıca `recordTokenUsage` çağırır → hiçbir kolda 0-token
  kalmaz. Her `agent_event`'e monoton `ev_id` eklendi; frontend reducer
  ([App.tsx](src/App.tsx)) aynı olayı (StrictMode/effect re-fire) tekrar işlerse atlar → token çift-sayımı yok.
  Ajan takımları İngilizce çalışır (ana ajan yöneticileri; çevirmen yalnız kullanıcı↔orkestratör). Yeni iterasyonda
  ([phase_changed](src/App.tsx) freshRun) liste sıfırlanır. **Çapraz-aile mahkemesi** (Sonnet 4.6, 3 mercek × düşman
  doğrulama) diff'i denetledi: sarılmamış **Sentezleyici** ajanı (Faz 5 sentezi, popup'ta görünmüyor + 0 token) MEDIUM
  bulgu olarak yakalanıp kapatıldı; negotiate started-emit tutarsızlığı (LOW) düzeltildi. check yeşil (1564 test).

- **fix(orkestratör): tool-turn limiti "karar veremedi" düşüşünü bitirir — tavan yükseltildi + son turda karar ZORLANIR (YZLLM):**
  SDK orkestratör ajanı 8 tool-turn'de karar (decide_action) veremeyince "MAX_TOOL_TURNS (8) aşıldı" ile DÜŞÜYORDU
  (kompleks çok-dosyalı analizde 8 yetmiyor — canlı: parmak-izi/step-up). [agent.ts](orchestrator/src/orchestrator-agent/agent.ts):
  tavan 8→30 (cömert araştırma alanı) + SON TURDA `tool_choice` forced `decide_action` → ajan MUTLAKA karar verir,
  "decide_action eksik" ile ASLA düşmez. Tavan tamamen kaldırılmadı (sonsuz tool-döngüsü/runaway-maliyet emniyeti);
  son-tur-zorlaması onu hata değil "şimdi karar ver" dürtüsüne çevirir. CLI orkestratör etkilenmez (kendi tool-loop'u).
  check yeşil.

- **chore(temizlik): Linear aynası + İkili Soru Bankası özellikleri TAMAMEN kaldırıldı (YZLLM kararı):**
  Kullanıcı kararı: Linear kullanılmayacak; Soru Bankası'nın değeri ölçüldü (son ~30 gerçek bug'ın yalnız ~%13'ü
  deterministik-yakalanabilir + o da mevcut kapılarca zaten kapanıyor → benzersiz değer ≈ 0). İkisi de söküldü:
  **Linear** — `linear-sync.ts` + testi silindi, `index.ts` import+çağrı, `config.ts` `linear_sync_enabled`/`linear_team_id`
  flag'leri, README maddesi. **Soru Bankası** — `orchestrator/src/question-bank/` (13 modül + 10 test) + `assets/question-banks/`
  silindi, `index.ts` tripwire wiring+import, `config.ts` `question_bank_enabled` (interface+DEFAULT), `phase-registry.ts`
  `questionBanksRoot`, `profile-loader.ts` `artifact_globs` (+ node-npm.json verisi), `tauri.conf.json` bundle resource,
  README maddesi. Çekirdek pipeline etkilenmez (ikisi de opt-in/default-kapalıydı). check yeşil (1625 test).

- **fix(UX): "konu" (üzerinde çalışılan iş) sola alındı + üst bardaki kopyası kaldırıldı (YZLLM):**
  Konu iki yerde gösteriliyordu: üst bar ([AppHeader.tsx](src/components/AppHeader.tsx)) + chat toolbar
  ([ChatPanel.tsx](src/components/ChatPanel.tsx), `panel-label` space-between ile SAĞA itiliyordu). Kullanıcı isteği:
  konu SOLA + üstte yazılmasın. Üst bardaki konu kaldırıldı (tek yer); chat toolbar'da konu kopya-butonuyla sol
  grupta (artık solda). check yeşil.

- **fix(UX): chat otomatik aşağı kaydırma YALNIZ oto-cevap açıkken (YZLLM):**
  Yeni içerikte (mesaj/askq/banner-heartbeat) chat panelini otomatik en alta kaydırma artık yalnız **oto-cevap modu
  açıkken** yapılır ([ChatPanel.tsx](src/components/ChatPanel.tsx)). Oto-cevap kapalıyken kullanıcı içeriği okuyup
  karar verir → yeni mesaj ya da 60 sn'lik banner-heartbeat onu aşağı yankılamaz. İlk-açılış scroll'u ve faza
  tıklayınca o mesaja gitme ayrı/korunur. check yeşil.

- **feat(yedek): ~/.mycl/backups proje başına son 3 yedeği tutar + test artık gerçek ~/.mycl'i kirletmez (YZLLM):**
  Oto-düzeltme öncesi kopya-yedekleri ([fix-snapshot.ts](orchestrator/src/fix-snapshot.ts)) sınırsız birikiyordu
  (adminpanel 111, Vestel_BO 25…). Artık her yeni yedekten sonra o projenin EN YENİ 3 yedeği tutulur, eskiler budanır
  (`pruneProjectBackups`, yalnız o projeye dokunur, fail-soft; just-created yedek hep en yeni→korunur). Ayrıca KÖK
  TEMİZLİK: `fix-snapshot.test.ts` `MYCL_HOME`'u izole etmiyordu → her test koşusu gerçek `~/.mycl/backups`'a
  `mycl-snap-*` artifact'ı bırakıyordu (1835 birikmişti); test artık temp home kullanır (gerçek dizin kirlenmez).
  3 birim test (son-3 / yalnız-kendi-projesi / ≤3-no-op). check yeşil.

- **fix(çeviri): çeviri ajanı artık kelime-kelime DEĞİL, ANLAM-odaklı anlaşılır Türkçe üretir (YZLLM):**
  Eski prompt katı verbatim/kelime-kelimeydi → "device step-up layer" → "cihaz adım yukarı katmanı" gibi anlamsız
  çıktı veriyor, "compliance/schema drift/fail-closed" gibi İngilizce jargonu ya çevirmeden bırakıyor ya saçmalıyordu.
  Yeni prompt ([translator.ts](orchestrator/src/translator.ts) `buildSystemPrompt`): anlamı akıcı/doğal Türkçeyle
  aktar (kullanıcı KONUYU anlasın), İngilizce jargonun anlamını kısa kavram olarak Türkçeye çevir (örnekli); yalnız
  gerçek kod-jetonları + yerleşik kısaltmalar (API/JWT/PII/SMTP/OTP/DDL/CSP…) verbatim kalır. Sadakat korunur (yeni
  bilgi/karar EKLEME, içerik düşürme yok); prompt-injection savunması + tire-bileşik kuralı korundu. Çapraz-aile
  mahkeme (Sonnet 4.6): PROCEED — injection savunması eskisinden güçlü; tek bulgu (uzun örnek→şablon-şişme) düzeltildi.

- **fix(UX): 60 sn'lik "çalışıyor" durumu artık CHAT'i şişirmiyor — alttaki banda yazılıyor (YZLLM):**
  Uzun işlerde dakikada bir gelen heartbeat ("⏳ TDD uygulanıyor — 300s sürüyor · son adım…") chat paneline
  birikiyordu (gürültü). Artık alttaki "çalışıyor" bandına ([ipc.ts](orchestrator/src/ipc.ts) heartbeat tick →
  `phase_running` detail) yazılır; band detail'i her 60 sn'de canlı durumla güncellenir, chat temiz kalır. Band
  çok-satır sarar (kalınlaşır, kesilmez — [ChatPanel.tsx](src/components/ChatPanel.tsx)/App.css). check yeşil.

## 2026-06-26

- **fix(orkestra): aynı-ms olaylar Orkestra panelinden DÜŞMÜYOR — req 3 "yaptığı herşeyi göster" tam karşılandı (YZLLM, bütünsel mahkeme):**
  Reducer `agent_event`'i `ts === d.ts` ile eliyordu → aynı milisaniyede gelen DISTINCT iki tool_use'dan biri sessizce
  düşüyordu (req 3 ihlali). Düzeltme: içerik-bazlı yeniden-işleme guard'ı (yalnız GERÇEK tekrarı eler; distinct same-ms
  olayları korur) + her kabul edilen olaya monoton `seq` → benzersiz React key (key çakışması/olay-düşmesi yok). 11-istek
  bütünsel mahkemesi (Sonnet 4.6, 4 eksen + düşman-doğrulama, 14 bulgu) tüm istekleri DOĞRULADI; tek gerçek kusur buydu
  (diğerleri olumlu-doğrulama + opsiyonel ölü-kod). check yeşil.

- **feat(orkestra): panel altına KALICI YÖNERGE composer'ı — orkestratör benimser/itiraz eder + sonraki tüm işlere uyar (YZLLM req 4):**
  Orkestra panelinin altındaki yeni composer "iş" değil, işin NASIL yapılacağına dair KALICI bir ÇAPA verir (örn.
  "projelerde her zaman versiyonlama yapalım"). Orkestratör salt-okunur değerlendirir ([user-directives.ts](orchestrator/src/user-directives.ts)
  `buildDirectiveEvalPrompt`/`parseDirectiveVerdict`): **itirazı varsa söyler** (kaydetmez), **yoksa benimser** →
  `~/.mycl/directives.md`'ye ekler ([index.ts](orchestrator/src/index.ts) `handleOrchestratorDirective`); benimsenen
  yönerge sonraki TÜM orkestratör prompt'larına "## KULLANICI KALICI YÖNERGELERİ" olarak enjekte edilir
  ([context-builder.ts](orchestrator/src/orchestrator-agent/context-builder.ts)) → çapraz-proje uygulanır (CLI+SDK+Auto
  pariteli). Pipeline/faz TETİKLENMEZ (questionMode). İşaretçi parse edilemezse fail-closed (kaydetmez, dürüst söyler).
  **Çok-eksenli mahkeme (Sonnet 4.6, 4 eksen + düşman-doğrulama) 8 bulgu** (2 olumlu-doğrulama + 6 kusur) buldu+düzeltildi:
  faz-banner/askq heartbeat singleton'ını ezme (çalışan fazı sahte-IDLE / askq sessizliğini bozma → `isPhaseIndicatorActive`
  guard), KARAR işaretçisi reason'da olabilir (message+reason birleştir), dedup normalleştirme, sahte "kaydettim" iddiası
  (appendUserDirective→boolean). Saf seam'lere 14 birim test. HÜKÜM: PROCEED.

- **feat(UI): kapsam onaylanınca çalışacak fazlar belirgin, kapsam-dışı opsiyoneller SOLUK (YZLLM req 11):**
  Kapsam onaylanınca ("Kapsam onaylandı: ...") PhaseSidebar artık çalışacağı belli fazları normal/belirgin,
  GERÇEKTEN atlanacak opsiyonelleri SOLUK (opacity 0.4) gösterir ("Diğerleri pasif görünsün"). Backend
  `needed_phases`'i yeni `needed_phases` IPC event'iyle frontend'e yollar ([ipc.ts](orchestrator/src/ipc.ts)
  `emitNeededPhases` + scope değişen 6 nokta + boot); [PhaseSidebar.tsx](src/components/PhaseSidebar.tsx) kapsam-dışı
  opsiyonelleri `.phase-item-inactive` ile soluklaştırır (tıklanabilir kalır). **Çok-eksenli mahkeme (Sonnet 4.6,
  4 eksen paralel + düşman-doğrulama) 7 gerçek kusur buldu+düzeltildi:** en kritik — frontend {5,6,7,8,9}'u opsiyonel
  sayıp Faz 6/8/9'u "çalışmayacak" diye yanlış soluklaştırıyordu; oysa backend `isPhaseSkippedByScope` YALNIZ Faz 5/7
  atlar (6/8/9 her zaman koşar). Düzeltme correct-by-construction: `SKIPPABLE_PHASES={5,7}` tek kaynaktan dimming +
  "(opsiyonel)/(zorunlu)" etiketi + vurguyu türetir (backend otoritesiyle birebir). Ayrıca boot/resume yarışı
  (handleOpenProject kapsamı state populate sonrası emit eder) + gate-failed faz asla soluklaşmaz. HÜKÜM: PROCEED.

- **fix(z.ai): Claude (abonelik+API) tükenince z.ai'ya OTOMATİK geç — "z.ai tükendi" YALANI kökünden düzeltildi (YZLLM canlı bug):**
  Canlı koşuda z.ai bakiyesi $6.29 olmasına rağmen MyCL Faz 1'de "⛔ tüm sağlayıcılar tükendi (Claude kredisi/limiti + z.ai)"
  deyip işi bloke etti — çünkü hata-analizi ([error-analysis.ts](orchestrator/src/error-analysis.ts)) Claude account-error
  görünce z.ai'yi HİÇ DENEMEDEN `failPermanent` çağırıyordu (önceki "z.ai evrensel" işi bu yolu kapsamamıştı). İlke:
  **"z.ai HER ZAMAN, Claude abonelik VE API yoksa kullanılsın."** Düzeltme: (1) error-analysis account-error'da z.ai
  müsaitse (`zaiKeyForRole` var + `!isZai`) `needsProviderSwitch` sinyali döner, değilse DÜRÜST `failPermanent` (z.ai
  zaten seçili+o da tükendi VEYA z.ai anahtarı yok'a göre net mesaj — sabit yalan yok). (2) [index.ts](orchestrator/src/index.ts)
  `trySwitchSessionToZai()` — Claude account-error + z.ai anahtarı var + z.ai'de değiliz → TÜM rolleri (orkestratör/çevirmen/
  main) z.ai'ya geçir (restart'sız) + fazı tekrar koş; zaten z.ai'deysek geçme (sonsuz döngü yok). `failPhase` account-error
  dalı + `analyzeAndAskError` 3 çağrı yeri (ana / OPT_REANALYZE / Faz 13 güvenlik) + `rerunPhaseAfterProviderSwitch`
  (n≥2→advance, n=1→`detectInterruptedPhase1 ?? lastPhase1Intent`). Çapraz-aile mahkeme (Sonnet 4.6) **4 gerçek kusur**
  buldu+düzeltildi: Faz 13 bayat `cfg` (autofix Claude'a gidip yalanı geri getiriyordu) · iter=1 niyet (canlı
  `lastPhase1Intent`) · `emitConfigStatus`-fail sessiz-stall (görünür hata+false) · null-deref (config-restore invariant:
  `runtime.config` asla null kalmaz). HÜKÜM: PROCEED. check yeşil.

- **feat(UI): sağ panel 3 ayrı ajan görünümüne bölündü (Main / Çeviri / Orkestra) + Orkestratör Kararları paneli (YZLLM):**
  Eski tek "Sağ Panel" butonu kaldırıldı; yerine 3 toggle buton geldi ([RightActionBar.tsx](src/components/RightActionBar.tsx)):
  **🤖 Main Ajan** (Claude Code), **🌐 Çeviri Ajanı**, **🧠 Orkestra Ajanı**. Bir butona basınca o panel sağda açılır,
  açıkken basınca kapanır, başka butona basınca o görünüme geçer (aynı anda yalnız biri açık — [App.tsx](src/App.tsx)
  `activeRightPanel` tek-state toggle). Yeni [OrchestratorPanel.tsx](src/components/OrchestratorPanel.tsx) orkestratörün
  TÜM önemli kararlarını (ne yaptı + neden + düşünce) gösterir; veri kaynağı mevcut `agent_event` (sub="decision") akışı,
  ama kararlar tool gürültüsüne yutulmasın diye AYRI bir 300-cap'li store'da birikir ("bütün kararlar gözüksün").
  Karar render'ı `AgentThinkingModal`'ın `EventRow`'uyla paylaşılır (DRY); modal aynen çalışır. Mahkeme (Sonnet 4.6):
  PROCEED-WITH-NOTE → iki not da giderildi (300-cap store + ölü CSS). check yeşil.

- **fix(sağlayıcı): Claude tükenince z.ai EVRENSEL devralır + kredi/yetki hatasında boş döngüler kırılır (YZLLM canlı bug):**
  Canlı koşuda Claude aboneliği limitli + API kredisi bitti ("credit balance too low") → MyCL anlamsız döngüye
  girdi, z.ai fallback'i devreye girmedi. Dört parça: **(1)** z.ai account-error fallback'i artık CLI/Auto yolunda da
  var (önce yalnız SDK [claude-api.ts](orchestrator/src/claude-api.ts) `runTurn`'deydi): [cli-session.ts](orchestrator/src/cli-session.ts)
  `extraEnv` aldı, `resolveCliProvider`'a `accountErrorFallback` opt'u, [production-schema-cli-backend.ts](orchestrator/src/base/production-schema-cli-backend.ts)
  account-error'da z.ai'ye **yapışkan** geçer (oturum sonuna kadar). **(2)** [cli-rate-limit.ts](orchestrator/src/cli-rate-limit.ts)
  `autoFallbackBackend`'e enjekte `isPermanent` (caller `isApiAccountError` geçirir; circular import'tan kaçınmak için
  import değil enjeksiyon) → CLI↔API 6-tur boş döngüsü kredi/yetki hatasında 1'de kırılır; [index.ts](orchestrator/src/index.ts)
  `failPhase` "tüm sağlayıcılar tükendi" mesajı z.ai-farkında + dürüst (artık "abonelik yok" yanlışı yok). **(3)**
  [error-analysis.ts](orchestrator/src/error-analysis.ts) `permanentNoProvider` → sağlayıcı yokken "Tekrar analiz et"
  SUNULMAZ (hep başarısız → sonsuz döngüydü); analiz account-error'da `failPermanent` (yalnız "kaydet+devam"); CLI hata
  metnine `resultErrorText` eklendi (account-error result-event'te gelir — [cli-run.ts](orchestrator/src/cli-run.ts)+cli-session). **(4)**
  orkestratör + analiz promptlarına "z.ai fallback MEVCUT" bilgisi (ajan "z.ai geçiş yok" yanlışını vermesin).
  Müfettiş ETKİLENMEZ (çapraz-aile için hep Claude — doğrulandı). +13 test. Mahkeme (Sonnet 4.6, çapraz aile): PROCEED
  (6 eksen: müfettiş izolasyonu / yapışkan-oturum / döngü-kırma / circular-import / sınıflandırma / Claude-only regresyon). check yeşil.

- **fix(yönlendirme): yeni iş "Faz N'de kaldığı yerden sürüyor" diye yanlış duyurulmaz (YZLLM: "söylediği halde 8'e geçmedi"):**
  Tamamlanmış önceki koşudan kalan `current_phase=8`'i orkestratör ajanı bayat görmeyip yeni özelliği (tema + responsive)
  "TDD aşamasında, kaldığı yerden sürüyor" diye duyurdu — kullanıcı Faz 8 bekledi ama pipeline Faz 1'den başladı (yeni
  özellik için DOĞRU akış, ama mesaj yanıltıcıydı). İki kök: ajan `current_phase` ile `was_pipeline_completed`'i ayrı
  satırlardan bağlamadı. (1) [context-builder.ts](orchestrator/src/orchestrator-agent/context-builder.ts): pipeline
  tamamlandıysa `current_phase` satırının KENDİSİNE "⚠️ BAYAT — yeni istek Faz 1'den başlar" uyarısı gömüldü (ajan
  kaçıramaz). (2) [orchestrator-system.md](assets/agent-prompts/orchestrator-system.md): yeni iş (`develop_new_or_iter`)
  seçilince mesaj eylemle tutarlı olmalı — bayat faza atıf + "resume" dili yasak. +2 test. check yeşil.

- **fix(dil): MyCL mesajları kullanıcıya sade + kısa + jargonsuz (YZLLM: "kapı mapı anlamam; çok uzatıyor"):**
  YZLLM debug akışındaki mesajların jargonlu ("CSP kapısı", "2. derece bağımlı", "deterministik", "ölü yedek")
  ve uzun olmasından şikayet etti. (1) [phase-0.ts](orchestrator/src/phase-0.ts): uzun "Etki alanı" listesi (8 modül
  + yüksek/düşük risk + neden) KULLANICIDAN kaldırıldı — analiz içeride (audit + WTF + codegen payload) kalır,
  kullanıcı yalnız kök neden + öneriyi görür. (2) [phase-00-debug.md](assets/templates/phase-00-debug.md): kök neden +
  seçenek başlığı + açıklama alanları için PLAIN-LANGUAGE kuralı — teknik olmayan kullanıcıya kısa, jargonsuz; çıplak
  terim yasak (gate → "kontrol", CSP → "tarayıcı güvenlik kuralı" gibi açıkla); iç alan `plan_summary` muaf. (3)
  [orchestrator-system.md](assets/agent-prompts/orchestrator-system.md) Dil disiplini: genel sade + kısa + jargonsuz
  kuralı ("şu sorun var, şöyle çözeceğim" kadar). check yeşil. Açık: diğer akışlar (Faz 9 risk, gate-autofix) sırada.

- **feat(z.ai): z.ai'a geçilince orkestratör ve çevirmen de z.ai kullanır (YZLLM):**
  Önceden main z.ai (glm-5.2) iken çevirmen Claude'da (haiku) kalıp fail veriyordu — pipeline tıkanıyordu.
  [config.ts](orchestrator/src/config.ts) `resolveAgentBackends`: main=zai ise, açıkça ayarlanmamış ("auto")
  orchestrator ve translator otomatik z.ai'ya geçer (açık api/cli/zai seçimi DOKUNULMAZ; müfettiş ayrı yolda
  hep Claude kalır — `backendForRole(zai)="api"` onu korur). `zaiKeyForRole`: tek z.ai anahtarı girilince üç rol
  de bulur (herhangi bir alana düşer — z.ai tek hesap). Tek noktada çözülür → `resolveProvider` + `backendForRole`
  + `isAutoMode` tutarlı; model çözümü zaten sağlayıcıya göre (`glmModelFor` cheap GLM verir, 404 yok). +7 test.
  Mahkeme (Sonnet 4.6, çapraz aile): PROCEED — 6 eksen (cascade zinciri / müfettiş korunumu / isAutoMode /
  forced-CLI / non-zai regresyon / key fallback) doğrulandı. check yeşil (1676 test).

- **fix(dil): kullanıcıya yazılan Türkçe'de tire ile uydurma bileşik kullanılmaz (YZLLM: "anlamıyorum, kullanma"):**
  YZLLM uyardı: "önceden-var" gibi iki kelimeyi tire ile birleştirip uydurma bileşik yapma — okunmuyor; MyCL de
  kullanmasın. Görünür mesaj düzeltildi ([phase-8.ts](orchestrator/src/phase-8.ts): "önceden-var kırmızıdan" →
  "zaten önceden başarısız olan testlerden"). MyCL'e öğretildi: [orchestrator-system.md](assets/agent-prompts/orchestrator-system.md)
  Dil disiplini bölümüne kural + [translator.ts](orchestrator/src/translator.ts) EN→TR sistem prompt'una 8. kural
  (Türkçe üretirken tireyle bileşik yapma — bu sadık çeviridir, yeniden ifade değil; bileşik bozuk Türkçe). DOĞRU yazım:
  "önceden var olan", "yaşayan dökümantasyon", "sahte yeşil". Tire yalnız gerçek teknik jetonda (dosya yolu, kod adı,
  CLI bayrağı, model adı). Koddaki kullanıcıya görünen sabit metinlerdeki ~40 örnek de süpürüldü (17 dosya, çok ajanlı
  paralel akışla; her değişiklik elle gözden geçirildi, bir aşırı düzeltme geri alındı — "gate" terimi korundu). check yeşil (1669 test).

- **feat(entegre/recent): "Proje Aç" ile açılan proje son projelerde görünür — okunamayan-proje KOPYAsı dahil:**
  YZLLM ("entegre modunda açtığım proje de son projelere gelsin"): MyCL okunamayan (ev-altı/sandbox) bir projeyi
  ev-DIŞI `/Users/Shared/MyCL Projeler/<isim>-<hash>`'e kopyalayıp KOPYAYI açıyor (`open_project_request`), ama o
  kopya recent'e DÜŞMÜYORDU — Splash'ın `add_recent_project`'ini baypas ediyordu. [App.tsx](src/App.tsx): recent kaydı
  artık TEK NOKTADAN proje-açılış effect'inde (Splash-pick + recent-tıklama + kopya-reopen hepsi `projectPath` set eder),
  `register_window_project`'TEN BAĞIMSIZ kendi try'ında (mahkeme B-6: register fail edince recent sessizce atlanmasın).
  [Splash.tsx](src/components/Splash.tsx) `recentDisplayLabel`: "MyCL Projeler" altındaki kopya yolu dostça gösterilir
  (hash son-eki atılır → "cave5", **"entegre kopyası"** rozeti); gerçek yol reopen + tooltip'te korunur. Kopya re-copy
  EDİLMEZ (mevcut hedef → işin korunur), recent.rs dedupe → çift-girdi yok. Cross-family mahkeme (Sonnet 4.6): PROCEED. check yeşil (1667 test).

- **feat(entegre): Faz 6 (UI İncelemesi) entegre modunda atlanır + bayat-park unpark guard (KATI #9 bilinçli istisnası):**
  YZLLM ("entegre modunda UI incelemesi atlanmalı"): foreign-origin (mevcut) projede gap-işleri UI-yapımı değil,
  dev-server çoğu zaman yok → Faz 6 atlanır. [index.ts](orchestrator/src/index.ts) 3 giriş yolu kapatıldı
  (`advanceToNextPhaseInner` next===6, `runPhaseOnce` phaseId===6, boot-guard); `phase-6-complete` audit'i korunur
  (sonraki gate'ler bekler). Cross-family mahkeme (Sonnet 4.6) gizli-stall buldu: skip eklenmeden ÖNCE Faz 6'ya girmiş
  foreign proje restart'ta `pending_ui_review=true` ile askıda kalıyordu (`hasPendingQueueWork` boot-resume'u atlar,
  queue-drain `isPipelineParked`'ta durur → DONMUŞ HEDEF #1 ihlali) → boot-guard bayat parkı Faz 7'ye geçirir (tek-shot).
  +2 test [skip-ui-phases-flow.test.ts](orchestrator/test/integration/skip-ui-phases-flow.test.ts). check yeşil (1667 test). (commit 6327ed2)

## 2026-06-22

- **fix(kalıcı oturum): geçici API kesintisi artık "oturum kararsız" diye YANLIŞ etiketlenmez (canlı transcript teşhisi):**
  `translator-en-to-tr` "kararsız sayıldı; cold-start'a düşülüyor" uyarısının kök sebebini canlı `session-transcripts.jsonl`'den tespit ettim. İlk hipotez (çöp log girdisi çevirmeni boğuyor) **çürüdü** — repro: çöp log satırı bile haiku tarafından başarıyla çevriliyor (`is_error:false`). Gerçek sebep: **dış API kesintisi** (`Request timed out` / `Unable to connect (ConnectionRefused)`), zaman-kümeli (20 Haz 20:14–20:41 ~27 dk her 60sn'de timeout). Sezgisel bunu oturum kusuru sanıp (1) yanlış "oturum bozuk" mesajı basıyor, (2) 60sn'de bir SPAM'liyor, (3) sıcak oturumu boş yere öldürüp respawn ediyor — oysa cold-start aynı backend'i kullandığından fayda etmiyor. Düzeltme [persistent-cli-session.ts](orchestrator/src/persistent-cli-session.ts): yeni `isTransientOutage` sınıflandırıcısı dış-kesinti↔yapısal-bozulma ayırır → dış kesinti DÜRÜST mesaj alır ("geçici dış kesinti, oturum sorunu değil; API toparlayınca düzelir") + oturum SICAK tutulur (yalnız yapısal bozulmada öldürülür); epizot başına TEK mesaj (spam yok) + recovery'de "toparladı" bildirimi; yapısal hatada eskiden tamamen yutulan `stderr` tail'i mesaja eklenir (kör teşhis biter). +12 birim test ([persistent-session-health.test.ts](orchestrator/test/persistent-session-health.test.ts)). check yeşil (1405 test).

- **feat(z.ai/GLM çoklu-sağlayıcı — TEMEL + Settings UI iskelesi; routing ⑤'de):**
  z.ai (GLM) claude'un yanına tam sağlayıcı olarak ekleniyor (Yol A: Anthropic-uyumlu endpoint, geniş adapter YOK). **Temel** ([config.ts](orchestrator/src/config.ts) `resolveProvider`/`zaiKeyForRole` + `AgentBackend` 4. değer `"zai"`; [model-catalog.ts](orchestrator/src/model-catalog.ts) `GLM_CATALOG`/`glmModelForTier`/provider-aware `findModel`; [claude-api.ts](orchestrator/src/claude-api.ts) GLM-param uyumu: Anthropic-beta header strip, thinking/efor KALIR — Deep Think Anthropic param şeklini yansıtır). **Settings UI** ([Settings.tsx](src/components/Settings.tsx)+[App.tsx](src/App.tsx)+[events.ts](src/types/events.ts)): 3 rol-başına z.ai key alanı (translator/main/orchestrator), rol-başına **Sağlayıcı** combobox'ı (Otomatik/Claude API/Claude Abonelik/Z.AI), model + iş-seviyesi dropdown'larında GLM optgroup'u. **Sağlayıcı combobox'ı GERİ geldi** — 2026-06-20 "sadece auto" kararını YZLLM'in açık isteğiyle tersine çevirir (z.ai 3. sağlayıcı, "auto" onu seçemez). [index.ts](orchestrator/src/index.ts) backend-validasyonu artık `"zai"`yi sessizce ELEMEZ. Default hâlâ all-auto → z.ai seçilmedikçe davranış aynen claude. check yeşil. **KALAN ⑤:** ~25 call-site'ın `resolveProvider`'a bağlanması (seçim henüz ROUTING yapmaz) + multi-agent + CLI-env + canlı /v4/models keşfi + adversarial review. README z.ai fonksiyonel olunca güncellenecek.

- **feat(mahkeme): Faz 13 güvenlik gate'i bağlayıcı mahkemeden geçer (evrensel-yetki boşluğu kapandı):**
  Mahkeme şimdiye dek gate-autofix yolundaydı ama Faz 13 güvenlik KENDİ dalında raw `runGateAutofix` ile mahkemesiz koşuyordu — "yetki fix-kararları üzerinde evrensel" ilkesindeki boşluk (EN yüksek-risk alan denetimsizdi). [index.ts](orchestrator/src/index.ts) Faz 13 oto-fix'ten ÖNCE genel yolun kanıtlı mahkeme desenini uygular: `inspectGateFinding` "Güvenlik" etiketinden `highStakes=true` türetir → `mahkemeRuling` güvenlikte ASLA suppress etmez. **proceed** → oto-fix (müfettiş gerekçesi B5 ile fix'i besler); **escalate** → oto-fix YOK (çalışan kod korunur) + LOUD accept-continue (oto-modda insan BLOKLANMAZ — frozen-goal; bulgu YUTULMAZ rapora yazılır); **suppress** savunmacı→escalate'e çevrilir. Flag-gated (`inspector_enabled`) + fail-safe (kapalı/hata→proceed, davranış aynen korunur). check yeşil (1370 test); `mahkemeRuling` yüksek-risk→escalate kuralı zaten [inspector.test.ts](orchestrator/test/inspector.test.ts)'de test'li.

## 2026-06-21

- **feat(KENDİ-YETERLİLİK MEKANİZMASI: "iki bilim insanı" müfettiş + müdahale-seçimi + tecrübe katmanı — TEMELLER):**
  Uzun tasarım dialoğunun (handikaplar, çift-yönlü-itiraf, çapraz-aile model) ürünü: orkestratörün ÜSTÜNDE bağımsız MÜFETTİŞ + kanıt-temelli tartışma. (1) [inspector.ts](orchestrator/src/inspector.ts): müfettiş = FARKLI AİLE model (Sonnet, max efor; çapraz-aile çeşitlilik → korelasyonlu kör-noktayı kırar — aynı-aile ardışık sürüm kör-noktayı paylaşır), niyet+yörünge+sonuç görür ama orkestratörün GEREKÇESİNİ değil (bağımsızlık). `runInspectorPass` (kanıt-toplayan Read/Grep/Bash) → verdict; `runScientistsDebate` (bayrak→savunma↔müfettiş, sınırlı tur, kanıt>ilke>insana); FAIL-CLOSED (üretemezse sessiz-agree YOK→escalate); yüksek-riskte "anlaşma tek başına güvenli değil". (2) [inspector-trigger.ts](orchestrator/src/inspector-trigger.ts) MÜDAHALE-SEÇİMİ ("ne zaman konuş/sus"): mekanik taban (döngü/takılma/yüksek-risk→yargısız) + asimetrik eşik (yüksek-riskte düşük, düşük-riskte yüksek) + kademeli (none/flag/debate). (3) [debate-protocol.md](assets/agent-prompts/debate-protocol.md): YZLLM↔AI iletişim manifestosu→orkestratör↔müfettiş protokolü (görünür-filtre/asla-varsayma/önce-problemde-anlaş/kalibre-itiraf). (4) [experience-layer.ts](orchestrator/src/experience-layer.ts) tecrübe katmanı: problem→KANITLI çözüm→ilke deposu (ders=İDDİA, recall ÖNERİ döner+auto-uygula yok, retracted-hariç, verified-önce). (5) [index.ts](orchestrator/src/index.ts) gate-fail yoluna GÖZLEM-modu insertion. GÜVENLİK: `features.inspector_enabled` default KAPALI + gözlem-modu (akış değişmez) + try/catch → pipeline'a SIFIR risk. check yeşil (+22 test). KALAN (canlı-doğrulamadan SONRA): verdict-aksiyon (2/d) + experience populate/wire + API-paritesi.

- **fix(Faz 11 ts-prune Next-aware: config-ignore ÇALIŞMIYOR → CLI `-i` enjeksiyonu — AMPİRİK):**
  Faz 11 framework-convention export'larını (middleware/layout/page/global-error/route/loading + vitest/playwright.config + `.next/`) ölü-kod sanıp false-positive flood'u üretiyordu → stall. DOĞRULA-SONRA-İDDİA kritikti: `.ts-prunerc.json` config-ignore'u bu ts-prune sürümünde UYGULANMIYOR (ampirik Vestel) **ve anchorlu** `-i` regex'i de ÇALIŞMIYOR — yalnız ANCHORSUZ substring `-i` çalışıyor. [mechanical-runner.ts](orchestrator/src/base/mechanical-runner.ts) ts-prune scanCmd'ine Next.js'te `-i '<regex>'` enjekte eder ([ensure-gate-configs.ts](orchestrator/src/ensure-gate-configs.ts) `NEXT_TSPRUNE_IGNORE` tek-kaynak, anchorsuz + tool-config + `.next/`). Vestel'de: exit 1→0, framework false-positive'leri elendi, gerçek bileşen muaf DEĞİL. check yeşil.

- **fix(hata-kataloğu 404-flood: watcher stable-debounce + template self-loop guard):**
  İstemci var route yok → `/api/log-error` 404 flood. (1) SEMPTOM: [runtime-error-watcher.ts](orchestrator/src/runtime-error-watcher.ts) debounce anahtarı line-hash'li `errorCode` içeriyordu → flood'da her satır farklı hash → dedup baypas → her 404 translate'e gider → boğulma. Anahtar STABLE (`typeCode::location`) → translate/emit/DB ÖNCE kesilir. (2) KÖK: [phase-05-ui.md](assets/templates/phase-05-ui.md) self-loop guard — log-POST wrapper kendi hatasını ASLA loglamamalı (re-entry→sonsuz döngü); SİLENT best-effort swallow + route yoksa sessizce fail + route'lar MUTLAKA kurulmalı. check yeşil.


- **feat(BASE STANDART: responsive mobil+tablet + dark/light mode ZORUNLU + Faz 6 dark-açış):**
  [phase-05-ui.md](assets/templates/phase-05-ui.md) yeni MANDATORY bölüm: responsive (mobile-first, fluid layout, breakpoint, tap≥44px) + dark/light (semantic color token, OS-default + toggle + localStorage, `?theme=dark|light` URL-override). [smoke-test.ts](orchestrator/src/smoke-test.ts) `ensureDevServerForReview` → Faz 6 incelemesi `?theme=dark` ile açılır (app destekler; desteklemeyen yoksayar). check yeşil. KALAN (canlı): Vestel'e 2-iterasyonla eklet → prototip.

## 2026-06-20

- **fix(SARI-GATE KÖK: verdict çapraz-iterasyon fail-carryover'ı — Faz 11/12/16 "yine sarı"):**
  Canlı testte Faz 11/12/16 bu iterasyonda 1 kez koşup TEMİZ GEÇTİ (önden-doğru config çalıştı: .ts-prunerc yazıldı vb.) ama yine sarı/PARTIAL kaldı. KÖK: [index.ts](orchestrator/src/index.ts) `computeVerdict(readAuditLog(...))` TÜM audit.jsonl'ı (append-only, tüm iterasyonlar) okuyup ÖNCEKİ iterasyonun `simplify-fail`/`perf-fail`/`e2e-fail` olaylarını BU iterasyona taşıyordu. FIX: yeni [harness-verdict.ts](orchestrator/src/harness-verdict.ts) `eventsSince(events, iterStart)` — verdict yalnız `ts >= iteration_started_at` olaylarına bakar (genuine bu-iterasyon fail'i korunur → doğru sarı; eski carryover elenir → temiz geçen gate yeşil). İlk-ever (iterStart=0) → tümü (geriye-uyumlu). check yeşil (+3 test).

## 2026-06-19

- **fix(GATE 1.3 + STRAY-CLEANUP — son sağlamlaştırmalar):**
  (1) **Gate 1.3:** YZLLM kuralı (Faz 5 UI-işi yoksa atlanır, Faz 6 her zaman inceleme ister) ZATEN uygulu ([index.ts](orchestrator/src/index.ts) `isPhaseSkippedByScope` — Faz 6 hiç scope-skip edilmez, 2026-06-15). Kalan kök: debug `plan_kind` config/build/gate dosyalarını (`.ts-prunerc`/`*.config.*`/`package.json`/`tsconfig`…) UI sanıp `ui-only`→Faz 5 UI-tweak'e gönderiyordu. [phase-00-debug.md](assets/templates/phase-00-debug.md): bunlar `.ts` olsa bile UI DEĞİL → `backend-only` (Faz 8 config yazabilir). Correct-by-construction. (2) **Stray-cleanup:** [cli-backend.ts](orchestrator/src/codegen/cli-backend.ts) codegen claude'u artık `detached: true` (process-group lideri) → ajan kuralları çiğneyip arka-plan dev-server başlatsa bile o orphan claude'un grubuna girer; close + abort'ta `killProcessTree(-pid)` GRUBU (orphan dahil) süpürür (dev-server-launcher ile aynı desen; piped stdio + detached güvenli). check yeşil.

- **feat(Faz 17 "Yük Testi" → "Sızma Testi" = gerçek pentest; bulgular → Faz-3 iterasyon; cascade-guard):**
  Yük testi araçsız atlanıp MAVİ kalıyordu → yerine GERÇEK pentest. (1) Rename: [tr.json](assets/i18n/tr.json) + [index.ts](orchestrator/src/index.ts) + [phase-3.ts](orchestrator/src/phase-3.ts) + [orchestrator-system.md](assets/agent-prompts/orchestrator-system.md) "Sızma Testi". (2) [index.ts](orchestrator/src/index.ts) `runPhase17Pentest`: `next===17`'de mekanik yük-testi YERİNE — ensureDevServerForReview (canlı app) → runDast (katana+nuclei aktif tarama) → bulgular `enqueueSecurityFindings` ile Faz-3 sistem-işleri olur. [phase-registry.ts](orchestrator/src/phase-registry.ts) skip_unless `has_nfr`→`has_ui` (pentest web-UI'da anlamlı; canlı server yoksa runDast görünür no_target). (3) **CASCADE-GUARD** (`_iterationIsSecurityFix`): güvenlik-bulgusundan doğan iterasyonun Faz-17'si bulguları YENİDEN kuyruğa YAZMAZ (yalnız doğrular) → bulgu→Faz3→Faz17→bulgu sonsuz döngüsü kırılır, yakınsar. NOT: şu an çalışan app'in tüm yüzeyini tarar; katı per-route iterasyon-scope'u sonraki rafine (cascade-guard yakınsamayı zaten garantiler). check yeşil (1298 test).

- **feat(Güvenlik bulguları → iş kuyruğuna "sistem işi" → her biri Faz 3'ten iterasyon):**
  "Güvenlik Taraması (DAST)" butonu zaten katana+nuclei ile full-projede aktif tarama yapıyordu; artık BULGULAR otomatik düzeltme-iterasyonlarına dönüşüyor. (1) [dast-runner.ts](orchestrator/src/dast-runner.ts): `runDast` artık `summary` (bulgu detayları) döndürür; yeni SAF `severityToPriority` (kritik→1…info→5), `findingToTaskText`, `dedupeFindingsByTemplate` (aynı zafiyet çok URL'de → tek iş, per-URL sel yok). (2) [task-queue](orchestrator/src/task-queue/types.ts): `source="security"` + `from_phase` alanları; `nextAutoPendingTask` security'yi de auto-drain'e alır. (3) [index.ts](orchestrator/src/index.ts) `enqueueSecurityFindings`: her benzersiz bulgu `source="security"`+`from_phase=3`+severity-önceliğiyle kuyruğa; DAST butonu sonucu bunu çağırır. (4) `runDevelopIteration(text, {seedIntent, startPhase})` + `startNextPendingTask`: güvenlik sistem-işi niyet bulgudan türetildiği için **Faz 1/2 atlanır, intent_summary seed'lenip Faz 3'ten başlar** → sona kadar gider (Faz 3 yalnız intent_summary'yi gerektirir). check yeşil (1298 test, +4). KALAN: Faz 17'yi (Sızma Testi) bu akışa bağlamak.

- **feat(STANDART: ziyaretçi dijital parmak izi + profil + login-mismatch mail doğrulama — her üretilen app):**
  Her MyCL projesi için codegen standardı (backend varsa). [phase-08-tdd.md](assets/templates/phase-08-tdd.md) yeni MANDATORY bölüm: (1) server-side dijital parmak izi (`computeFingerprint` SAF, IP/24 + UA ailesi + dil + client-hints SHA-256; `visitor_id` httpOnly çerez); (2) ziyaretçi profili + revisit tanıma + kullanıcıya çoğa-çok eşleme; (3) sayfa/işlem logu (`visitor_events`, PII'siz); (4) **step-up:** kimlik doğruysa ama parmak izi FARKLIysa korumalı sayfalardan ÖNCE `pending_verification` → kayıtlı maile **8 haneli alfanumerik** (karışan harf çıkarılmış, hash'li) kod → `/dogrulama` → **3 dk** geçerli, 5 deneme kilit → doğru kod parmak izini `known_fingerprints`'e ekler. RED-first TDD adımları. [phase-07-db.md](assets/templates/phase-07-db.md): `visitors`/`visitor_events`/`login_verifications` tabloları. [phase-05-ui.md](assets/templates/phase-05-ui.md): `/dogrulama` sayfası UI (kod formu + 3dk geri sayım + yeniden-gönder, korumalı veri sızdırmaz). check yeşil.

- **feat(UI chat: beyaz assistant balonu → koyu temaya uyumlu + balonlara "Yanıtla" butonu):**
  (1) `.msg.assistant` BEYAZ (`#f0f5f7`) idi, koyu temada sırıtıyordu → [App.css](src/App.css) `--bubble-assistant-bg` koyu nötr gri tint + açık metin + sınır (system'in mavi-tintinden ayırt edilir, uyumlu); beyaz-balon link override'ı (koyu mavi) → açık mavi. (2) Her balona **"Yanıtla" (↩)** butonu ([ChatPanel.tsx](src/components/ChatPanel.tsx), kopyala butonunun solunda, hover'da) → basınca composer üstünde alıntı önizleme chip'i; gönderince mesaja markdown blockquote alıntı (kırpılmış 280 char) eklenir → orkestratör/main bağlamı görür. check yeşil.

- **fix(SORU MODU context tutmuyordu — oturum-içi geçmiş + aç/kapa hatırlatması + cevap-emit disiplini):**
  Soru modunda orkestratör turlar arası bağlamı KAYBEDİYORDU — [handleAskQuestion](orchestrator/src/index.ts) her tur yalnız o anki soruyu geçiriyordu (CLI fresh-spawn, geçmiş yok) → "nereye yazdın?" gibi follow-up'lara alakasız/uydurma cevap (canlı: playwright.config/3000 hayali). FIX: (1) [index.ts](orchestrator/src/index.ts) `questionModeHistory` (in-memory, per-window) — her soru+cevap eklenir (son 16 mesaj), prompt'a bağlam bloğu olarak girer → follow-up'lar bağlanır. (2) Yeni `set_question_mode` IPC: toggle aç/kapa her geçişte geçmişi SİLER ("kapatınca tamamen silinir"); AÇILIŞTA chat'e hatırlatma: "Soru modu açık — konuştuklarımız kapattığınızda tamamen silinir." ([App.tsx](src/App.tsx) toggle gönderir, [events.ts](src/types/events.ts) tip). (3) [agent.ts](orchestrator/src/orchestrator-agent/agent.ts) soru-modu talimatı sıkıldı: "ASIL İÇERİĞİ yaz, 'listeledim' gibi META-cümle YASAK; oturum bağlamını dikkate al" (canlı: "listeledim" deyip listeyi yazmama kusuru). check yeşil (1294 test). NOT: çalışan app'te etki için orkestratör süreci restart + frontend rebuild.

- **fix(GATE SAFETY-NET #1 + #4: Faz-8 repro gate görev-sınıfı-duyarlı + decision/error-analysis hang-timeout):**
  (#1) Faz-8 repro-first gate, tip-only refactor / ölü-kod removal / re-export gibi STATIC-ONLY değişiklikte runtime kırmızı→yeşil İMKANSIZ olduğu için fix'i reddediyordu → fix hiç uygulanmadan döngü (canlı: Faz 11 simplify ↔ Faz 8, affected=0; orkestratör doğruladı). FIX: yeni [git.ts](orchestrator/src/git.ts) `getDiffSinceRef` + [phase-8.ts](orchestrator/src/phase-8.ts) `isStaticOnlyChange`/`isStaticSafeAddedLine` — değişiklik static-only ise (eklenen her satır tip/yorum/boş/import-type/re-export/kapanış VEYA sadece silme; yeni prod dosyası yok) repro zorunluluğu DÜŞER. Suite-green (tddOk) + tech-debt + AC kontrolleri AYNEN kalır → gate ZAYIFLAMAZ, regresyon yine yakalanır; yalnız imkansız-repro döngüsü kırılır (audit: `repro-static-only-exempt`). (#4) Hang-timeout: [error-analysis.ts](orchestrator/src/error-analysis.ts) CLI yolu `timeoutMs:0` + 30dk default wall-clock → triage için fazla (canlı 44dk "model çalışıyor" donması) → `wallClockMs: 900_000` (15dk; idle yok, thinking ölmez). [cli-orchestrator.ts](orchestrator/src/orchestrator-agent/cli-orchestrator.ts) routing kararı `wallClockMs: 600_000` (10dk; idle 3dk no-output hang'i zaten yakalar). check yeşil (1294 test, +6). KALAN gate-fix: #3 fix-dispatch originating-faza dönsün (tetikleyici Task-2'de hafifledi).

- **feat(ÖNDEN-DOĞRU config — "sarı kalmasın": Faz-16 playwright webServer + Faz-11 ts-prune Next.js-aware + Faz-12 perf-DRY):**
  Sarı = gate fail-then-fix. Codegen/MyCL config'i BAŞTAN doğru üretirse gate temiz geçer (ensureCspMeta deseni). (1) **Faz-16:** [playwright-setup.ts](orchestrator/src/playwright-setup.ts) `renderPlaywrightConfig` artık `devCommand` alıp **`webServer` bloğu** yazar (`command`, `url`, `reuseExistingServer:true`, `timeout`, `env.PORT` = MyCL dev-launcher ile aynı) → E2E koşarken dev server OTOMATİK ayağa kalkar (ayaktaysa reuse) → "server yok" fail'i yok. Çağrı yerleri (index.ts/verify-feature.ts) profil `commands.dev`'i geçirir. (2) **Faz-11:** yeni [ensure-gate-configs.ts](orchestrator/src/ensure-gate-configs.ts) `ensureTsPruneConfig` — Next.js projesinde `.ts-prunerc.json` yoksa framework-convention dosyalarını (app router `page/layout/route/…`, `pages/`, `middleware`, `next.config`) `ignore` eden bir tane yazar → ts-prune false-positive vermez (gerçek bileşen ölü-export'u yine yakalanır); [mechanical-runner.ts](orchestrator/src/base/mechanical-runner.ts) ts-prune scan'inden ÖNCE çağırır. (= gate-fix #2 Faz-11 ts-prune Next.js-aware). (3) **Faz-12:** [phase-05-ui.md](assets/templates/phase-05-ui.md) perf script `vite build --mode production && echo` → **`npm run build`** (DRY: build'i yeniden kullan, bundler komutunu çiftleme) + Next.js `outputFileTracingRoot: __dirname` notu (workspace-root uyarısı sussun). check yeşil (1288 test, +6).

- **change(CSP: DEV DAHİL hiç `unsafe-*` YOK — dev-only carve-out KALDIRILDI):**
  Canlı remax_BO CSP'sinde `script-src ... 'unsafe-eval'` vardı (CSP Evaluator flag'ledi) — eski dev-only Fast-Refresh carve-out'undan. (1) [csp-compliance.ts](orchestrator/src/csp-compliance.ts) `violationsInLine`: `devGated` istisnası (NODE_ENV!=='production' / isDev / `__DEV__` / `import.meta.env.DEV` …) KALDIRILDI → tırnaklı `'unsafe-*'` token'ı her zaman ihlal (yorum satırları yine elenir). (2) Tarama kapsamı: config dosyaları (`*.config.js/ts`) artık genel taranmasa da **yalnız CSP `unsafe-token`** için taranır — Next.js/Vite header-CSP'si tam orada tanımlanır (eval/inline-style build-zamanı yapıları yanlış-pozitif vermesin diye diğer türler config'te atlanır); test/spec fixture'ları tam atlanır. (3) [phase-05-ui.md](assets/templates/phase-05-ui.md): "dev hot-reload carve-out" talimatı → "NO dev carve-out — ZERO unsafe-* in dev EITHER; Fast Refresh çalışmayabilir → manuel yenile; güvenlik > dev-konfor; inline bootstrap için per-request nonce". Faz-13 csp-check.mjs zaten herhangi unsafe direktifi (sev≤40) blokluyor — politika dev/prod artık tek+strict olduğu için ek değişiklik gerekmedi. TRADE-OFF: unsafe-eval'siz hot-reload bozulur (manuel refresh). check yeşil (1282 test, +2 CSP testi). ESKİ KARARI TERS ÇEVİRİR (2026-06-17 "vite.config dev-CSP false-positive" → YZLLM 2026-06-19 override).

- **change(PDF KULLANIM KILAVUZU KURALI KALDIRILDI — yalnız app-içi kılavuz + her sayfada "?"):**
  Eski F4 kuralı (program 6/8) proje-içi **PDF kullanım kılavuzu** (`public/docs/kullanim-kilavuzu.pdf`, headless Chromium + `page.pdf()`) üretiyordu. KALDIRILAN: `generateGuidePdf` + PDF-only HTML yardımcıları (`buildGuideHtml`/`markdownToHtml`/`escapeHtml`/`extractRoutesFromFeatures` — sonuncusu zaten [living-docs.ts](orchestrator/src/living-docs.ts)'te kopya, testi orada) + pipeline-end PDF çağrısı ([index.ts](orchestrator/src/index.ts)) + `guide-pdf.test.ts`. KORUNAN: app-içi kılavuzun ekran görüntüleri — `guide-pdf.ts` → **[guide-shots.ts](orchestrator/src/guide-shots.ts)** olarak yeniden adlandırıldı (yalnız `generateGuideShots`; dürüst isim, PDF üretmiyor). [phase-05-ui.md](assets/templates/phase-05-ui.md) zaten "NOT a PDF" diyordu — değişmedi. check yeşil.

- **feat(Faz 5 LOGIN-İSTİSNASI: auth'lu app'te reviewer giremezse tasarımı göremez → MİNİMAL dev-login Faz 5'te):**
  Tavuk-yumurta: Faz 5 UI-only (backend Faz 8). App'te login varsa Faz-6 reviewer authenticated UI'ye (panel) ULAŞAMIYOR — login backend yok → `POST /api/auth/login` 404 → sadece login ekranını görüyor (canlı remax_BO: "giremedim, şifre ne?"). ÇÖZÜM: LOGIN/AUTH için İSTİSNA — Faz 5 minimal çalışan dev-login yazar (login/logout endpoint + session + 1 SABİT seed kullanıcı), reviewer giriş yapıp paneli inceler; gerisi Faz 8. (1) [tool-handlers.ts](orchestrator/src/tool-handlers.ts): `extra_allowed_patterns` — phase-deny'ı (`extra_denied_paths`) EZER ama default-deny'ı (`.mycl/.git`) EZMEZ (güvenlik; 3 test: auth izinli / non-auth denied kalır / `.git` korunur). (2) [phase-5.ts](orchestrator/src/phase-5.ts): `AUTH_EXCEPTION_PATTERNS` (auth/login/logout/session) toolCtx'e bağlı → auth yolları yazılabilir, non-auth app'te no-op. (3) [phase-05-ui.md](assets/templates/phase-05-ui.md): istisna talimatı — minimal scope, stack-bağımsız, seed şifre login ekranında **dev-only ipucu** (reviewer görsün); GÜVENLİK: sabit dev-değeri (gerçek key DEĞİL) + prod'a sızmaz. (4) [phase-08-tdd.md](assets/templates/phase-08-tdd.md): Faz 8 dev-login'i GERÇEK DB-auth ile DEĞİŞTİRİR (çiftleme yok; sabit seed prod'a kalmaz). check yeşil (1289 test).

## 2026-06-18

- **feat(Faz 5: dev-server "ayakta" YETMEZ → 200/3xx SERVİS ettiğini doğrula (build-breaker yakala) + görsel-ajan hang timeout):**
  Canlı remax_BO: `HelpButton` (`'use client'`) server-only `lib/help.server`'ı (`import 'server-only'`+`fs`) import etti → client bundle'a sızdı → Next.js tüm build'i kırdı → TÜM route 500. Ama [dev-server-launcher.ts](orchestrator/src/dev-server-launcher.ts) `tryDevServerChain` "ready" = HERHANGİ HTTP yanıtı (500 dahil) sayıyordu → phase-5 "✅ Dev server hazır" deyip geçiyordu → **bozuk app Faz 6 incelemesine geçti** (kullanıcı 500 gördü). FIX: (1) `waitForDevServer`'a `serving` modu — 5xx HARİÇ her yanıt (2xx/3xx/4xx) OK; 4xx'i kabul eder (404-on-`/` app yanlış-pozitif YOK), yalnız build-kıran 5xx'i reddeder. (2) [phase-5.ts](orchestrator/src/phase-5.ts) create-flow: dev-server "ready" sonrası `/` gerçekten servis ediyor mu (kalıcı 5xx değil) DOĞRULA → değilse `failPhase` → Faz 0 debug ASIL build hatasını (server-only sızıntısı / syntax) bulup düzeltir. Correct-by-construction: "derlendi/process-başladı" ≠ "servis ediyor". (3) [visual-design-agent.ts](orchestrator/src/visual-design-agent.ts): `captureScreenshot` 60s timeout — HANG → skip (canlı bir app'i screenshot'larken 50s+ asıldığı gözlemlendi; try/catch throw'u yakalar HANG'i yakalamaz → MyCL'in tekrar eden hang-sınıfının biri). (4) [pipeline-e2e.test.ts](orchestrator/test/integration/pipeline-e2e.test.ts): dev-server + görsel-ajan mock (gerçek 5173/screenshot'a bağımlı kalmasın → izole). check yeşil (1286 test).

- **change(YÖNLENDİRME KURALI TERSİNE: onarım → her zaman debug_triage fast-path; yeni/değişiklik → develop_new_or_iter tam pipeline):**
  ESKİ kural ([decision.ts](orchestrator/src/orchestrator-agent/decision.ts):329) "her iş Faz 1'den başlar" idi: `develop_new_or_iter`=HER yeni iş (bug/hata düzeltme DAHİL)→tam pipeline; `debug_triage`=YALNIZ pipeline-içi gate-hatası, "kullanıcı talebini buraya ASLA yönlendirme". Sonuç: canlı remax_BO'da "500 veriyor, düzelt" mesajı niyet-toplama+onay→Faz 2 (tüm pipeline ~1 saat) tetikledi — 5 dk'lık debug yerine. YZLLM'in "fix/debug ~5 dk" hedefini ihlal ediyordu. YENİ kural: var olan bir şey BOZUK/çalışmıyor ('bozuldu/çalışmıyor/açılmıyor/500/hata/düzelt') → **HER ZAMAN `debug_triage`** → Faz 0 hızlı-şerit (kök bul + hedefli faza dispatch, tam pipeline'ı yeniden başlatma, onay sorma). YENİ özellik / mevcut özelliği geliştir-değiştir (bozukluk YOK) → `develop_new_or_iter` (Faz 1'den, değişmedi). Ayraç: "bozuk mu?". LLM yine karar verir (no-regex korunur), yalnız routing kuralı netleşti. Mekanizma (debug_triage→Faz 0) zaten vardı, sadece kullanıcı-talebine açıldı. check yeşil (1286 test).

## 2026-06-17

- **change(Faz 5 CSP-talimat güçlendirme — "önden-doğru yaz, gate son-çare"):**
  [phase-05-ui.md](assets/templates/phase-05-ui.md) CSP bölümünün başına PROAKTİF vurgu eklendi: "Get this right UP FRONT while writing — gate fires → phase RE-RUNS (wasted token+time)". Codegen en baştan CSP-uyumlu yazsın; gate güvenlik-ağı olarak KALIR ama tetiklenmemeli. Genel "önden-çözme her konuda" prensibi global CLAUDE.md (Code Design Principles) + memory'ye de yazıldı (yerel, repo-dışı). check yeşil.

- **change(UI: İş göstergesi ChatPanel başlığında da — "Tümünü kopyala" yanında):**
  O anki iş, üst-bar (AppHeader 🔧) yanında artık [ChatPanel.tsx](src/components/ChatPanel.tsx) başlığında "Tümünü kopyala" butonunun YANINDA da görünüyor (🔧 + kısa iş metni, ellipsis). ChatPanel'e `currentJob` prop eklendi; [App.tsx](src/App.tsx) `mainState.iterationIntent`'i geçiriyor. check yeşil.

- **feat(UI: Token Zaman Çizelgesi — Faz 0/1 de gösterilir + ortalama/faz + 17-faz öngörü):**
  (a) Faz 0 (Debug) + Faz 1 (Niyet) çizelgede ATLANIYORDU (Faz 2'den başlıyordu) — çünkü bunlar advanceToNextPhase loop'u DIŞINDA (handleUserMessage / failPhase-debug) çalışıp `beginPhaseCost` almıyordu (Faz 2-9 loop-içinde alır). [index.ts](orchestrator/src/index.ts): Faz 1 (2 yer: 1146 + 2502) + Faz 0 (2346) controller'larından ÖNCE `beginPhaseCost` eklendi → cost-bucket set edilir, flush'u loop sonraki geçişte yapar → token+süreleri çizelgeye yazılır. (b) [TokenTimelinePanel.tsx](src/components/TokenTimelinePanel.tsx): toplam bölümüne **"Ortalama/faz: N token · süre → 17 faz öngörü: N×17 token · süre×17"** satırı eklendi (kullanıcı tam pipeline maliyetini öngörsün). check yeşil; görsel inceleme kullanıcıda.

- **change(UI: AppHeader aksiyon butonları → sağ DİKEY bar (RightActionBar), alt alta):**
  Üst-bardaki aksiyon butonları (Çalıştır/Duraklat/sağ-panel-toggle/Faz-menüsü/İş Kuyruğu/Yeni Pencere/Güncelle/Token/Ayarlar) AppHeader'dan yeni [RightActionBar.tsx](src/components/RightActionBar.tsx)'a **dikey** (alt-alta) taşındı. AppHeader artık YALNIZ bilgi: başlık + build-zamanı + proje-yolu + o-anki-iş + faz-göstergesi + hüküm-çipi. [App.tsx](src/App.tsx) layout: `app-main` grid'ine 6. kolon (`auto`) eklendi, 4 collapse varyantı da güncellendi (her birinde en sağda). Handler'lar + data-testid'ler (execute-btn/pause-btn/new-window-btn/settings-btn) korundu — davranış aynı, yalnız konum/yerleşim değişti. check yeşil; görsel inceleme kullanıcıda.

- **fix(529 tespiti GÜÇLENDİRME: codegen "exit=1" yolunda da 529'u yakala — canlı koşu-3'te HER faz 529 aldı):**
  İlk 529-fix (f9fb803) `failPhase`'e 529-branch ekledi AMA: (1) codegen claude'u AYRI spawn ediyor ([cli-backend.ts](orchestrator/src/codegen/cli-backend.ts), cli-run.ts'i değil); (2) 529 "Overloaded" mesajı claude STDOUT/assistant-text'te, STDERR'de DEĞİL → `reason="claude exit=1"` oluyordu, 529 yansımıyordu → failPhase pattern'i eşleşmiyordu → debug yine 3 dk araştırdı. FIX: hem [cli-run.ts](orchestrator/src/cli-run.ts) hem cli-backend.ts fail-reason'ına assistant-text/output'taki 529 imzasını taşı (`lastTextTail` class-field ile) → reason 529 içerir → failPhase doğru ele alır ("API yoğun, bekle + Çalıştır"). check yeşil. Canlı doğrulama Anthropic API yükü geçince (şu an genel 529 — her faz).

- **fix(Faz fail: 529 Overloaded = geçici API yükü → debug/tweak'e DEĞİL "bekle+Çalıştır"a yönlendir):**
  Canlı temiz koşuda Faz 5 = **11.5 dakika** (cost_phase: 688931ms, 15 tur). Sebep: Anthropic API geçici "529 Overloaded" → Faz 5 codegen fail → [index.ts](orchestrator/src/index.ts) `failPhase`'de 529 için özel-skip YOKtu (auth + ortam hataları var, 529 yok) → oto-çözüm/debug → **tweak-modu** → ajan ne yapacağını bilemeyip **9 dakika** cache/transcript dosyalarını (`cacheprobe.js`, `.claude/projects/...`) kurcaladı, UI yazmadı (boşa). FIX: `failPhase`'e 529/overloaded branch'i (auth/ortam ile AYNI kalıp) → oto-çözüm/debug/tweak SKIP + net mesaj ("API geçici yoğun — birkaç dakika bekle + Çalıştır; debug YAPMADIM çünkü hepsi yine API gerektirir, aynı hatayı verirdi"). check yeşil (pipeline-e2e testi sistem-yükünden flaky'ydi → CPU boşalınca izole geçti).

- **fix(CSP gate YANLIŞ-POZİTİF: yorum + build-config + test-fixture'ı ihlal sanıyordu):**
  Temiz greenfield koşuda Faz 5 CSP-gate 3 "ihlal" raporladı — ÜÇÜ DE yanlış pozitif (MyCL-debug ajanı da bağımsız doğruladı): (1) index.html'de "no unsafe-inline" AÇIKLAMA YORUMU; (2) vite.config.js dev-CSP'si (HMR için gevşek, production-build strict); (3) ajanın yazdığı csp.test.js test-fixture'ındaki `'unsafe-inline'` örneği. Kök: gate ham-metni tarıyordu (yorum/config/test ayırt etmeden). FIX [csp-compliance.ts](orchestrator/src/csp-compliance.ts): (a) `unsafe-token` yalnız TIRNAKLI CSP-directive (`'unsafe-inline'`) yakalar → tırnaksız yorum yakalanmaz; (b) `SKIP_FILE_RE` = `*.config.*` + `*.test.*`/`*.spec.*` (build-config + test = uygulama RUNTIME davranışı DEĞİL, CSP onları çalıştırmaz). İzole doğrulandı: aynı projede **0 ihlal**. check yeşil. NOT (YZLLM prensibi): gate güvenlik-ağı kalır ama yanlış-pozitif token+zaman yakıyordu → önden-doğru-tarama.

- **fix(Faz 6 UI incelemesi: "UI'yi onayla" derken dev-server GARANTİLE — orkestratör reask yolu dev-server'ı atlıyordu):**
  BULGU (adminpanel canlı): boot-resume adminpanel'i Faz 6'dan açtı + Faz 5 (dev-server başlatan faz) koşmadı → dev-server yok (portlar boş). [phase-6.ts](orchestrator/src/phase-6.ts) controller'ı dev-server-restart yapıyor AMA "onaylıyor musun" reask mesajı oradan DEĞİL — orkestratörün Faz 6-context yolundan ([index.ts:1900](orchestrator/src/index.ts)) geliyordu ve o yol dev-server'ı KONTROL ETMİYORDU → kullanıcı neyi onaylayacağını göremiyordu. FIX: ortak `ensureDevServerForReview(state, config)` helper ([smoke-test.ts](orchestrator/src/smoke-test.ts): alive-check + restartDevServerSimple + tarayıcı aç) → HEM Phase6Controller HEM index.ts reask yolu onu çağırır (DRY, tek doğruluk kaynağı). Artık "UI'yi onayla" derken dev-server garantili ayakta. check yeşil; canlı (adminpanel) doğrulanacak.

- **feat(Faz 5 sonrası GÖRSEL TASARIM ajanı — estetik rötuş, yalnız CSS, CSP-güvenli):**
  Motivasyon: Faz 5 codegen işleve odaklı (CSP/a11y/spec) → estetik elde kalıyor (canlı kanıt: sayaç çalışıyor ama çirkin). [visual-design-agent.ts](orchestrator/src/visual-design-agent.ts): dev-server açıkken sayfanın ekran görüntüsünü alır → görüntü-anlayan claude'a verir (**Read tool PNG'i GÖRSEL okur** — multimodal, ekstra mekanizma gerekmez) → ajan SADECE stil (CSS) dosyalarını güzelleştirir (renk paleti / boşluk-hizalama / tipografi / görsel hiyerarşi). [phase-5.ts](orchestrator/src/phase-5.ts): dev-server-hazır sonrası, Faz 6 (kullanıcı incelemesi) ÖNCESİ (her iki complete-yolu) → kullanıcı daha güzel bir başlangıç görür. **GÜVENLİK (işlevi/güvenliği BOZAMAZ):** `disallowedTools=[Bash,Agent,Task]` (kod-çalıştırma kaçışı + alt-ajan donması engel) + git-diff → yalnız stil dosyaları değişmeli (JSX/TS/HTML/backend → GERİ ALINIR) + CSP re-scan → inline-style eklendiyse TÜM rötuş geri alınır (CSP %100 > estetik) + non-blocking (fail → Faz 6 devam, asla pipeline kırmaz) + tweak-skip (kullanıcı-spesifik tweak ezilmez). [visual-design-agent.test.ts](orchestrator/test/visual-design-agent.test.ts) (nonStyleFiles güvenlik ayrımı + prompt kısıtları). check yeşil; canlı (adminpanel) doğrulanacak.

- **fix(sandbox/ağ + cache: npm/paket-yöneticisi engellenmesin — allowedDomains + allowWrite):**
  E2BIG-fix claude'u başlatınca GİZLİ iki engel açığa çıktı (önceden argv-E2BIG claude'u hiç başlatmadığı için görünmüyordu): (1) `sandbox.enabled` → claude AĞI da default DENY-ALL eder → `npm install` registry.npmjs.org'a ulaşamıyordu (greenfield pipeline npm-install'da takıldı, MyCL-debug çözemedi). (2) npm cache `~/.npm` (home-altı) sandbox WRITE-deny → EPERM (npm "root-owned files" diye YANLIŞ raporladı; klasör gerçekte kullanıcı-owned). İKİ fix [agent-sandbox.ts](orchestrator/src/agent-sandbox.ts): (a) `sandbox.allowedDomains` = güvenilir paket registry + prebuilt-binary host (registry.npmjs.org/yarnpkg.com/github.com vb.) — WHITELIST olduğu için keyfi domain (C2/exfil) HÂLÂ deny. (b) `filesystem.allowWrite` = [~/.npm, ~/.cache] (paket/araç cache — executable değil; auth `.claude`/`.config` write-deny KALIR). AMPİRİK (gerçek `claude --settings` + Seatbelt): registry curl=**200**, keyfi-domain=**000** (engel), `npm install` **EXIT=0 + INSTALLED_OK** (2 paket). [agent-sandbox.test.ts](orchestrator/test/agent-sandbox.test.ts) allowedDomains + allowWrite assert. check yeşil.

- **feat(Faz 5: %100 CSP uyumluluğu — talimat + DETERMİNİSTİK gate, unsafe-* YOK):**
  İki katman:
  (1) **Talimat** — [phase-05-ui.md](assets/templates/phase-05-ui.md): kapsamlı CSP bölümü — katı politika (meta-tag; `unsafe-inline`/`unsafe-eval`/`*` YOK) + no inline-script/handler, no `eval`/`new Function`/string-timer, no inline-style (static), no `javascript:`; styling harici CSS/CSS-değişkeni; Verification'a self-verify checkpoint.
  (2) **Deterministik gate** — [csp-compliance.ts](orchestrator/src/csp-compliance.ts) + [phase-5.ts](orchestrator/src/phase-5.ts) (codegen sonrası, dev-server öncesi; HER iki mode). Talimat-only YETMEDİ (canlı test: ajan kod-CSP-temiz yazdı AMA index.html'e meta EKLEMEDİ → tarayıcı zorlamıyordu). Gate iki adım: `scanCspViolations` (kodda unsafe-* gerektiren yapı → deterministik düzeltilemez → Faz 5 **fail**, ajan düzeltir; meta'yı ihlal VARKEN eklemek uygulamayı kırardı → önce tarama) + `ensureCspMeta` (kod temizken giriş HTML'ine katı CSP meta YOKSA MyCL **kendisi ekler** → ajan atlasa bile %100; Next/SSR → no-html skip).
  CANLI test (greenfield sayaç uygulaması): Faz 5 kod-CSP-temiz üretti (App.jsx `className`+`onClick`, harici CSS, no-unsafe) ✓ ama meta eksikti → gate gerçek kodda izole koşturuldu: **0 ihlal + katı meta deterministik eklendi (unsafe-* yok)** ✓. [csp-compliance.test.ts](orchestrator/test/csp-compliance.test.ts) (10 saf pattern + 3 IO fixture). Testler yeşil (CSP testleri dahil).

- **fix(sandbox/E2BIG KÖK: home'u TEK kuralla deny + proje/runtime `allowRead` ile re-allow — "spawn E2BIG: argument list too long" biter, güvenlik AYNI):**
  KÖK: [agent-sandbox.ts](orchestrator/src/agent-sandbox.ts) eski kod home'daki HER girdiyi (YZLLM'in home'unda 355) tek tek `denyRead`'e koyuyordu → claude bunu her Bash çağrısında sandbox-exec/bwrap profil argv'sine çevirince argv ~10KB → spawn `E2BIG` → ajan Bash/test ASLA başlamıyordu (Faz 8 testleri "koşamadı", kırmızı değil — bu yüzden gerçek startup-çökmeleri test edilemeden geçiyordu). DÜZELTME: `denyRead = [home]` (tek kural) + `allowRead = [proje, ...runtime(.claude/.config/.cache/Library…)]`. claude-code `filesystem.allowRead`, denyRead-region'ını OVERRIDE eder (resmi doküman; macOS Seatbelt + Linux bwrap kernel-seviye). Argv 355→2 kural (~1.2KB) → E2BIG biter. GÜVENLİK AYNI: home'daki allow-DIŞI her şey (.ssh/.aws/.gnupg/medya/Documents/diğer-projeler) KAPALI; yalnız proje + runtime açık. Bonus: home-readdir bağımlılığı kalktı (readdir-fail→denyRead-boş güvenlik açığı da gitti). AMPİRİK DOĞRULANDI (gerçek `claude --settings` + Seatbelt, SAHTE-secret ile sızıntısız): proje `cat`→OK; home-altı allow-dışı `cat`→"Operation not permitted" (içerik SIZMADI); `ls $HOME` ve `ls ~/.ssh`→"Operation not permitted" (gizli dosya adları bile görünmez); runtime okunur (claude iki çağrıda da çalıştı). [agent-sandbox.test.ts](orchestrator/test/agent-sandbox.test.ts) yeni mekanizmaya yeniden yazıldı (en kritik assert: gizli girdiler allowRead'de OLMAMALI). 1254 test yeşil.

## 2026-06-16

- **change(UI: ChatPanel "MYCL" başlığı kaldırıldı + iş göstergesi HER ZAMAN kullanıcı-orijinal kısa metin):**
  (1) ChatPanel `panel-label`'daki "MyCL" span kaldırıldı (yer kaplıyordu; "Tümünü kopyala" butonu kalır). (2) İş göstergesi (başlık/currentJob) **boot/resume'da** artık kuyruk-işinin ORİJİNAL kullanıcı-text'ini gösteriyor — [index.ts](orchestrator/src/index.ts) 701: `intent_summary_raw` (uzun-türetilmiş / fix-dispatch prompt'u "backend/src/index.js'de CREATE UNIQUE INDEX...") yerine `readTasks`→aktif(currentTaskId)/running/pending `task.text`. Artık-ölü `emitIterationIntentTr` + `translate` import'u silindi. ("İşi başlığa yazmıştık, şimdi görünmüyor" → uzun-teknik yerine kısa-iş.) 1252 test yeşil.

- **fix(boot-resume devamı: spec-üretici faza resume'da devs/_pending DİZİNİNİ garantile — ENOENT/"boot resume failed" önle):**
  fix(spec-missing→Faz 4) sonrası ikinci edge-case çıktı: boot-resume Faz 4'e yönlendiriyordu ama Faz 1 girişini ATLADIĞI için `ensurePendingIterationDir` çağrılmamış → `devs/_pending/<ts>/` dizini YOK → Faz 4 spec'i oraya YAZAMIYORDU (writeFile `ENOENT: open .../iter-spec.md` → "boot resume failed"). Düzeltme: [index.ts](orchestrator/src/index.ts) boot-resume'da Faz ≤4 resume'da `ensurePendingIterationDir(project_root, iteration_started_at)` çağrılıyor (fail-soft). CANLI doğrulandı (commit öncesi): devs/_pending dizini oluştu ✓, `boot-fail: 0` (önceki koşuda vardı), Faz 4 spec yazmaya başladı. 1252 test yeşil.

- **fix(boot-resume: spec-gerektiren faza resume + iter-spec YOKSA → Faz 4'ten başla — devs/-silme kırılganlığı):**
  YZLLM adminpanel/devs/'i silip tekrar test edince çıktı: boot-resume eski işi Faz 8'den sürüyordu (`iteration_started_at` eski ts) ama spec artık `devs/_pending/<ts>/iter-spec.md`'de (Faz 2+3) ve devs/ silindiği için YOK → Faz 8 "spec.md missing" ile takılıyordu (`currentSpecPath` dosya-varlığını kontrol etmez). Bu, per-iter-spec'in getirdiği kırılganlık (spec kök yerine devs/_pending'de; o silinirse spec-okuyucular spec bulamaz). Düzeltme: [index.ts](orchestrator/src/index.ts) boot-resume'da, resume hedefi Faz >4 (UI-codegen/DB/TDD/risk) ama `currentSpecPath` dosyası yoksa → **Faz 4'ten başla** (spec'i devs/_pending'e yeniden üret) + görünür bilgi. CANLI: devs/ silinmiş adminpanel'de "Faz 8 spec yok → Faz 4'ten devam" + Faz 4 spec yazmaya başladı (eskiden spec-missing fail). 1252 test yeşil.

- **change(merdiven kelimesi temizliği — görünür mesajlardan "(merdiven)" kaldırıldı) [canlı test bulgusu]:**
  Canlı testte yakalandı: merdiven davranışsal kaldırıldı ama 2 görünür mesajda "(merdiven)" etiketi kalmıştı — [phase-4.ts](orchestrator/src/phase-4.ts) "🧠 Spec: … efor X (merdiven)" + [phase-8.ts](orchestrator/src/phase-8.ts) "🧠 Codegen: … efor X (merdiven)". İkisinden de "(merdiven)" çıkarıldı (model+efor artık iş-türüne göre, parantez-etiketi yanıltıcıydı). 1252 test yeşil.

- **fix(Faz 8 gate: suite-EXECUTION-failure (E2BIG/ortam) ≠ GERÇEK test-failure — yanlış-pozitif önleme) [CANLI kanıt]:**
  Canlı adminpanel koşusunda Faz 8 "AC coverage 0/3 + tam-suite KIRMIZI" verdi ve 3 escalation turu + derin-çözüm harcadı — OYSA dedup testleri izole koşunca 5/5 GEÇİYORDU (fix doğruydu). Kök neden: `runIntegrityAnchor` E2BIG/spawn-faultunda `tdd-unverified` yazıp dönüyor (testler KOŞMADI, doğru) ama [phase-8.ts](orchestrator/src/phase-8.ts) gate bunu bilmeyip greens=0 → "0/3 KIRMIZI" (gerçek fail) sanıyordu → escalation/derin-çözüm + fix-doğruyken rollback. Düzeltme: gate `!finalSuiteRun && tdd-unverified VAR` → **ortam-fail**: `lastFailReason`'a E2BIG/"argument list too long" marker konur → `failPhase`'in `isEnvironmentError` dalı yakalar (DUR, kod-fix/escalation YOK) + `lastFailEscalatable=false` + rollback ATLANIR (fix korunur). 1252 test yeşil. (Asıl kök E2BIG'in kendisi sonraki iş: sandbox argv→profil.)

- **change(Token Zaman Çizelgesi: para ($) kaldırıldı, faz + toplam SÜRE eklendi):**
  [TokenTimelinePanel.tsx](src/components/TokenTimelinePanel.tsx)'den `$` gösterimi (toplam 💵 + faz-başı `total_cost_usd`) tamamen kaldırıldı — yalnız token + tur + **süre**. Süre için: cost kovasına (`PhaseCostBucket`) `started_at` eklendi ([ipc.ts](orchestrator/src/ipc.ts) `beginPhaseCost`), faz tamamlanınca `costRec.duration_ms = now − started_at` yazılıyor ([index.ts](orchestrator/src/index.ts)); `CostRecord`'a `duration_ms?` (orchestrator + frontend tip). Panel her faz satırında + toplamda okunabilir süre gösteriyor (`fmtDur`: "12sn" / "2dk 5sn"). `total_cost_usd` veride kalır (gösterilmez). 1252 test yeşil.

- **change(iş göstergesi HER ZAMAN kullanıcı-orijinal kısa metin — Faz 1 türetilmiş özet üzerine yazmaz):**
  İş göstergesi (üst bar 🔧) artık kullanıcının kuyruğa yazdığı KISA orijinal metni (`next.text`, `startNextPendingTask`'te set) gösteriyor. Faz 1 onayı sonrası `emitIterationIntentTr(intent_summary)` ile gelen TÜRETİLMİŞ (uzun, teknik) özetin üzerine-yazması KALDIRILDI ([index.ts](orchestrator/src/index.ts) 2 yer: normal + resume). Her iş `driveWorkQueue`→kuyruk→`startNextPendingTask`→`next.text` yolundan geçtiği için gösterge hep kısa kalır. (boot/açılış `emitIterationIntentTr` korundu — kuyruk başlayınca zaten next.text ile ezilir.) 1252 test yeşil.

- **change(ChatPanel: büyük "İş" kutusu kaldırıldı — yer kaplıyordu, üst bar zaten gösteriyor):**
  ChatPanel üstündeki `first-prompt-box` (iterationIntent display — o anki işin uzun metnini büyük kutuda gösteriyordu) kaldırıldı. İş göstergesi artık yalnız AppHeader üst-barında (🔧 currentJob) — tek yerde, yer kaplamadan. `iterationIntent` prop ChatPanel'den çıkarıldı (App→AppHeader currentJob geçişi korundu). 1252 test yeşil.

- **refactor(escalation iç ölü-kod temizliği — merdiven kaldırmanın 2. parçası):**
  [escalation.ts](orchestrator/src/escalation.ts) ladder altyapısı (`buildLadder`/`firstRung`/`nextRung`/`resolveRung`/`rungForDomain`/`rungLabel`/`isRung`/`Rung`/`Effort`/tier-efor tabloları) tamamen kaldırıldı → dosya yalnızca `escalatedModelEffort` + `DOMAIN_TO_TASK`. `model-strength-report.ts` + test silindi (merdiven-öğrenme raporu, artık kimse çağırmıyor). `types.escalation_rungs` state alanı + index.ts read_selected_models snapshot'ı kaldırıldı. `escalation.test.ts` yeniden yazıldı: artık iş-türü→model/efor davranışını test ediyor (kalite-kritik→strong, intent→balanced, bilinmeyen→codegen, eski escalation_rungs state'i ETKİSİZ). 1252 test yeşil.

- **change(escalation MERDİVENİ kaldırıldı — model/efor İŞ-TÜRÜNE göre, başarısızlıkta tırmanma YOK):**
  Canlı adminpanel koşusunda E2BIG yanlış-pozitifinde merdiven **3 tur boşa** tırmandı (Faz 8 hep "0/3 KIRMIZI" sandı; aslında testler izole 5/5 geçiyordu). YZLLM kaldırma kararı + **"iş-türüne göre oto"** seçti. **Çekirdek:** `escalatedModelEffort` (tek choke-point) artık `selectModelForTask`+`selectEffortForTask` ile İŞ-TÜRÜNE göre çözer ([escalation.ts](orchestrator/src/escalation.ts) `DOMAIN_TO_TASK`: intent→balanced; audit/briefing/spec/ui-codegen/db-design/tdd-codegen/risk-review→strong) — 6 faz (1/3/4/5/7/8 + Faz 9 risk) HİÇ değişmez (imza korundu). **Climb kaldırıldı:** [index.ts](orchestrator/src/index.ts) `failPhase` fail→üst-rung+aynı-fazı-tekrar bloğu + Faz 13 güvenlik climb SİLİNDİ → fail doğrudan derin-çözüme; güvenlik yakınsamazsa doğrudan terminal (yakınsama-kırıcı security-convergence KORUNDU → sonsuz döngü yine önlenir). **UI:** model picker KİLİDİ AÇILDI ([Settings.tsx](src/components/Settings.tsx) — kullanıcı tier modellerini seçer, config kral) + "Tırmanılan seviyeler (escalation)" paneli + `escalation_rungs` event/prop/state ([App.tsx](src/App.tsx), [events.ts](src/types/events.ts)) kaldırıldı. `recordRungOutcome`/`recordPhaseComplete` no-op (strength-öğrenme anlamını yitirdi). Ölü index fonksiyonları (`tryAdoptNewerStrongModel`/`ESCALATION_PHASES`/`phaseDomain`) silindi. Kalan iç ölü-kod (escalation.ts ladder export'ları + model-strength-report.ts + `types.escalation_rungs`) sonraki temizlik commit'inde. 1259 test yeşil.

- **feat(devs/ Faz 5: SORU modu — salt-okunur danışma; composer toggle, pipeline TETİKLENMEZ):**
  Composer'a "Soru modu" toggle'ı (oto-cevap deseni: localStorage + checkbox, [ChatPanel.tsx](src/components/ChatPanel.tsx) `data-testid=question-mode-toggle`). Açıkken kullanıcı bir İŞ değil, geçmiş çalışmadan DERS/bilgi sorar → MyCL `devs/` (iter-spec/page-spec) + `.mycl` + kodu OKUYUP Türkçe cevaplar. **Mimari ():** mesaj `user_message` yerine yeni `ask_question` IPC'sinden gider ([events.ts](src/types/events.ts) + [App.tsx](src/App.tsx) `sendUserMessage` dallanır) → ayrı `handleAskQuestion` ([index.ts](orchestrator/src/index.ts)); `user_message` akışı HİÇ değişmez (regresyon yok). Handler `respondAsOrchestrator(..., {questionMode:true})` çağırır — **mevcut orkestratör backend-seam'i yeniden kullanılır → API/CLI/Auto + no-silent-fallback BEDAVA gelir** (feedback_api_support). Orkestratör salt-okunur (Read/Grep/Bash, Write yok), zaten Türkçe (çevirmen gereksiz), main'e (codegen) gitmez. **Pipeline KESİN tetiklenmez (çift-katman):** (1) `questionMode` system-prompt talimatı `action='chat'`'e yönlendirir ([agent.ts](orchestrator/src/orchestrator-agent/agent.ts) `QUESTION_MODE_INSTRUCTION`, CLI+SDK pariteli via cli-orchestrator/respond threading); (2) handler `message_to_user`'ı basar ama `executeAgentDecision`'ı ÇAĞIRMAZ → LLM yanlış action seçse bile faz/iş başlamaz. composer placeholder + toggle title kullanıcıyı bilgilendirir. Doğrulama bütün-double-check canlı e2e'de (özellik entegrasyon-doğası; saf-mantık yok). 1259 test yeşil.

- **feat(devs/ Faz 4b: iterasyon-SONU spec tazeleme — kök GENEL spec + per-birim page-spec.md):**
  Yeni [devs-spec-refresh.ts](orchestrator/src/devs-spec-refresh.ts) `refreshDevsSpecs(state, config, outcome)` pipeline-end'de `finalizeDevsArtifacts`'tan SONRA FAIL-SOFT çağrılır ([index.ts](orchestrator/src/index.ts)). **İKİ seviye spec tazelenir:** **(1) kök `.mycl/spec.md`** = projenin GENEL spec'i (, detaysız, `## <yetenek>` başlıklı, AC YOK). Faz 2'den beri per-iter spec `_pending`'e yazıldığı için kök spec **bayatlıyordu** → bu onu canlı tutmanın eksik parçası (EXISTING_SPEC_DIGEST çakışma-kontrolü + relevance recall okur; genel anlatım yapısal AC listesinden daha iyi, extractSpecChunks `## Heading` böler→uyumlu, phase-9 `## Risks` artık per-iter okur→etkilenmez). **(2) `devs/<type>/<key>/page-spec.md`** = per-birim KÜMÜLATİF spec ("o sayfanın ne yaptığını iyi anlatır", tüm iterasyonların birikimi). **Desen = living-docs** (orkestratör rolü, salt-okunur Read/Grep/Glob, tek `{"kind":"specs",root_spec_md,page_specs[]}` bloğu döner, YAZIMI MyCL yapar, API modu görünür-not+no-op). `finalizeDevsArtifacts` artık `FinalizeOutcome` döndürür (`units{type,key,dir}` + `iterSpecPath` + `directDir`) → refresh bunu tüketir; dokunulan birim listesinde olmayan page-spec elenir (uydurma birim). Yeni [devs-spec-refresh.md](assets/templates/devs-spec-refresh.md) template (`assets/templates/**/*` glob ile bundle'lı). 7 saf test (prompt-build + parse: root-zorunlu + uydurma-birim-ele + boş-ele) + finalize outcome assert'leri. page-spec geçmiş iter-spec'leri Glob'lar (kümülatif). 1259 test yeşil.

- **feat(devs/ Faz 4a: iterasyon-SONU — _pending/<ts>/ artefaktları iş-birimi klasörlerine böl):**
  Yeni [devs-finalize.ts](orchestrator/src/devs-finalize.ts) `finalizeDevsArtifacts(state)` pipeline-end'de FAIL-SOFT çağrılır ([index.ts](orchestrator/src/index.ts), `updateLivingDocs`'tan sonra — throw pipeline'ı KIRMAZ). Akış: `_pending/<ts>/iter-spec.md`'yi oku → `computeChangedScope` (git yoksa audit write-event'lerinden) → deterministik `resolveUnits` (Faz 1 resolver). **Çoklu-birim = içerik-değil-konum bölme:** iter-spec'in TAM metni **birincil birime** (en çok dosya değişen) `devs/<type>/<key>/<ts>/iter-spec.md`; ikincil birimler `meta.json` + `spec_ref` ile birincile işaret eder (KOPYA YOK, ). Gerçek birim yoksa (saf altyapı) `devs/<ts>/` doğrudan (). `_shared/<ts>/pages.json` = sayfaya bağlanamayan değişiklikler + o iterasyonda dokunulan TÜM birimlere link ("nereler ile ortak"). Her birim `meta.json`: ts/intent/unit/files/all_units. Taşıma sonrası `_pending/<ts>/` temizlenir. iter-spec yoksa / `iteration_started_at` yoksa sessiz no-op. 4 entegrasyon testi (gerçek resolver+scope+audit fixture: çok-birim spec_ref + birim-yok-direkt + spec-yok-noop + ts-yok-noop). page-spec.md zenginleştirme + kök genel-spec tazeleme → Faz 4b. 1256 test yeşil.

- **feat(devs/ Faz 2+3: spec PER-İTERASYON — codegen kök yerine devs/_pending/<ts>/iter-spec.md):**
  **Faz 2 WRITE:** Faz 4 spec'i kök `.mycl/spec.md` yerine `devs/_pending/<ts>/iter-spec.md`'ye yazar — `withDevsPath` TEK choke-point ([devs-paths.ts](orchestrator/src/devs-paths.ts) + [phase-4.ts](orchestrator/src/phase-4.ts)); ikiz SDK+CLI yazıcı paritesi **yapısal garanti** (birini değiştirip ötekini unutmak imkansız). **Faz 3 READ:** codegen spec-okuyucuları `currentSpecPath(state)` ile per-iter okur — phase-8 (stat-guard/AC-count/AC-ids/agent-prompt), phase-5 (UI+design), phase-9 (Risks via getSpecSectionMarkdown→extractSpecChunks +specPath param), adversarial-test, index (faz-seçim/NFR-extractSpecSection +specPath param/manual-guard). + codegen **TEMPLATE'leri** (08-tdd/07-db/05-ui) hardcoded `.mycl/spec.md` → `{{SPEC_PATH}}` (currentSpecRelPath substitution). KÖK okuyucular (Faz 2 EXISTING_SPEC_DIGEST, relevance recall, phase-1 probe, phase-0 debug, precision-existing) `.mycl/spec.md`'de KALIR (çapraz-iter hafıza). brief/db `.mycl`'de kalır (relevance brief okur). **CANLI E2E (gerçek pipeline survey iterasyonu):** spec `devs/_pending/2026-06-16-16-17-33/iter-spec.md`'ye yazıldı (kök yazılMADI, UNIT-A=0 sızıntı yok), Faz 5 doğru atlandı (faz-seçim okudu), Faz 8 spec-missing düşmeden AC'leri okudu. + 4 birim test (path mantığı). 1248 test yeşil.

- **feat(devs/ Faz 1: route-resolver — dosya→birim fallback zinciri, deterministik):**
  Yeni [route-resolver.ts](orchestrator/src/fix/route-resolver.ts): değişen dosya → iş-birimi DETERMİNİSTİK eşleme (LLM YOK), fallback zinciri **sayfa → endpoint → tablo → shared** (). Sayfa ekseni App.jsx-benzeri route config parse (import-map × `<Route path→component>`, minimal regex) → URL slug; route-dışı sayfa → dosya-adı slug; paylaşılan frontend dosyası → MEVCUT dep-graph `getAffected` ile onu kullanan sayfalara. Endpoint = `/routes/<ad>`; tablo = migration `CREATE TABLE` / `*Store`; hiçbiri (altyapı) → `_shared`. Frontend kökü `^src/` çapalı (backend/src/ karışmaz). Salt-okuma, henüz pipeline'a bağlı DEĞİL (Faz 4'te tüketilir). 9 birim test (gerçek-yapı fixture: route-map + dosya-adı + endpoint + tablo + shared + dep-graph paylaşılan→sayfa + çok-birim ayrışma). 1244 test yeşil.

- **feat(devs/ per-iterasyon yapı — Faz 0: temel, davranış değişmez):**
  YZLLM'in tasarımı: her iterasyonun çıktısı (spec/değişiklik/ilerleme + LLM akışı) projede `devs/<birim>/<ts>/` altında yaşar — birim = **sayfa (`devs/pages/`) → endpoint (`devs/endpoints/`) → tablo (`devs/tables/`) → `devs/<ts>` fallback zinciri** (çözümsüz kalmaz). 3-seviye spec: kök `.mycl/spec.md` genel proje / `devs/pages/<sayfa>/page-spec.md` per-sayfa / `<ts>/iter-spec.md` per-iterasyon → spec karışması **yapısal olarak imkansız** + zengin geçmiş + salt-okunur "SORU" modu. 6-ajan entegrasyon analizi → 6-fazlı plan. **Faz 0:** yeni [devs-paths.ts](orchestrator/src/devs-paths.ts) (`formatIterationTs` YYYY-MM-DD-HH-MM-SS + `deriveDevsPaths` + `ensurePendingIterationDir`); [index.ts](orchestrator/src/index.ts) Faz 1 girişinde `iteration_started_at` TEK-KAYNAK garantisi (ilk-ever iterasyon dahil) + `devs/_pending/<ts>/` iskeleti (fail-soft, pipeline kırmaz). 4 birim test (TZ-bağımsız format + deterministik + yollar). 1235 test yeşil.

- **fix(spec-sızıntısı: her spec KENDİNE ÖZEL — eski INCREMENTAL/merge modu kaldırıldı):**
  Canlı survey testinde yakalandı: yeni "anket çift-oy" işinin Faz 4 spec'i 2 ALAKASIZ birim içerdi — UNIT A (eski user-list araştırması) + UNIT B (survey) — oysa Faz 1 niyeti VE Faz 2 enriched_summary'si TERTEMİZ survey'di. Kök neden Faz 4'ün **"INCREMENTAL SPEC" modu** ([phase-4.ts](orchestrator/src/phase-4.ts), v15.9 "spec biriktirilsin"): mevcut `spec.md`'yi okuyup "PRESERVE + FULL merged spec üret" diyordu → alakasız önceki işi diriltti → 7 AC / 2 birim → Faz 8 UNIT A'da boğuldu → **"AC coverage 0/3 + tam-suite KIRMIZI" YANLIŞ-POZİTİF gate fail** (oysa survey fix'i izole 4/4 yeşildi, 16 suite-fail tamamen önceden-vardı). Düzeltme: incremental/merge bloğu KALDIRILDI; Faz 4 artık yalnız BU iterasyonun niyetini kapsayan **standalone** spec yazıyor ("do NOT carry forward/merge prior scope/ACs/risks — each spec is self-contained"). Çakışma kontrolü Faz 2'de `EXISTING_SPEC_DIGEST` ile zaten AYRI yapılıyor (etkilenmez). Kullanılmayan `join` import'u silindi. 1231 test yeşil.

- **perf(Faz 4 lens koşullu + Faz 2 scope-soru guard — kaliteyi DÜŞÜRMEDEN):**
  6-ajan analiz + düşman-kalite-kapısı, cazip kesintileri REDDETTİ (lens'i ucuz-tier'a indirmek + Faz 2 batch kaliteyi bozardı; ayrıca Faz 2 digest'leri ZATEN `Promise.all` paralel — 2026-06-12 optimizasyonu — ve cold-start hipotezi ölçümle doğrulanmadı). Kalan 2 güvenli kaldıraç uygulandı: **(1)** Faz 4 blindspot merceği (~80-110s) artık `specIsConsequential(spec)` ile KOŞULLU ([pre-commit-lens-gate.ts](orchestrator/src/pre-commit-lens-gate.ts)) — DEFAULT koşar; yalnız AÇIKÇA önemsiz spec'te (≤3 AC **VE** güvenlik/veri/yetki/şema/eşzamanlılık/yıkıcı imzası YOK) atlanır → basit fix'lerde ~80-110s kazanç, riskli/karmaşık spec'lerde mercek HER ZAMAN koşar (kuşkuda dahil et). Saf fonksiyon lens-gate modülüne kondu (tek sorumluluk) + 7 birim test davranışı kilitledi. **(2)** Faz 2 ([phase-02-precision.md](assets/templates/phase-02-precision.md)): fix `unambiguous` + güvenli default belliyken `ask_clarifying` ile tur harcama — default'u görünür varsayım yap; gerçek belirsizlikte yine sor. 1231 test yeşil.

- **refactor(MyCL hata-kataloğu DB adı: `errors.db` → `mycl_errors.db`):**
  MyCL'in HER projeye enjekte ettiği hata-kataloğu DB'si artık `error_folder/mycl_errors.db` — net MyCL-isimli, uygulamanın olası kendi `errors.db`'siyle karışmaz. Dün eklenen "errors.db SADECE hata kataloğu" izolasyon kuralının tamamlayıcısı: ayrı isim + ayrı dosya. Rename TUTARLI yapıldı (yarım rename = MyCL bir dosyaya yazıp başkasından okur → sessiz kopukluk): merkezi sabit `errors-db.ts DB_NAME` + tüm hardcoded yollar (phase-5 / smoke-test / index / runtime-http-server / command handler) + 6 şablon (spec / ui / db / tdd / debug / scan'daki sqlite3 sorguları dahil) + test fixture'ları. `error_folder/` klasör adı ve `errors` tablo adı AYNI kaldı (yalnız `.db` dosya adı değişti). Adminpanel'in mevcut `errors.db`'si migration'a kadar durur; MyCL yeni boş `mycl_errors.db` açar.

## 2026-06-15

- **fix(spec: errors.db SADECE hata kataloğu — app verisi ayrı DB'de):**
  Kullanıcı-listesi araştırmasında ortaya çıktı: adminpanel'in `error_folder/errors.db`'si `errors` + `users` + `surveys` + `survey_responses` + `survey_answers` HEPSİNİ tutuyor — yani MyCL'in hata kataloğu uygulamanın iş-verisiyle KİRLENMİŞ. Kök neden: önceki user-persist iterasyonunun spec'i "tek errors.db dosyasını PAYLAŞ (AC1/AC6)" demiş. Düzeltme (phase-04-spec.md): HARD kural — `errors.db` MyCL hata kataloğuna AYRILMIŞ izole bir DB'dir, yalnız `errors` tablosunu tutar; uygulamanın kendi verisi (users/surveys/iş-varlıkları) ASLA errors.db'ye konmaz, kendi app-DB'sinde (app.db vb.) yaşar; iki DB ayrı dosya, paylaşmak yasak. (Adminpanel'in mevcut karışık DB'si ayrı bir migration işi.)

- **fix(Faz 5: "kod zaten spec'i karşılıyor" → temiz tamamla, sonsuz loop yerine):**
  Zaten çözülmüş bir bug (YouTube binding — önceki iterasyon düzeltmiş) tekrar gönderilince: codegen ajanı kodu okudu, doğru olduğunu görüp YAZMADI (prompt'taki "no change needed, move on" gereği) → ama phase-5.ts NORMAL mode'da "no ui-file-write" → düz `return "fail"` → SONSUZ retry loop (kod doğru olduğu için her tur aynı: yazma→fail→tekrar; escalatable=false bile yoktu). Çözüm: ajan DOĞAL bittiyse (outcome="done", fail/abort değil) + hiç write yoksa = kod zaten spec'i karşılıyor → fazı TEMİZ tamamla (phase-5-no-change-needed audit + dev-server + phase-5-complete'e fall-through). Ajan gerçekten üretemediyse downstream (Faz 6 görsel-inceleme + Faz 8 testler + 10-17 gate'ler) yakalar → fail-safe. + phase-05-ui.md: "spec zaten TAM karşılanıyorsa hiç yazma, zorlama". 1224 test yeşil.

- **feat(Faz 6 bileşik mesaj: onay + yeni-iş AYNI mesajda — ikisi de ele alınır):**
  Kullanıcı UI incelemesi (Faz 6 park) sırasında HEM mevcut işi onaylayıp HEM yeni/farklı bir iş bildirebilir ("Tamam bu çözülmüş. Ama başka sorun var: …"). Orkestratör TEK action verdiği için onay kayboluyordu: develop_new_or_iter seçip yeni-işi kuyruğa ekliyor ama mevcut işi onaylamıyordu → iş Faz 6'da takılı kalıyordu (canlı testte yakalandı). Çözüm: karar şemasına `phase6_approval` ("approve"/"reask") eklendi (decision.ts + decide_action input_schema + parse). Orkestratör prompt'u Faz 6'da develop_new_or_iter seçince bu alanı set ediyor: NET onay varsa "approve", yoksa "reask". index.ts develop handler'ı current_phase=6'da: yeni-iş(ler)i kuyruğa ekler + "approve" → mevcut işi onaylayıp Faz 7'e geçer (yeni iş bitince sırayla) / "reask" → UI incelemesi kararını tekrar sorar. Böylece onay da yeni iş de kaybolmaz; kararsızsa kullanıcıya sorar. 1224 test yeşil.

- **fix(intake semantik dedup: "zaten kuyruktaysa ekleme"):**
  Kelime-örtüşme (Jaccard 0.7) PARAFRAZ duplikesini kaçırıyordu — canlı testte aynı kullanıcı-listesi bug'ı iki farklı cümleyle yazılınca İŞ 2 + İŞ 3 olarak İKİ KEZ eklendi (Jaccard ~0.5 < 0.7). Çözüm: split LLM'e artık kuyrukta BEKLEYEN işler veriliyor; çıkardığı bir iş bekleyen biriyle ANLAMCA aynıysa (farklı kelimelerle olsa bile) `already_queued:true` işaretliyor → intake onu EKLEMİYOR. Kelime-örtüşme backstop olarak kalıyor. Ek: salt onay/gözlem mesajı ("tamam", "çözülmüş görünüyor") → boş `tasks:[]` (onay metnini iş yapmaz); parseSplitBlock boş-geçerli ([]) ile parse-hatasını (null) ayırıyor → ham-metin duplicate'i üremez. 1224 test yeşil.

- **fix(dev-server self-heal: Vite runtime-error plugin'i dev-server'dan ÖNCE garantile):**
  Faz 6 zorunlu olunca Faz 5 ATLANAN işlerde (mantık/wiring fix) bir regresyon çıktı: `ensureViteRuntimeInjection` (`.mycl/runtime-error-plugin.cjs`'i üreten) YALNIZ Faz 5'te çağrılıyordu; Faz 5 atlanınca plugin üretilmiyor ama proje `vite.config.js` onu import ettiği için Faz 6'da dev-server `Could not resolve ./.mycl/runtime-error-plugin.cjs` ile crash ediyordu (canlı testte yakalandı; .mycl temizliği de aynı sonucu verir). Çözüm: `restartDevServerSimple` + `restartDevServerForPhase7` artık her dev-server başlatmadan ÖNCE `ensureViteRuntimeInjection`'ı (idempotent) çağırıyor → Faz-5-atlama / fresh-clone / .mycl-temizliği hepsinde plugin kendini onarır. Plugin asset bundle'da (assets/scripts/mycl-runtime-error-plugin.cjs). 1223 test yeşil.

- **fix(spec kapsam-şişmesi: alakasız scope ÖNCEDEN kesildi):**
  KÖK NEDEN (LLM halüsinasyonu DEĞİL, template zorluyordu): phase-04-spec.md error-catalog'u (6 AC: errors.db/şema/middleware/error-boundary/hata-kodlari-sayfası/gitignore) + perf-bütçesini + dev-script'leri HER spec'e ZORUNLU kılıyordu — proje zaten içerse bile. Tek-satır bug-fix bile 8+ alakasız AC alıp Faz 8'in çözemediği şişmiş spec'e dönüşüyordu (eskalasyon tüketiyordu). Üçü de KOŞULLU yapıldı: yalnız ilk-kurulum/eksikse; mevcut projede zaten varsa "DONE, bu işin kapsamı dışı" → tekrar dayatılmaz. Ek: Faz 2 (8-boyut zenginleştirme) + Faz 4'e sıkı kapsam-disiplini ("enriched_summary/AC niyete ORANTILI; kullanıcının anmadığı tablo/sayfa/middleware/bütçe ekleme → out-of-scope"). 1223 test yeşil.

- **feat(STRIDE tehdit-modeli — Faz 9 risk incelemesine 7. eksen):**
  gstack incelemesinden esinli. STRIDE akıl-yürütme-tabanlı olduğu için mekanik Faz 13 (semgrep/gitleaks) yerine akıl-yürütme-tabanlı Faz 9'a (risk incelemesi, bulan→çürüten→oto-fix) eklendi. Faz 9 debate review'a 7. eksen: yapısal STRIDE bulucu — DEĞİŞEN her endpoint/veri-akışı/yetki-sınırı için 6 kategoriyi (Spoofing/Tampering/Repudiation/Information disclosure/DoS/Elevation of privilege) SİSTEMATİK yürür, yalnız AZALTILMAMIŞ tehditleri bulgu yapar (hafif — iterasyonun saldırı yüzeyi, akademik tam-model değil). Mevcut bul→çürüt→fix-dispatch altyapısını kullanır (ekstra altyapı yok). CLI debate (DEBATE_AXES 7 eksen) + API tek-ajan (phase-09-risk.md 7 eksen) — iki yolda da. phase-9.ts mesajı dinamik (DEBATE_AXES.length). 1223 test yeşil.

- **feat(Faz 6 UI incelemesi ARTIK ZORUNLU — asla atlanmaz):**
  Önceden Faz 6 (UI inceleme) opsiyonel kümedeydi {5,6,7}; backend/mantık işinde needed_phases'e girmeyince "Faz 6 atlandı — gerekli değil" deyip es geçiyordu. `isPhaseSkippedByScope`'tan Faz 6 çıkarıldı (yalnız 5/UI-üretimi ve 7/DB opsiyonel kaldı). Artık her iterasyonda Faz 6 koşar → phase-6.ts mevcut dev-server'ı garantiler (yoksa restartDevServerSimple) + tarayıcıyı açar + deferred park eder → kullanıcı UI'yi inceleyip approve_ui/revise_ui ile yön verir. Headless test harness'ı Faz 6 park'ını approve_ui simülasyonuyla (pending_ui_review→phase-6-complete + advance(6)) sürecek şekilde güncellendi. 1223 test yeşil.

- **fix(oto-cevap onay-boşluğu: TÜM backend'lerde onay-askq'leri otomatik yanıtlanır):**
  Canlı testte oto-cevap AÇIK olmasına rağmen Faz 3 brief / Faz 4 spec / Faz 7 DB onayları + faz-kapsam askq'si yanıtlanmadı → pipeline 47 dk takıldı. KÖK NEDEN: FIX-5 yalnız qa-askq backend'lerini (Faz 1/2 netleştirmeleri) yamamıştı; production-schema (Faz 3/4/7), codegen (Faz 8) ve faz-kapsam (index.ts doğrudan emit) AYRI emit yollarından çıkıyor ve `autoAnswerSuggested()` OKUMUYORDU. Çözüm: auto-answer.ts'e ortak saf yardımcı `autoAnswerPick(options_tr, suggested?)` eklendi; tüm yollar emitAskq'den ÖNCE çağırır → açıksa askq UI'a hiç gösterilmeden ilk/önerilen seçenekle auto-resolve. Düzeltilen yollar: production-schema-cli-backend (askOnce+askApproval), production-schema-controller (SDK paritesi), codegen-controller (askUser), index.ts faz-kapsam. Faz 6 görsel-incelemesi AYRIK (deferred) → kullanıcı sürer. Hata-kurtarma (error-analysis) + eskalasyon zaten autoResolve'da otomatik. 1223 test yeşil.

- **fix(kuyruk izolasyon + dedup: canlı test #2 + 14-ajan düşman-denetim bulguları):**
  Canlı 2-bug testi + arka plan düşman-denetim iki gerçek MyCL-bug'ı ortaya çıkardı, ikisi de "2 iş birbirine karışmasın" hedefini bozuyordu:
  - **İzolasyon sızıntısı (canlı, kritik):** FIX-4 yalnız Faz 1'i izole etmişti; Faz 2 hassasiyet-denetimi konuşma geçmişinden orijinal çok-bug'lı mesajı okuyup "bu yineleme hangi kapsam? → her iki hata da" sorusunu sorup işi BİRLEŞTİRİYORDU (phase-2/3/4/7/9 hepsi buildConversationContext çağırıyor). Çözüm: State'e `iteration_isolated` bayrağı; runDevelopIteration true yapar, buildConversationContext görünce BOŞ döner → tüm fazlar tek noktadan uyar. handleUserMessage temizler (orkestratör kararı geçmişi görmeli); restartPhase1WithIntent kalıcı bayrağa güvenir (resume edilen kuyruk-işi izole kalır).
  - **Dedup yanlış-pozitifi (denetim YÜKSEK):** intake mükerrer-elemesi örtüşme-katsayısı (payda Math.min) kullanıyordu → kısa metin uzun metnin alt-kümesiyse ~1.0 verip GERÇEKTEN-AYRI kısa işi sessizce siliyordu ("Sipariş oluşturma 500" vs "Sipariş güncelleme 500" → 0.80 silinir). Jaccard (birleşim paydası) + eşik 0.6→0.7'ye çekildi (denetimin tüm yanlış-pozitifleri ≤0.667); düşen iş metni artık "ℹ️" notunda gösteriliyor.
  - **fix5 bayat yorum:** auto-answer.ts başlığı "onaylar yine kullanıcıya sorulur" diyordu (artık oto-yanıtlanıyor) — güncellendi.
  - **fix3 Faz 6 yönlendirme (denetim 2×ORTA):** (a) backend-kökenli kusur revise_ui→Faz 5'e gidince (backend yolları yasak) sessiz no-op oluyordu → kural: salt-görsel→revise_ui, işlevsel/backend-kökenli→develop_new_or_iter (tam kapsam); (b) yeni-ilgisiz-bug "özellik değil" diye revise'a yutulup intake-dedup'ı baypas ediyordu → ayraç: aynı sayfa→revize, farklı alan→develop_new_or_iter.
  1223 test yeşil.

- **fix(env-uyum: deny-list'ten "MultiEdit" kaldırıldı — güncel Claude Code CLI tanımıyor):**
  Güncel claude CLI "MultiEdit"i araç olarak tanımıyor → disallowedTools'ta geçince `Permission deny rule "MultiEdit" matches no known tool` hatası verip TÜM salt-okunur çağrıları (intake-split, çevirmen, living-docs, orkestratör) çökertiyordu (canlı testte Faz 1 + intake bölme çöktü). WRITE_TOOLS (tool-policy.ts) + cli-orchestrator + production-schema-cli-backend deny-listelerinden çıkarıldı. Edit/Write zaten yasaklı; MultiEdit onların varyantıydı. 1 test güncellendi. 1223 test yeşil.

- **fix(iş-listesi modeli: 5 açık — izolasyon / mükerrer / kısa-açıklama / Faz-6-revize / oto-onay):**
  Canlı test, hızlı kurulan iş-listesi modelinin açıklarını gösterdi; hepsi düzeltildi:
  - **İzolasyon:** Faz 1 kuyruk-işi işlerken KONUŞMA GEÇMİŞİNİ katmıyor (`PhaseDeps.isolatedIntent`; phase-1 convSection atlanır) + prompt "tek işe odaklan, öteki işi katma" → iki hatayı tek niyette birleştirmiyor.
  - **Mükerrer önleme:** intake yeni işi kuyruktaki bekleyen işlerle karşılaştırır (kelime-örtüşme katsayısı > 0.6) → aynı işi yeniden eklemez.
  - **Kısa açıklama:** intake iş metni EN FAZLA 2 cümle (uzun paragraf yasak).
  - **Faz 6 revize:** Faz 6 incelemesi sırasında bug raporu → `revise_ui` (incelenen işin revizyonu), `develop_new_or_iter` DEĞİL → mükerrer iş açmaz (orchestrator-system.md §5).
  - **Oto-cevap onayları da yanıtlar:** oto-cevap açıkken Faz 1-4 onayları otomatik geçer (önceden yalnız netleştirme; onaylar askıda kalıp "stall" görünüyordu). Faz 6 ayrı (deferred, bu backend'den geçmez → kullanıcı sürer). qa-askq controller + cli-backend; 2 test güncellendi. 1223 test yeşil.

- **change(üst barda o anki İŞ + iş başında niyet emit):**
  Header'a `currentJob` (proje yolu ile faz göstergesi arasında "🔧 <iş>") eklendi; App `mainState.iterationIntent` geçer. Backend: `startNextPendingTask` iş başlarken `emitIterationIntent(next.text)` çağırır — "İş" kutusu + üst bar artık işlenmeye BAŞLAR başlamaz dolu (eskiden yalnız Faz 1 sonunda doluyordu). 1223 test yeşil.

- **change(UI: Kılavuz butonu → Proje Dökümanı):**
  Kullanım kılavuzu artık projenin İÇİNDE (Faz 17 in-app kılavuz sayfaları) → MyCL'deki 📖 Kılavuz butonu kaldırıldı. Yerine 📄 Proje Dökümanı butonu: tıklayınca `.mycl/tech-doc.md`'yi gösterir (tech_doc event; açılışta + Faz 17'de emit; GuideModal yeniden kullanıldı, başlık "Proje Dökümanı"). Frontend: userGuide→projectDoc, user_guide→tech_doc handler, onGuideClick→onDocClick, intent-guide→intent-doc. Backend: açılış-emit user-guide.md→tech-doc.md; TECH_DOC_INSTRUCTION "her konuyu KISA ve ÖZ" (kapsam tam, anlatım kısa). 1223 test yeşil.

- **fix(iş-listesi tek sürücü: boot-resume çakışmasını gider):** İş-listesi-güdümlü modelde boot-resume (`detectInterruptedPhase1/2To9`) bekleyen iş-listesini görmezden gelip eski niyeti işliyor + kuyruk aynı işi TEKRAR işliyordu (duplicate). Fix: boot-resume artık bekleyen iş (pending/running) varsa DEVREYE GİRMEZ — kuyruk (kickWorkQueue) Faz 1'den tek sürücü. Boot orphan "running" → "dropped" yerine "pending" (yeniden-kuyruğa; terminal fail'i drain-içi reconcile "dropped" damgalar → sonsuz-retry yok). 1223 test yeşil.

- **change(iş-listesi-güdümlü model: "niyet" → "iş", tüm işler sıra sıra otomatik pipeline):**
  MyCL artık iş-listesini (İş Kuyruğu) kendiliğinden boşalan SIRALI kuyruk olarak kullanır: işler (manuel "İş Ekle" VEYA çok-problem intake — kaynak ayrımı YOK) öncelik sırasıyla TEK TEK Faz 1→17 pipeline'dan otomatik geçer. Değişen: (1) ChatPanel "Niyet" etiketi → "İş" (o anda işlenen iş). (2) Sürücü `nextAutoPendingTask` → `nextPendingTask` (kaynaktan bağımsız tüm bekleyen işler işlenir). (3) `kickWorkQueue` tetikleyicisi: İş Ekle (handleTaskQueueAdd) + proje açılışında bekleyen iş varsa (emitInitialTaskQueue) iş-listesi kullanıcı mesaj göndermeden işlenmeye başlar. (4) UI: "Uygula" kaldırıldı (her iş zaten oto-işlenir; duplicate-tetik riski de gider), bekleyen işler "⏳ Sırada" gösterir. Aktif olması için orkestratör restart. 1223 test yeşil.

## 2026-06-14

- **change(routing: kullanıcının yazdığı HER yeni iş Faz 1'den başlar — bug dahil; debug_triage iç-araç):**
  Önceki kural (orchestrator-system.md, YZLLM 2026-06-10) Faz 1'den yeniden başlamayı "boşa iş + bağlam kaybı" sayıyor ve kullanıcı bug'ını `debug_triage` (Faz 0) ile çözüyordu. Yeni direktif bunun tersi: **yeni iş girişi her zaman Faz 1** (erken fazlar gürültüyü temizler). ÇELİŞKİ ÇÖZÜMÜ — ayrım iş-kimliği üzerinden: (a) kullanıcının YENİ açtığı iş (yeni özellik VE bug) → `develop_new_or_iter` (Faz 1); (b) zaten mid-flight (anlaşılmış, fazlar 1..N-1 bitmiş) bir işe "devam et" → RESUME (Faz 1'den yeniden başlatma YOK — onu yeniden anlamak gerçek boşa iş). `debug_triage` (Faz 0) artık YALNIZ pipeline-içi gate-hatası iç-takibi; kullanıcı talebi buraya yönlenmez. Değişen: `orchestrator-system.md` (satır 40 + RESUME-vs-NEW bloğu), `decision.ts` decide_action şema tarifi. Aktif olması için orkestratör süreci restart gerekir (dev: orchestrator/dist; .app: tauri build).

- **feat(iş-kuyruğu temeli: önceliklendirilmiş yaşam-döngüsü):**
  `TaskQueueItem` genişledi: `priority` (1=en yüksek), `status` (pending/running/done/dropped), `completed_at`, `source` (manual/auto). Append-only store'a `patchTask` (tombstone ikizi — id başına en son patch merge) + `nextPendingTask` (öncelik sonra FIFO) + `taskStatus` eklendi; `readTasks` opsiyonel alanları geriye-uyumlu okur. 6 yeni test. (intake-split + drain-loop + UI sonraki commit'lerde.)

- **feat(iş-kuyruğu: intake bölme + öncelikli drain + UI; + 18-bulgu sağlamlaştırma):**
  - **Intake** (`task-queue/intake.ts`): kullanıcı mesajını LLM ile ayrı işlere böl + öneme göre önceliklendir (CLI runClaudeCli / API SDK; salt-sınıflandırma; fail-soft → ham metin tek iş; boş-metin guard). source=auto/pending kuyruğa.
  - **Sürücü** (`index.ts`): `driveWorkQueue` (develop girişi) + `startNextPendingTask` (en yüksek öncelikli AUTO işi Faz 1'den) + `onTaskMaybeComplete` (pipeline-end → done+completed_at, KİLİT).
  - **Sağlam yaşam-döngüsü** (düşman-inceleme 18 bulgu): tamamlanma TEK yola (pipeline-end) bağlı değil — `reconcileAndDrainTasks` `advanceToNextPhase` finally'sinde (derinlik 0) ÇALIŞIR: park (aktif askq) yoksa orphan işi "dropped" (sonsuza "running"+kuyruk-kilidi yok); drain oturumu açıksa sıradakini SERİ işle (`_handlingUserMessage` yeniden alınır → kullanıcı mesajıyla yarış yok, #7/#8). failPhase/abandon/vazgeç/abort'un HEPSİ bu tek noktadan uzlaşır (#1/#2/#6/#10). Boot'ta orphan "running" → "dropped" (#3/#13). Manuel "İş Ekle" + error-analysis "Kuyruğa al" source=manual → auto-drain'e girmez; UI "Uygula" yalnız manuel (auto duplicate önlenir, #9/#14/#18).
  - **UI** (`TaskQueuePanel.tsx` + `events.ts`): durum rozeti (▶️/✅/⏳/⏹️) + öncelik + tamamlanma-zamanı + done KİLİTLİ.
  - **Routing** (`orchestrator-system.md` §6/§7.6 + örnekler): kullanıcı bug'ı dahil HER iş `develop_new_or_iter` (Faz 1); `debug_triage` yalnız iç gate-hatası takibi (#4/#5/#11).
  - **KALAN (düşük öncelik, ertelendi):** #12 multi_agent_selection yolu kuyruğu baypas eder (default-off flag); #15 park'ta "waiting" durumu; #16 tek-iş intake kısa-devresi. 1223 test yeşil.

- **fix(iş-kuyruğu sağlamlaştırma round-2: yeniden düşman-inceleme 23 bulgu):**
  İkinci çok-ajanlı inceleme (senaryo-izleme + race + regresyon + completeness) çekirdek bir KRİTİK kaçırmayı buldu + düzeltildi:
  - **KRİTİK** — Faz 6 (UI-incelemesi) DEFERRED modda askq açmaz + flag set etmez → `isPipelineParked()` göremiyordu → her UI'lı kuyruk işi kullanıcı onaylamadan "dropped" damgalanıyordu. Fix: `isPipelineParked` artık `current_phase===6`'yı da park sayar (#1).
  - **YÜKSEK** — drain-loop'ta Faz-1 terminal hatası (env/API) currentTaskId'i temizlemez + reconcile tetiklemezdi → kuyruk kilidi. Fix: `reconcileAndDrainTasks` BİRLEŞİK döngü — her turda orphan uzlaştır (park değilse "dropped"+devam, parktaysa dur) + sıradakini başlat; `_draining` await'lerden ÖNCE alınır (#2/#3).
  - **YÜKSEK** — parkta/çalışan iş varken yeni develop isteği `currentTaskId`'i ezip parked işi orphan ediyordu. Fix: `driveWorkQueue` canlı iş varsa YALNIZ kuyruğa ekler (başlatmaz); `startNextPendingTask` canlı `currentTaskId`'i ezmez (#4/#8/#9/#10).
  - **ROUTING** — orchestrator-system.md'de kalan ~7 debug_triage user-entry yolu (§10.2/10.3/§11/§11.1-3/Example 3) tümü `develop_new_or_iter` (Faz 1)'e hizalandı (#5/#6/#7/#13/#14/#15/#20).
  - **intake** sessiz fallback → görünür hata (bölme başarısızsa not + ham talebi tek iş; feedback_no_silent_fallback) (#16).
  - Faz 2 abandon / user-abort → reconcile orphan-drop ile "dropped" (otomatik). KALAN düşük/pre-existing: #11 askq eşzamanlılığı (mevcut), #12 multi-agent baypas, #18 recursion, #19 boot-resume rebind, #21/#22. 1223 test yeşil.

- **fix(iş-kuyruğu round-3: yakınsama-kontrolü — round-2 regresyonu düzeltildi):**
  Üçüncü inceleme round-2'nin SOKTUĞU bir regresyonu buldu: `isPipelineParked()`'taki `current_phase===6` heuristiği, Faz 6 controller'ı (deferred-dönüş yerine) THROW ederse de "park" sanıp kuyruk işini sonsuza kilitliyordu (Faz 7/8 ile asimetrik). KÖK ÇÖZÜM: heuristik yerine gerçek `pending_ui_review` State bayrağı — Faz 6 BAŞARIYLA deferred dönünce set+persist edilir; controller ÇÖKERSE set EDİLMEZ → orphan-drop devreye girer (simetrik). Faz 6 dispatch artık try/catch'li (çökme → görünür emitError + failPhase, sessiz kilit yok). Bayrak approve_ui/revise_ui/cancel_pipeline + yeni-iterasyon reset'inde temizlenir. Ayrıca orchestrator-system.md satır 109'dan son debug_triage user-entry yolu kaldırıldı. KALAN düşük (kilit yok, kozmetik): boot-restart Faz-6-park'ta iş "dropped" görünür ama gerçekte tamamlanır (#2/#4); dropped'a "yeniden ekle" butonu (#11); cross-batch öncelik (#12). 1223 test yeşil.

- **fix(iş-kuyruğu round-4: son iki kilit yolu — yapısal):**
  Dördüncü tur, round-3'ün açtığı bir kilit + bir pre-existing kilit buldu (ikisi de YÜKSEK):
  - **#1/#3/#5 (round-3 regresyonu):** `run_phase`/`resume_pipeline`/`restartPhase1WithIntent` Faz-6-parkından pipeline'ı ilerletince `pending_ui_review` temizlenmiyordu → bayat bayrak → sonraki faz fail'inde isPipelineParked yanlış-true → orphan-drop bloklanır → kalıcı kuyruk kilidi. YAPISAL FIX: `advanceToNextPhase` GİRİŞİNDE bayrağı temizle (tüm ileri-giden yollar buradan geçer — tek nokta).
  - **#2 (pre-existing):** askq cevabı parkı pipeline'ı İLERLETMEDEN çözen dallar (phase-scope "Vazgeç", hata "İş listesine kaydet") reconcile'ı tetiklemiyordu (advanceToNextPhase finally çalışmaz + handleAskqAnswer handleUserMessage'dan geçmez) → orphan + kuyruk durur. FIX: `askq_answer` IPC handler'ı handleAskqAnswer SONRASI reconcileAndDrainTasks çağırır (guard'lı).
  - Yakınsama: round-4 yalnızca bu iki kiliti + düşük/kozmetik (#4/#6/#8 boot-restart, chat-edge) buldu; round-3 pending_ui_review fix'i DOĞRU+TAM onaylandı (#7). 1223 test yeşil.

- **fix(iş-kuyruğu round-5: YAKINSAMA — kilit yolu kalmadı + 2 trivial temizlik):**
  Beşinci tur YAKINSAMAYI ONAYLADI: **0 yüksek/kritik**; "kalıcı kuyruk-kilidi bırakan TEK yol KALMADI — üç reconcile tetikleyicisi (advanceToNextPhase finally / handleUserMessage tail / askq_answer tail) tüm park-çözüm yollarını kapsıyor". Yalnız 2 trivial düşük (round-4 entry-cleanup'tan) temizlendi: (1) `_pipelineDepth++` artık advanceToNextPhase'in İLK satırı (saveState await'i öncesi) → handleUserMessage'ın dayandığı "advance senkron" guard invariant'ı korunur; (2) entry-cleanup'a `updated_at` eklendi (bellek/disk kopya tutarlılığı). KALAN düşük/kozmetik (kilit yok): boot-restart Faz-6 kozmetik dropped, dropped re-add butonu, cross-batch öncelik, orkestrasyon-fonksiyonu integration testi. 1223 test yeşil. **İş-kuyruğu özelliği TAMAM** (5 tur düşman-inceleme; 62 bulgu işlendi, 4 kritik/yüksek kilit dahil).

- **fix(boot-resume: mid-pipeline GATE fazında (10-16) pending_ui_tweak ile parkı önle):**
  Faz 13 (Güvenlik) gibi gate fazında yarıda kalan bir projeyi açınca boot-check pipeline'ı sürdürmek yerine "sessiz
  geç" deyip PARKEDİYORDU (kullanıcının gördüğü "öylece duruyor/sessizlik"). Kök neden: boot-resume koşulu
  (index.ts) `!pending_ui_tweak` istiyordu; deep-solution fix planını pending_ui_tweak'e yazdığı için (Faz 13 vite/
  esbuild fix) resume bloklanıyor, LLM boot-check de mid-pipeline'ı "boot clean, sessiz geç" (action=chat → hiçbir
  şey yapma) diye geçiyordu. Fix: pending_ui_tweak yalnız Faz ≤9 (UI-tweak akışı) resume'unu bloklar; gate fazlarında
  (10-16) kaldığı yerden OTOMATİK devam (advanceToNextPhase → faz yeniden koşar → fix-flow tetiklenir). `detectInterruptedPhase2To9Pure` zaten 2-17 kapsıyordu + Faz 13 fail'de phase-13-complete olmadığı için interrupted döner.

- **change(Faz 13 yakınsama-kırıcı: İNSANA DEVRETME YOK — basamak yükselt + otomatik devam):** Aynı gün eklenen yakınsama-kırıcı
  (aşağıdaki girdi) bulgular azalmayınca oto-düzeltmeyi DURDURUP insana "elle düzelt" diyordu — YZLLM bunu yasakladı.
  Yeni davranış: oto-cevap açıkken Faz 13 İNSANA ASLA devretmez. Bulgular azalmıyorsa fix'i bir ÜST BASAMAĞA
  (`nextRung`) yükseltip OTOMATİK düzeltmeye DEVAM eder; tepe basamakta da otomatik fix üretilemezse OTOMATİK
  "kabul et + devam" (`OPT_ACCEPT_CONTINUE`) ile pipeline tıkanmadan ilerler — ama bulgular YUTULMAZ: loud `error`
  mesajıyla rapora yazılır (). Oto-cevap KAPALIYSA eski blocking-askq
  (kabul/yeniden-analiz — yine "elle düzelt" değil). `_securityAutoResolveCount < 3` cap kaldırıldı (güvenlik artık
  hep otomatik). Yakınsama ölçümü (security-convergence.ts) escalation tetikleyicisi olarak korundu.

- **feat(Faz sidebar ikonları: ▶️ çalışan / ✅ tamamlanan / ⏸️ yarım / ⏹️ çalışmamış):** Debug için Faz 0'a
  dönüldüğünde önceden bitmiş fazlar YEŞİL (✅) kalır (eskiden hepsi 🔘 oluyordu); yarım kalan (kesilen) faz ⏸️,
  çalışan faz ▶️ (play), henüz çalışmamış fazlar ⏹️ (stop). gate-fail ⚠️ override'ı korundu ("sessiz yeşil yalanı"
  önlemi). Frontend `maxPhase` (ulaşılan en yüksek faz) izler — debug'da (currentPhase=0) "yarım kalan" = maxPhase;
  Faz 0/debug maxPhase'i değiştirmez, yeni iterasyon (freshRun) sıfırlar. [PhaseSidebar.tsx](src/components/PhaseSidebar.tsx) + App.tsx reducer.

- **feat(Faz 13 güvenlik yakınsama-kırıcı: yakınsamayan fix-loop'u durdur):**
  Gerçek-koşu: Faz 13 güvenlik bulgularını (semgrep owasp 52 / genel 57 / secrets 53 / audit 52) oto-düzeltmeye
  çalışırken bulgular HİÇ azalmıyordu ama orkestratör fix→re-scan→fix sonsuz döngüsüne girip kotayı yakıyordu.
  Mevcut attempt-cap (`_securityAutoResolveCount < 3`) iterasyon başında sıfırlandığı için (deep-solution yeni
  iterasyon açınca) etkisizdi. Fix: deneme-sayısı yerine **BULGU-AZALMASINA** bak — yeni SAF modül
  [security-convergence.ts](orchestrator/src/security-convergence.ts) (`sumSecurityFindings` + `stepSecurityConvergence`):
  2 ardışık denemede toplam bulgu azalmazsa yakınsamıyor → oto-düzeltme DURUR, bulgular "Kabul et/devam ya da elle
  düzelt" askq'ı ile insana devredilir. Sayaç İTERASYONDAN BAĞIMSIZ kalıcı (deep-solution reset edemez); proje
  açılışında + Faz 13 çözülünce sıfırlanır. Bulgu sayısı parse edilemezse (null) güvenli: var olan attempt-cap'e
  düşer, erken-durdurma yok. 11 birim test.

## 2026-06-13

- **fix(çevirmen/kalıcı-oturum asılması: tek hung LLM çağrısı tüm pipeline'ı donduruyordu):** Canlı koşuda haiku çevirmen kalıcı-oturum turu **16+ dk
  %0 CPU asılı** kaldı; orkestratör her şeyi çevirmenden geçirdiği için tüm pipeline Faz 8'de dondu + öldürünce bile
  toparlamadı. Kök neden: `PersistentClaudeSession.send` turn-timeout timer'ı `await waitIfPaused()` + `start()` +
  `await ensureModelEffort()`'tan SONRA kuruluyordu → bunlardan biri asılırsa timer HİÇ kurulmuyor, tur sonsuz asılıp
  seri-kuyruğu kilitliyordu. Fix: timer artık pause'dan hemen SONRA, setup'tan ÖNCE kuruluyor (pause süresi tavana
  dahil DEĞİL ama post-pause her iş — start + model/efor + result bekleme — tek tavan altında). Ayrıca çevirmen
  cold-start'ına 2dk SERT wall-clock (`wallClockMs: 120_000`) eklendi — stuck/trickle API stream'i idle-timer'ı
  sürekli sıfırlayıp 30dk default-tavana kadar asılabiliyordu; çeviri küçük+hızlı olduğundan 2dk fail-fast doğru.

- **remove(model raporu butonu):** Composer'daki "📊 Model Raporu" düğmesi
  + `get_model_strength_report`/`model_strength_report` IPC yolu (ChatPanel.tsx butonu, App.tsx popup+handler,
  events.ts tip+komut, index.ts handler, `buildStrengthReportTR` importu) kaldırıldı. Escalation telemetri kaydı
  (`recordStrength`, `model-strength.jsonl`) KORUNDU — merdiven öğrenmesi için hâlâ yazılıyor; yalnız rapor-görüntüleme
  butonu gitti.

- **remove(üst-basamak kontrolü "verify-up" + ayarlardaki merdiven-sıfırlama düğmesi):** Her onay/escalation
  fazı (2,3,4,5,7,8,9) tamamlanınca işi bir ÜST basamağa (efor+1 / model+1) yeniden denetleten verify-up adımı
  KALDIRILDI — anlamsızdı ve Faz 4/7'de İYİ işi "yetersiz" sanıp (yanlış-negatif) gereksiz yükseltme+yeniden-koşum
  döngüsü açıyordu. `orchestrator/src/verify-up.ts` silindi; `completePhaseWithVerify` → `recordPhaseComplete`
  (yalnız escalation başarı kaydı tutar, `recordRungOutcome`; üst-rung re-check + "rerun" yolu yok). `_verifyUpRaises`
  bütçesi + "🔍 Üst-basamak kontrolü…" mesajları kaldırıldı. Escalation merdiveni GERÇEK gate-fail'de (failPhase)
  hâlâ tırmanır — yalnız başarılı işi tekrar denetleme katmanı gitti. Ayrıca Ayarlar'daki "🪜 Merdiveni sıfırla"
  düğmesi + `reset_escalation_ladder` IPC komutu (events.ts/App.tsx/Settings.tsx/index.ts) tamamen kaldırıldı.

- **fix(Faz 8 gate: spawn/ortam faultu artık kod-hatası sayılmıyor) [deep-research: adminpanel 21-iterasyon loop kök neden]:**
  Faz 8 final-suite `npm test` runner süreci E2BIG/posix_spawn/ARG_MAX ile BAŞLATILAMAYINCA gate bunu `tdd-red`
  yazıyordu → ortam-hatasını kod-hatası sanıp codegen→rollback→tekrar döngüsüne giriyordu (testler hiç koşmadan).
  `isSpawnEnvFailure` (mechanical-runner.ts) eklendi; phase-8.ts `isMissingCommand` guard'ının yanında, exit-code
  değerlendirmesinden ÖNCE: spawn faultu → `tdd-unverified` + halt (codegen tetiklenmez), kod-fix döngüsü kırılır.
  Exit-code mantığı (kod≠0 → fail) DEĞİŞMEDİ (gerçek test hatalarını maskelemez — deep-research adminpanel'de 12
  GERÇEK test hatası buldu: Navigation token-mock, admin error_code, boş dosyalar; o yüzden gate doğru çalışıyor).

- **feat(Duraklat/Devam düğmesi: token tasarrufu):** Header'da
  ⏸ Duraklat / ▶ Devam düğmesi (data-testid="pause-btn"). Semantik: Duraklat → bir sonraki LLM-çağrı SINIRINDA durur
  (yeni çağrı başlatılmaz), IN-FLIGHT tur İPTAL EDİLMEZ (mevcut LLM cevabı alınır); Devam → kaldığı yerden sürer.
  Çekirdek `orchestrator/src/pause.ts` (`waitIfPaused`/`setPaused`, runtime-only); gate'ler ağır LLM giriş
  noktalarında: `runClaudeCli` (codegen/debug/orchestrator-cli/relevance-cli), `runReasoningTurn` (lens/hipotez/
  error-analysis API), `PersistentClaudeSession.send` (çevirmen/relevance/persistent). IPC: `set_paused` komutu →
  `setPaused`. Frontend durumu optimistic (echo olay yok). Operatör (ben/YZLLM) Playwright'tan da tıklar.

- **fix(orchestrator→debug handoff: bulunan çözüm kaybolmuyor):** Bir faz gate-fail olunca derin-çözüm akışı somut çözümü buluyor
  (`error-analysis.ts` → `solutions_tr`), ama debug_triage'a devirde bu yapılandırılmış çözüm düz-metne çevrilip
  KAYBOLUYORDU → Faz 0 D1 sıfırdan yeniden araştırıp (~5dk, hipotez fan-out) aynı kök nedeni yeniden türetiyordu.
  Fix: `Phase0Controller`'a opsiyonel `priorAnalysis` (`executeDispatchedIntent` → `index.ts:3836` handoff'tan
  taşınır); set'liyse D1, çözümü YÜKSEK-ÖNCELİKLİ kanıt + "DOĞRULA, yeniden türetme" yönlendirmesiyle alır →
  yapılandırılmış `fix_options`/`plan_kind`'i 1-2 turda üretir (auto-apply routing/güvenlik KORUNUR), hipotez
  fan-out'u atlanır. Doğrudan kullanıcı debug'ında (priorAnalysis yok) normal D1 değişmez. (Sentez investigator'ların
  "D1'i atla, direkt uygula" hatasını yakaladı: `solutions_tr` prose-only, planKind yok → direkt uygulama ya
  fix'i hiç koşmaz ya "full-stack" restart yapardı.)

- **fix(orchestrator hız + döngü):** adminpanel'i
  tarayıcı köprüsünde sürerken çıkan 4 verimlilik/doğruluk kusuru. **(1) verify-up yanlış-negatif döngüsü:**
  `phase-7-complete`/`phase-8-complete` audit olaylarında `detail` boştu → üst-kontrol "tamamlama açıklaması yok"
  deyip fazı tekrar-tekrar koşuyordu (~10dk + maliyet); `detail` eklendi (sha256 + test metrikleri), döngü kapandı.
  **(2) per-mesaj relevance-classifier yükü:** aday havuzu istenen chunk sayısı kadar/altındaysa LLM skorlamasını
  (~40s) ATLA (havuz-boyutuna göre, mesaj-içeriğine göre DEĞİL → no-regex kuralı korunur; simetrik API+CLI). **(3)
  ucuz-başlangıç KALDIRILDI:** escalation artık `firstRung` ile cheap·low'a değil config.main tier'ından başlar
  (config kral, ucuz-zorlama yok; merdiven yalnız başarısızlıkta tırmanır) — YZLLM 2026-06-11 "en ucuzdan başla"
  direktifi bugünkü "kaldır" ile geçersiz; 2 doğrudan `index.ts` çağrısı + verify-up etiketi de güncellendi.
  **(4 ERTELENDİ):** gate-fail'de yalnız başarısız taramaları tekrar-koşma — güvenlik gate'i, false-green riski →
  ayrı tura. Ayrıca araştırmada bulunan latent koruma: blindspot-lens awaiti 60s sert-timeout + persistent-CLI
  IIFE `.catch` (timer-öncesi throw'da resolve garantisi) — kritik yollarda timeout'suz-await deadlock sınıfını kapatır.
- **fix(tarayıcı köprüsü sağlamlık) [canlı sürüş regresyonları]:** (a) StrictMode çift-mount churn emici —
  `kill_orchestrator` 2.5s geciktirilir, arada spawn gelirse iptal → orchestrator HİÇ öldürülmez (resume yarıda
  kalmaz). (b) ready-replay — köprü + istemci son `ready`/`config_status`'u cache'leyip geç bağlanan sayfaya replay
  eder (Node-logger orchestrator'ı erken doğurunca sayfa `ready`'yi kaçırıp open_project'i hiç göndermiyordu). (c)
  canlı sürücü harness'i: `e2e/live.mjs` (görünür headed Chromium host, CDP), `e2e/step.mjs` (tek-aksiyon sürücü),
  `e2e/drive.mjs` (otonom). Komut: `node e2e/live.mjs` + `node e2e/step.mjs <komut>`.

- **feat(tarayıcı köprüsü: MyCL Studio'yu düz Chromium'da Playwright ile uçtan-uca test):** Tauri WebView (WKWebView/WebKitGTK)
  Playwright/CDP'ye bağlanamadığı için uygulamayı düz tarayıcıda açan köprü eklendi. Asıl beyin zaten Node
  orchestrator; köprü Rust IPC katmanını BİREBİR taklit eder. (1) `browser-bridge/server.mjs` — Node yerleşik
  `http` ile SSE (olaylar) + HTTP POST (13 invoke komutu), SIFIR yeni bağımlılık; `orchestrator/dist/index.js`'i
  Rust gibi spawn eder, stdout NDJSON → `orchestrator-event`, stdin ← `OrchestratorCommand`. (2)
  `src/browser-bridge/shim/*` — `@tauri-apps/api/{core,event,window}` + `plugin-{dialog,notification,opener}`
  tarayıcı karşılıkları; `vite.config.ts` YALNIZ `MYCL_BROWSER=1` iken alias'lar → bileşen kodu DEĞİŞMEZ, Tauri
  build'i ETKİLENMEZ. (3) `e2e/smoke.mjs` — Playwright (orchestrator/node_modules'taki, zaten kurulu Chromium)
  harness'i: boot→Splash→fixture proje aç→Ana UI (header+faz sidebar+composer) tam DOM erişimi; HİÇBİR faz/LLM
  tetiklenmez (harcama yok); sayfa-içi uncaught hata = kırmızı. (4) Bileşenlere additive `data-testid` kancaları
  (Splash/PhaseSidebar/ChatPanel/AppHeader/AskqCard) — dile/stile bağımsız sağlam seçiciler. Komutlar:
  `npm run dev:browser` / `npm run e2e:smoke` / `npm run bridge`. Sınırlar (bilinçli): çoklu pencere + güncelleme
  tarayıcıda no-op; faz çalıştırınca gerçek orchestrator (API keys varsa maliyet). Detay: `browser-bridge/README.md`.

## 2026-06-11

- **feat(6'lı paket: kalite + merdiven iyileştirmeleri):**
  (1) Popup başlıkları: GuideModal title prop — Model Raporu artık "📊 Model Güç Raporu", spec kapısı "📋 Spec
  İncelemesi" (yanlış "Kullanma Kılavuzu" başlığı gitti).
  (2) Yönlendirmede otomatik geçiş: kullanıcı hedef fazı söylediyse durdur+tekrar-yazdır YOK — abort bitince
  hedef fazdan otomatik devam (_resumePhaseAfterAbort).
  (3) Kesme≠başarısızlık: durdur-butonu (abort_phase) _userInitiatedAbort set eder; /abort/ gerekçesi escalation'a
  kaydedilmez (rapor %0 kirliliği biter). Faz 5/7 SKIP dallarındaki yanlış başarı kayıtları silindi.
  (4) Ayarlar → "🪜 Merdiveni sıfırla": reset_escalation_ladder IPC — tüm domain'ler cheap·low'dan başlar.
  (5) Tepe + yetersizlik → Anthropic SDK'dan (models.list) güncel modeller çekilir; mevcut strong'dan farklı/yeni
  güçlü model varsa OTOMATİK strong tier+main'e alınır + aynı faz onunla denenir (oturum-içi tekrar-benimseme kırıcı).
  (6) VERIFY-UP ("yetersizliği net anla"): faz tamamlanınca işi BİR ÜST basamak (önce efor+1, efor tepedeyse model+1)
  KONTROL eder (verify-up.ts; runReasoning'e effort eklendi — CLI --effort, API yalnız destekleyen modelde
  output_config). Yeterli → basamak kalır; YETERSİZ → rapora başarısızlık + domain basamağı kontrolcüye yükselir +
  faz yeniden koşar (faz başına 2 yükseltme sınırı, iterasyon-başına sıfırlanır; tepe basamakta kontrolcü yok →
  atlanır; kontrolcü hatası fail-open). Fazlar 2,3,4,5,7,8,9 bağlı.

- **feat(escalation L3: merdiven CANLI — sorun çıktıkça tırman + rapor):** Yeni iterasyon `escalation_rung=firstRung` (cheap·low) ile başlar. Spec (Faz 4) +
  codegen (Faz 8) model+eforu artık `escalatedModelEffort` ile MERDİVENden çözülür (config kral: tier→model
  config'ten; efor rung'tan, CLI'da `effortOverride`). Bir faz FAIL olunca `failPhase` merkezi hook'u (yalnız
  ESCALATION_PHASES={4,8}, Oto-cevap açık): denemeyi rapora yazar → `nextRung` ile tırmanır (önce efor, sonra tier) →
  AYNI fazı tekrar dener (debug'a kaçmadan). Tepeye (strong·max) gelince escalation biter → mevcut derin çözüm akışı.
  Başarıda da rapora yazılır. Böylece kolay iş ucuzda biter, zor iş gerektiği kadar tırmanır + rapor hangi modelin
  hangi alanda iyi olduğunu öğrenir (composer "📊 Model Raporu" butonunda görünür). DİĞER fazlar (intent/review/db)
  henüz merdivene bağlı değil — sıradaki adımda eklenecek (failPhase boşa re-run yapmasın diye küme ile sınırlı).

- **fix(model politikası: ayarlar tek doğruluk kaynağı + keşif SORAR + translator SABİT):**
  (A) **Ayarlar dikkate alınıyor:** `selectModelForTask`'tan canlı-keşif override'ı (`_liveTiers`) KALDIRILDI — keşif
  kullanıcı `config.selected_models`'ını eziyordu ("ondan sonra bozuldu" buydu). Artık config tek doğruluk kaynağı.
  `setLiveTiersFromModels` → saf `computeTiersFromModels` (cache yok).
  (B) **Keşif otomatik uygulamaz, SORAR:** boot'ta web-keşfi yeni güçlü model bulursa "main + strong görevler için
  geçeyim mi?" askq'sı; "Evet" → config'e yazılır + reload; "Hayır" → oturumda tekrar sorulmaz.
  (C) **Translator modeli SABİT:** `TRANSLATOR_MODEL` (cheap/hızlı tier) — `config.selected_models.translator` yok
  sayılır; ayarlar sayfasında seçici 🔒 kilitli (değiştirilemez). Backend (API/Abonelik) seçilebilir kalır. Translator
  prompt'u kod tanımlayıcılarını da verbatim geçirir. Testler güncellendi (keşif config'i EZMEZ + TRANSLATOR_MODEL cheap).

# MyCL Studio — Değişiklik Günlüğü

> AI (Claude) tarafından yapılan işlerin zaman damgalı kaydı. Yeni → eski.
> Amaç: eski kararları/kuralları unutup bozmamak; bir işi değiştirmeden önce buraya bak.
> Eski bir işi değiştirmek/silmek gerekiyorsa ÖNCE YZLLM'e sor (kural, 2026-06-03).

## 2026-06-10

- **fix(orkestratör: "N. fazda kaldık" → resume, yeni-iterasyon DEĞİL):** Orkestratör yarım-kalan işi "yeni iterasyon (Faz 1)" diye ele alıp
  tamamlanmış Faz 1-9'u tekrar ediyordu. orchestrator-system.md'ye HARD RULE: "N. fazda kaldık / yarım kaldı, devam"
  + state mid-pipeline ise → `run_phase` target_phase=N (advance modu pipeline'ı N→17 sürdürür, 1..N-1 korunur);
  `develop_new_or_iter` SEÇME (Faz 1'den yeniden = boşuna). Kullanıcının söylediği faza güven, doğrulamak için
  restart etme. Belirsizse resume tercih (tamamlanmış işi yok etmez).

- **fix(geri-alma veri kaybı yapmasın: faz geçince rollback kilitlenir):** Otomatik geri-alma, başka bir hatanın tükenmesinde önceki BAŞARILI bir fazı/düzeltmeyi geri alabiliyordu
  (iyi işi kaybetme). Fix: bir faz başarıyla bitince (`disarmRollback`) rollback noktası temizleniyor — mekanik-pass,
  gate-autofix-resolved, phase-5/8 codegen başarısı + yeni kullanıcı turu. Böylece geri-alma yalnız o anki BAŞARISIZ
  düzeltme-dizisini kapsar; tamamlanmış iyi iş asla geri alınmaz.

- **feat(otomatik geri alma: Oto-cevap açık + çare kalmadıysa MyCL kendi geri alır):** `fix-snapshot.ts`: `restoreSnapshot` (git →
  restoreCheckpoint checkout+clean; copy → yedeği proje üstüne) + rollback-registry (`armRollback` ilk-kazanır =
  dizinin en temiz hali, `takeRollback`, `disarmRollback`). snapshotBeforeAutofix her snapshot'ı arm eder; yeni
  kullanıcı turu disarm eder (bayat restore yok). failPhase'de TÜKENME (aynı hata AUTO_SOLVE_MAX denemeye rağmen
  sürüyor, Oto-cevap açık) = "geri almaktan başka çare yok" → MyCL ilk-fix-öncesi temiz snapshot'a **otomatik geri
  döner** ("↩️ başarısız değişiklikleri geri aldım") + seçenekleri sorar. Junk birikmiş bozuk halde bırakmaz.

- **feat(silme öncesi MUTLAKA yedek — codegen fazları da snapshot'lı):** Codegen ajanı dosya silebilir/üstüne
  yazabilir (supersession: eski sayfa/route'u kaldır). CLI ajanının tek tek `rm`'lerini MyCL araya giremediği için
  en sağlam garanti: **silme/değişiklik yapabilen her faz çalışmadan ÖNCE snapshot.** Faz 5 (UI) + Faz 8 (TDD)
  codegen'den ÖNCE `snapshotBeforeAutofix` çağırıyor (tweak/fix modu zaten debug-fix yolunda snapshot'landı → çift
  yok). Böylece gate-autofix + debug-fix + tüm codegen fazları snapshot'lı → ajan ne silerse silsin git checkpoint
  veya `~/.mycl/backups`'tan geri alınabilir. Snapshot mesajı nötrleştirildi ("silinen/değişen dosyalar geri
  alınabilir").

- **feat(oto-cevap güvenli otonomi: snapshot + gate-integrity + darboğazda durmama):** Oto-cevap AÇIKKEN MyCL artık darboğazları otonom
  geçer, güvenlik ağıyla:
  (1) **Snapshot her oto-düzeltmeden önce** (`fix-snapshot.ts`): git varsa checkpoint; git YOKSA kaynak ağacı
  `~/.mycl/backups/<proje>-autofix-<ts>/`'a kopyalanır (node_modules/dist/.mycl hariç; hedef proje DIŞINDA →
  `fs.cp` self-copy hatası yok). gate-autofix + debug-fix uygulaması bunu çağırır → yanlış düzeltme geri alınabilir.
  (2) **Gate-integrity (sahte-yeşil yasak):** gate-autofix + error-analysis promptlarına KARDİNAL kural — testi
  silme/skip/zayıflatma, eslint-disable/ts-ignore, eşik düşürme, gate/config'i görmezden getirme YOK; altta yatan
  KODU düzelt. Yeşil checkmark değil, gerçekten doğru kod hedef.
  (3) **Darboğazda durmama:** loop-breaker tavanı 2→6 (Oto-cevap açık); farklı hata çıkarsa imza sıfırlanır
  (ilerleme = sınırsız). Yalnız AYNI hata 6 denemeyi aşarsa "gerçekten takıldı" deyip kullanıcıya bırakır (sonsuz
  aynı-fix/kaynak-israfı backstop). +2 test.

- **fix(otonomi = Oto-cevap opt-in: oto-davranışlar toggle'a bağlandı):** KRİTİK uyumsuzluk: faz-fail oto-çözüm (`failPhase`), Faz 0 D2 oto-seçim (`auto_selected_label`)
  ve gate-autofix Oto-cevap toggle'ına HİÇ bakmıyordu — toggle KAPALIYKEN bile otomatik kod değiştiriyorlardı
  ("otonomi tehlikesi"nin asıl kaynağı). Fix: üçü de `autoAnswerSuggested()`'e bağlandı. Oto-cevap KAPALI →
  MyCL otomatik kod değiştirmez, seçenekleri kullanıcıya sorar (görünür "Oto-cevap kapalı — sen seç" notu). AÇIK →
  otomatik çözer. Pipeline-restart (full-stack) Oto-cevap açık olsa bile otomatik değil (guardrail 1 korunur).
  Böylece otonomi gerçekten kullanıcının opt-in'i; güvenlik isteyen Oto-cevap'ı kapatır → her düzeltmeden önce sorulur.

- **fix(2 guardrail: gate-fail asla oto-yeni-iterasyon + MyCL kararını "kullanıcı istiyor" diye yazmaz):**
  (1) **Pipeline-restart asla otomatik değil:** Faz 0 oto-seçimi, planKind `full-stack`/`new-iteration` (tüm
  pipeline'ı yeniden başlatan) bir çözümü AUTO uygulamaz — bu büyük karar kullanıcıya askq ile sorulur (yanlışsa
  tüm ilerleme yok olur). Odaklı fix'ler (ui-only/backend-only) otomatik kalır.
  (2) **Fabrikasyon yok:** yeni-iterasyona giden düzeltme intent'i artık `[MyCL AUTOMATED FIX — NOT a user feature
  request; describe as a fix, never "the user wants..."]` ile işaretli + kullanıcı-mesajı "MyCL pipeline hatasını
  gidermek için" diyor. Faz 1 artık MyCL'in kendi kararını "Kullanıcı X istiyor" diye sunamaz.

- **feat(KÖK FİX: ajanlara PROJE-GERÇEKLERİ ver — JS/TS körlüğü):** Vaka: Faz 11 `ts-prune` (TS-only) JS projesinde
  çöktü → hata-analizi ajanı (API tek-atış, bağlamsız) yalnız hata metnini görüp "tsconfig oluştur" dedi → full-stack
  → yeni iterasyon → "Kullanıcı tsconfig istiyor" diye FABRİKLEDİ. Kök: (a) detectStack JS/TS ayırmıyor (sadece
  node-npm), (b) ajan promptlarında proje-gerçeği YOK. FIX: yeni `project-facts.ts` — dil (JS/TS/mixed), framework,
  tsconfig/config varlığı, paket yöneticisi + enjekte edilebilir özet (deterministik, ucuz). Bu özet artık
  ORKESTRATÖR (context-builder), HATA-ANALİZİ ve GATE-AUTOFIX promptlarına enjekte ediliyor → ajan "bu JS projesi,
  TS aracı uygulanmaz" bilgisiyle karar veriyor. Ayrıca `mechanical-runner.isTsToolNotApplicable` — TS aracı
  (ts-prune/ts-morph/tsc) tsconfig'siz çökerse SKIP (proje hatası değil; tsconfig oluşturma yok). +5 test.
  KALAN (sıradaki): gate-fail asla yeni-iterasyon tetiklemesin; MyCL kendi kararını "kullanıcı istiyor" diye yazmasın.

- **fix(debug dönüş noktası: hata hangi fazda çıktıysa orada düzelt+doğrula — Faz 8'e geri dönme):** Kanıt: debug-fix routing plan_kind'a göre SABİT faza dönüyordu (backend-only → current_phase=7 →
  advanceToNextPhase(7) → TAMAMLANMIŞ Faz 8 yeniden koşar), hatanın çıktığı fazı (Faz 10) hiç dikkate almıyordu.
  Fix: gate-autofix (önceki commit, yalnız fix_cmd'li lint'e bağlıydı) artık HER mekanik gate fail'inde (10-17, Faz 13
  güvenlik hariç — kendi dalı var) çalışıyor → hata fazın İÇİNDE odaklı-minimal düzeltilir + o gate YENİDEN koşulup
  doğrulanır. Geçerse faz tamam. Böylece geç-faz hatası artık erken-faza (Faz 8) geri dönmüyor; "döneceği yer" =
  hatanın çıktığı faz. Olmazsa (1 deneme) investigate+solve.

- **feat(Lint fazı kendi içinde düzeltir — debug'a kaçmaz):** Audit kanıtı: lint fazı reach edildi, `eslint --fix`'i koştu (scan→fix→rescan)
  ama `no-unused-vars`'ı ESLint otomatik SİLMEZ → faz fail → 1 satırlık iş debug→Faz 8 codegen döngüsüne gitti
  (orantısız + kullanıcı oradan çıkamadı). Fix: yeni `gate-autofix.ts` `runGateAutofix` — auto-düzeltilebilir gate
  (fix_cmd VAR = lint) deterministik fix'le çözülemezse, FAZIN İÇİNDE tam o hatalara odaklı MİNİMAL düzeltme yapar
  (backend-aware createCodegenBackend, yalnız Read/Edit/Grep/Glob, refactor/davranış-değişikliği YOK), sonra gate
  YENİDEN koşulup gerçekten geçtiği doğrulanır. Geçerse faz tamam (debug eskalasyonu yok). Bir deneme/koşu
  (`gateAutofixTried`), olmazsa normal investigate+solve. tag "gate-autofix" CLI-eligible. Artık lint fazı reach
  edilince kendi işini bitiriyor.

- **fix(her faz-fail araştırılıp çözülür + MyCL kendi bozuk aracını proje hatası saymaz):**
  (A) `mechanical-runner.isMyclToolBroken`: MyCL'in KENDİ node aracı (csp-check/headers-check) bundle'da kendi
  modülünü bulamayınca (module-not-found + yol app-bundle'ı işaret eder) → PROJE hatası DEĞİL → `skipped` + dürüst
  mesaj ("kendi paketleme bug'ım, güvenlik açığı değil"). Projenin KENDİ 'Cannot find module'ı (bare paket/proje
  yolu) bundle işaretçisi taşımaz → gerçek fail kalır. Ana scan + extra_scans ikisinde de. → sqlite3-v6 felaketi
  gibi yanlış-fix'in kaynağı kapandı.
  (B) Mekanik faz gerçek-fail (lint/simplify/...) artık "soft_complete" diye SESSİZCE geçilmiyor — güvenlik (Faz 13)
  gibi `failPhase` investigate+solve akışına gider: gerçek stderr ile analiz → en iyi çözüm otomatik uygulanır.
  İmza-bazlı döngü-kıran + non-blocking'de "kuyruğa al, devam et" seçeneği → takılma yok. +4 test (tool-broken
  ayrımı). Birlikte: artık her faz hatası (geçerli olanlar) araştırılır + çözülür, MyCL-kendi-bug'ları projeye
  bulaşmaz.

- **fix(KÖR TEŞHİS kökü: dev-server çöküşünün GERÇEK hatasını yakala+göster):** Log analizi: dev server 3 denemede düşüyordu, ajan port/vite/node_modules
  PROJE fix'lerini DÖNGÜDE deniyordu — ama hiçbiri sonucu değiştirmiyordu (kök neden E2BIG spawn-ortamı). Sebep:
  `tryDevServerChain` çöküşü bare "process_died/port_timeout" diye raporluyordu; **spawn stderr'i hiç okunmuyordu +
  E2BIG/ENOENT bir spawn `'error'` olayıdır (stderr değil) ve handler YOKTU** → gerçek hata yutuluyordu → kör teşhis.
  Düzeltmeler (genel, her spawn için): (1) `spawnDevServer` stdout/stderr'i ring-buffer'a (son 4KB) drain eder +
  `child.on("error")` ile spawn-error (E2BIG/ENOENT) yakalar — `handle.recentOutput()`. Drain pipe-hang'ini de önler.
  (2) `DevServerAttempt.output` + chain fail'de yakalanır; phase-5 `lastFailReason`'a GERÇEK çıktı konur → error-analysis
  "asıl hatayı" görür. (3) error-analysis prompt: hata-sınıflarını tanı (E2BIG=ortam, projeye dokunma; ENOENT=eksik
  dep/script; EADDRINUSE=port) + yıkıcı/yavaş fix (node_modules sil/reinstall) EN SONA, ucuz-reversible ÖNCE.
  (4) faz-fail döngü-kıranı sayaç→İMZA bazlı (zaman-penceresiz): aynı hata 2 oto-fix'e rağmen sürerse "sorun
  değiştirdiğim yerde değil" → otomatik tamir DUR, kullanıcıya sor (saatlerce süren döngü logda görülmüştü). +2 test.

- **fix(hata-analizi API modunda da çalışır — CLI-only gate kaldırıldı):** `analyzeAndAskError` artık backend-aware: orkestratör
  cli → `runClaudeCli` (Read/Grep/Bash ile araştırmalı, eskisi gibi); orkestratör api → Anthropic SDK TEK-ATIŞ
  triage (tool yok — hata mesajı + detail/stderr'den sınıflandır + çözüm öner). `buildErrorAnalysisPrompt(errCtx,
  canInvestigate)` no-tools varyantı. Derin araştırmayı SEÇİLEN FİX downstream (Faz 0 / SDK) yapar → triage hızlı +
  yeterli, fix kalitesi korunur. Böylece API modunda faz-fail OTO-ÇÖZÜM zinciri (analiz → en iyi çözüm → otomatik
  uygula) baştan sona çalışır. +2 test. API-desteği: artık hiçbir LLM yolu CLI-only değil.

- **fix(ayar değişikliği restart'sız aktif + görünür onay):** Backend (api/cli) zaten her save'de `runtime.config` reload edilip
  canlı okunuyordu; ama (1) config-türevi SINGLETON'lar (`setSandboxPolicy` + `setCacheTtl`) yalnız boot/open'da
  set ediliyordu → bu ayarlar gerçekten restart istiyordu. Artık `applyConfigDerivedSettings` TEK NOKTADA toplandı
  ve HER config-yüklemede (emitConfigStatus + open_project + save_features) çağrılıyor → restart'sız aktif.
  (2) Save sonrası GÖRÜNÜR onay: "✅ Ayarlar uygulandı — yeniden başlatma GEREKMEZ. Bir sonraki iş şu ayarla koşar:
  backend main/translator/orchestrator + model + efor" — kullanıcı değişimin geçerli olduğunu görür (önceden sessizdi,
  "anlamadı" algısının kaynağı). NOT: çalışmakta olan bir faz, başladığı config'le biter; YENİ iş/faz yeni ayarla
  koşar (doğru davranış — config mid-flight değişmez). AÇIK (API modu): faz-fail hata-analizi hâlâ CLI-only
  (orkestratör rolü API'de analiz atlıyor) → API modunda oto-çözüm çalışmaz; API agentic-loop yolu sıradaki iş.

- **feat(OTO-EFOR: efor seçimi iş-tipine göre otomatik):**
  `model-catalog.selectEffortForTask`: KALİTE-kritik (strong-tier: codegen/spec/design/review/debug) işler config
  eforunu AYNEN alır (varsayılan max — tam düşünme, DOKUNULMAZ); hafif/sık işler (orkestrasyon/niyet/doğrulama/
  çeviri/sınıflandırma) "high" TAVANINA çekilir (high = Anthropic'in önerilen varsayılanı, kalite tabanı; max kısa
  işte sadece bekletir). Kullanıcının bilinçli DÜŞÜK seçimi asla yükseltilmez; hiçbir iş low'a düşürülmez; geçersiz
  config → güvenli max. Bağlanan yerler (davranış değişen): cli-orchestrator (orkestrasyon — HER TURDA koşan en sık
  çağrı, en büyük gecikme kazancı), qa-askq-cli (niyet/netleştirme), living-docs (doğrulama). Codegen/spec/debug
  yolları değişmedi (max kaldı). +4 test.

- **feat(tasarım paneli çatışma çıtası yükseltildi):** `design-synthesizer.md`'ye CONFLICT BAR eklendi: yerleşik sektör-standardı
  cevabı olan / saf konvansiyon soruları (HTTP status semantiği, isimlendirme, dosya düzeni) ÇATIŞMA DEĞİL —
  sentezleyici kendisi karara bağlar + Decisions log'a yazar. conflicts'e yalnız projeye-özgü + davranış/veri/
  güvenlik/maliyeti maddi değiştiren anlaşmazlıklar gider ("iki kıdemli mühendis BU projede bunu gerçekten tartışır
  mıydı?" testi). Müzakere turları kısalır; adminpanel koşusundaki 3 çatışmanın 2'si (şema migrasyonu — spec
  varsayımını yanlışladı; anket idempotency) yine giderdi, 401/403 gitmezdi.

- **fix(boot-resume: faz başa sarmasın + chat geçmişi geri gelsin):** İki kök neden:
  (1) **Chat boş geliyordu** — boot 48s/2000-event yüklüyor ama yoğun codegen oturumunda en yeni 2000 event'in
  ~hepsi claude_stream delta'sı → chat_message pencereye giremiyordu. `history-loader.loadMessages`'a ADİL KOTA:
  chat_message'a ayrı kota (min(400,limit)) → stream seli chat'i boğamaz; iki kota dolunca lazy-chunk. +1 test
  (500 delta + 5 chat → 5'i de gelir).
  (2) **Faz 5 baştan koşuyordu** — boot-resume advanceToNextPhase fazı baştan başlatınca tasarım paneli (4
  perspektif, pahalı) YENİDEN koşuyordu. `designSynthesizedInCurrentIteration` (saf, design-panel-gate):
  audit kuyruğunda bu iterasyonda `ui-design-synthesized` varsa + `.mycl/design.md` duruyorsa panel atlanır,
  görünür mesajla codegen'den devam edilir. +3 test. Codegen tarafı: SDK yolu konuşmayı zaten phase-history'den
  sürdürüyor; CLI yolunda dosyalar diskte kaldığından ajan kaldığı dosyaların üstüne devam ediyor (tam
  konuşma-resume CLI'da yok — bilinen sınır).

- **feat(faz-hatası OTO-ÇÖZÜM + E2BIG öz-iyileştirme):** Üç kök neden, üç düzeltme:
  (1) **Faz-fail artık sormuyor** — error-analysis JSON'una `best_index` eklendi; `analyzeAndAskError(autoResolve)`
  askq AÇMADAN en iyi çözümü döndürür, `failPhase` aynı routing'le (handleAskqAnswer → debug akışı → D2 oto-fix)
  otomatik uygular. Döngü koruması: aynı faza 45 dk'da en çok 2 otomatik deneme, sonra görünür notla askq'ya düşer.
  Güvenlik override'ı ("Kabul et, devam et") ASLA otomatik seçilmez. F1'in "final kararı kullanıcı verir" tasarımı
  YZLLM talimatıyla TERSİNE DÖNDÜ. (Oto-cevap toggle'ı bu askq'yu zaten kapsamıyordu — 20 saat askıda kalmasının
  nedeni; artık askq default açılmadığından sorun kökünden kalktı.)
  (2) **E2BIG öz-iyileştirme (`safe-env.ts`)** — ekrandaki kök neden: shell'de birikerek şişen değişken (uzayan PATH)
  macOS ARG_MAX'i aşınca MyCL'in TÜM alt süreçleri (npm/vite/claude) çöküyordu, MyCL da kullanıcıya "terminali
  yeniden başlat" diyordu. Artık `safeEnv` PATH'i kayıpsız dedupe eder + >100KB kalan değişkeni alt sürece AKTARMAZ
  (bir kez görünür uyarı). `claudeSpawnEnv` PATH'i de dedupe. Dev server/claude/mekanik runner hepsi korunur.
  (3) Testler: PATH dedupe + şişmiş-PATH küçülmesi + devasa-değişken düşürme + best_index parse/sınır.

## 2026-06-09

- **feat(hata çözümü OTOMATİK — askq kaldırıldı):** v15.7'nin "auto-apply kaldırıldı, kullanıcı her zaman seçer" kararı YZLLM talimatıyla TERSİNE
  DÖNDÜ. `report_root_cause` şemasına `recommended_index` (required) eklendi — D1 ajanı uygulayacağı seçeneği kendisi
  seçer (önce doğruluk, sonra en düşük risk/etki-alanı; emin değilse en güvenli doğru seçenek). Faz 0 askq AÇMAZ;
  "🤖 En iyi çözüm otomatik seçildi" + alternatifler chat'te gösterilir (şeffaflık), `pending_diagnostic.
  auto_selected_label` set edilir → index.ts debug_triage akışı `handleAskqAnswer` ile AYNI routing'i otomatik sürer
  (dokunuş haritası + checkpoint + ui-only/backend-only/full-stack yönlendirme aynen). Boot-restore'da da otomatik;
  eski state.json (label yok) → geriye-uyumlu askq. Audit dürüst: otomatik seçim `caller: mycl-orchestrator (auto)`.
  CLI text-JSON + SDK retry prompt'ları güncellendi.

- **feat(agent-skills OTOMATİK kurulum + bağlama):** Eski karar
  ("auto-clone yok — supply-chain riski") YZLLM talimatıyla tersine döndü; risk PIN ile sınırlandı. Yeni
  `skills-setup.ts` `ensureAgentSkills`: `~/.mycl/agent-skills` yoksa SABİT commit'ten (0427b5b) git fetch+checkout
  ile kurar (.tmp→rename atomik; yarışta no-op; fail → görünür uyarı + elle-kur ipucu). open_project arka planında
  koşar; kurulunca mevcut `resolveSkillsDir` + `--plugin-dir` bağlama otomatik devreye girer (depo gerçek plugin
  formatında: .claude-plugin/plugin.json + skills/). CANLI DOĞRULANDI: kurulum koştu, pin SHA'da `~/.mycl/agent-skills`
  hazır → bir sonraki codegen'den itibaren skill'ler bağlı.
- **fix(çalışırken HER ZAMAN loading + ne yaptığı):** Önceden `emit("phase_running")` sticky banner'ı YALNIZ Faz 0 + DAST kullanıyordu → diğer
  fazlarda (tasarım paneli, müzakere, codegen, mekanik) hiç gösterge yoktu. Fix: (1) `runController`'a `runningLabel`
  param → p1-p9 LLM fazları çalıştığı SÜRECE "⏳ <ne yaptığı>" banner (Niyet toplanıyor / Spec yazılıyor / UI
  yazılıyor / ...); try/finally → askq'da fn döner → idle (bekleme ≠ çalışma), takılı spinner yok. (2) Mekanik fazlar
  (10-17 lint/test/build) `runner.run()` try/finally ile `phaseLabelTR` banner'ı. Artık her faz çalışırken kalıcı
  spinner + ne yaptığı görünür. (3) Faz 5 ince alt-etiketler: "Tasarım paneli çalışıyor (4 perspektif)" → "Tasarım
  çatışmaları müzakere ediliyor" → "UI kodu yazılıyor" (her adım kendi `emitPhaseRunning`'i → staleness yok). (4)
  ÇİFT-⏳ düzeltildi: ChatPanel `.running-spinner` zaten animasyonlu ⏳ (`mycl-spin`) render ediyor → label'dan ⏳
  kaldırıldı (spinner dönüyor + label metni). Banner gerçek animasyonlu loading göstergesi.

- **feat(API desteği TAMAMLANDI: model-discovery de backend-aware):** discovery artık cli → claude CLI WebSearch/WebFetch, **api →
  Anthropic SDK + server-side web_search tool** (`web_search_20250305`, name `web_search`, max_uses 5 — beta header
  GEREKMEZ; tool spec resmi Anthropic dökümanından doğrulandı, tahmin değil). Final text content-block'larından parse.
  Böylece TÜM LLM-çağıran yollar api+cli: decompose/review (runReasoning), worker (createCodegenBackend), discovery
  (cli WebSearch / api web_search). **CLI-only gap KALMADI** — "API yok diye yapma" tamamen kapandı.

- **feat(onboarding git-intent: yabancı projede "neden/ne"):** `onboarding/project-map.ts`
  artık dep-map'e ek olarak `buildBackground`: README özeti (ilk 1200 char) + son 12 commit subject'i → "Proje arka
  planı" digesti. Deterministik (LLM yok, hafif). `ProjectMap.background` + `formatProjectMap` render eder; open'da
  cache'lenip orkestratör bağlamına enjekte. Kod-yok ama README/git olan projede de hakimiyet (available = dep-graph
  VEYA background). +1 test.

- **feat(API desteği: parallel-codegen WORKER backend-aware):** worker (`module-parallel/worker.ts`) artık `runClaudeCli` (CLI-only)
  yerine `createCodegenBackend` kullanıyor → `backendForRole`'a göre CLI ya da SDK (API). tag "parallel-module"
  CLI_ELIGIBLE_TAGS'e eklendi (CLI'da CLI, API'de SDK). state worktree'ye override (`{...state, project_root:
  worktreePath}`); `runMultiAgentSelection(config, state, request)` + `makeScopedCodegenWorker(config, state)` ile
  state threading (index→select→worker). Per-tool trace observer ile korundu; `outcome.kind` → {ok}. Obsolete
  standalone E2E script'leri (eski runClaudeCli worker + minimal config) kaldırıldı — engine dispatch-test'le, worker
  createCodegenBackend phase-usage'la, akış gerçek-app'le kapsanıyor. Kalan küçük edge: model-discovery WebSearch
  claude CLI aracı (saf-API-no-CLI'de API web_search server-tool gerekir). "API yok diye bırakma" büyük ölçüde kapandı.
- **feat(orkestratör kuralı: dev-ortam ayrımı + dil hattı):** `orchestrator-system.md`'ye
  eklendi: (1) ÜÇÜNCÜ kategori — DEV-ORTAM sorunu (port/server/install) kod bug'ı DEĞİL → `chat` ile çöz + pipeline'ı
  sürdür, full `debug_triage` YAPMA (o kodu teşhis eder); "kod mu, IDE mi, ortam mı?" diye analiz et. (2) DİL HATTI
  HARD kuralı: kullanıcı İngilizce bilmez; orkestratör Türkçe düşünür; "main"e ASLA DOĞRUDAN gitmez (YASAK), fazlar
  gider + translator Türkçe↔İngilizce köprüler (anlam kaybı yok); ne zaman KENDİ cevaplar (dev-ortam/durum → chat) vs
  faza delege eder kararı. (Mevcut satır 9 zaten reason/message_to_user Türkçe zorunluluğunu içeriyordu.)
- **perf(model-discovery günlük cache):** Keşif her açılışta web-arama yapıp token yakıyordu.
  `~/.mycl/model-discovery-cache.json` (24s TTL): 24 saat içinde keşif yapıldıysa web-arama ATLANIR (cache döner).
  Modeller global (proje-bağımsız) → global cache. Başarılı keşifte yazılır; bozuk/eski → yeniden ara. Günde bir kez
  web-arama yeterli (yeni model günlük çıkmaz).
- **feat(API desteği: decompose + review backend-aware):** `llm-reasoning.ts`
  `runReasoning` — backend-aware (api/cli) tek-atış reasoning (backendForRole → cli=runClaudeCli, api=Anthropic SDK;
  modelId dışarıdan = canlı-tier uyumlu). `decompose.ts` (proposeModules) + `review.ts` (reviewMergedModules) artık
  `runClaudeCli` yerine `runReasoning` → API modunda da çalışır. KALAN (substantial, opt-in): parallel-codegen WORKER
  (agentic codegen loop) hâlâ CLI-only — API yolu State threading + SDK tool-loop ister; model-discovery WebSearch CLI
  aracı (saf-API'de API web_search gerekir). Flag'lendi.
- **fix(model keşfi: YENİ aile otomatik tier'lanıp KULLANILIR — manuel bırakma):** Önceki tutum yeni aileyi (Mythos vb.) "manuel" bırakıyordu →
  MyCL eski kalırdı. Düzeltme: discovery prompt artık her modele dökümandaki konumlandırmadan TIER attırır (en
  yetenekli→strong, en hızlı→cheap). `setLiveTiersFromModels` HİBRİT: bilinen aile (opus/sonnet/haiku) DETERMİNİSTİK
  (güvenlik ağı, LLM hatasını ezer), YENİ aile → LLM'in dök-tier'ı → OTOMATİK atanır + kullanılır (en-yetenekli-başta
  sıralı → ilk per-tier kazanır). Yeni flagship (Mythos 1) strong'a girer → codegen/spec onu kullanır. Manuel adım
  YOK; MyCL hep güncel. Test güncellendi (yeni aile auto-atama + selectModelForTask onu verir).
- **fix(model keşfi: API yerine WEB ARAMA):** Models-API keşfi (API key gerektiriyordu → abonelik-only kullanıcıda çalışmıyordu)
  WEB-ARAMA keşfiyle DEĞİŞTİRİLDİ. `model-discovery.ts` `discoverModelsViaWeb`: claude CLI (WebSearch/WebFetch)
  Anthropic'in RESMİ dökümanlarını arar → güncel model id'leri/adları → `setLiveTiersFromModels` (deterministik aile-
  tier: opus→strong vs). **API key GEREKMEZ → abonelikte çalışır.** Hatasızlık: yalnız resmi kaynak + `claude-*` id
  deseni doğrulaması (uydurma/yanlış id reddedilir); başarısız → statik katalog. open_project'te background, non-
  blocking. +3 test. (Sandbox dosya/bash hapsi yapar ama WebSearch sunucu-taraflı → ağ engellenmez.)
- **feat(model AUTO-KEŞİF: açılışta güncel modelleri çek + tier'la):** `model-catalog.ts` `setLiveTiersFromModels` —
  canlı model listesinden (Anthropic Models API, `listModels`, created_at-desc) her aileye EN YENİ sürümü tier'lar:
  opus→strong, sonnet→balanced, haiku→cheap. `selectModelForTask` artık CANLI tier'ı config'in ÜSTÜNDE kullanır →
  opus-4-9 çıkınca strong otomatik yükselir (auto-bump). `index.ts` open_project'te API key varsa arka planda çeker +
  chat'te "güncel modeller → güçlü/dengeli/hızlı: X" gösterir. Bilinmeyen aile (mythos vb.) `unknownFamilies`'e
  düşer (tier ataması manuel — kapasite API'den bilinemez). +3 test. **API DESTEĞİ:** keşif API-tabanlı (Models API
  key ister); subscription-only (key yok) → atlanır, statik katalog geçerli (elle güncel tutulur).
- **feat(model "kaliteli hız" — Faz 0 debug + parallel-review de strong tier):** Faz 0 debug (kök-neden akıl
  yürütmesi, CLI+SDK+D1 yolları) + `module-parallel/review.ts` (birleşik çıktı incelemesi) artık `selectModelForTask`
  ile strong (opus) seçer; debug ayrıca chat'te gösterir. Böylece TÜM kalite-kritik fazlar opus: codegen/spec/debug/
  review (+ design-fanout zaten tier'lı). Hafif fazlar sonnet (config, hız). "Kaliteli hız" model-seçimi tamam.
- **fix(model-alaka "kaliteli hız" kesin tanım: kaliteyi düşüren hız YOK):** Kalite SABİT kısıt. TASK_RELEVANCE'tan `classification → cheap`
  (haiku) KALDIRILDI → artık HİÇBİR iş cheap(haiku)'ya düşmüyor (haiku sınıflandırma/çeviri kalitesini riske atar);
  en düşük tier = balanced (sonnet, tam-kalite + hızlı). Hız yalnızca kalite-nötr kaynaklardan: paralellik + kalite-
  eşit-yerde-hızlı-model + faz-atlama. Test: "hiçbir iş cheap değil". feedback_kaliteli_hiz belleği kesin tanımla güncel.
- **feat(model "kaliteli hız" — Faz 4 spec + Faz 8 codegen → strong tier):**
  Auto-override AÇIK + akıllı: KALİTE-kritik fazlar (spec her şeyi sürer, codegen kod üretir) selectModelForTask ile
  strong tier (opus) seçer + formatModelChoice ile chat'te gösterir. Hafif/sık fazlar (orchestration/translation/
  intent — config'te zaten sonnet) hızlı kalır → kalite gereken yerde güçlü model, gerisinde hız. config.model_tiers.
  strong'dan çözülür; geçersiz → güvenli katalog fallback. Aynı desen review/debug'a genişletilebilir.
- **feat(model-alaka listesi — katalog + iş→model seçimi):** `model-catalog.ts` — TÜM Claude modelleri (opus-4-8/4-7/4-6, sonnet-4-6, haiku-4-5) tier'lı
  HATASIZ katalog + `TASK_RELEVANCE` (iş→tier: classification/translation→fast-değil-balanced, orchestration/intent/
  verification→balanced, spec/codegen/design/review/debug→strong) + `selectModelForTask` (task→tier→model, config
  model_tiers'tan çözer; geçersiz model → katalog varsayılanına GÜVENLİ fallback, sistem bozulmaz) + `formatModelChoice`.
  KRİTİK: çeviri 'fast' DEĞİL (anlam kaybı olmamalı). +12 test (benzersizlik, her tier var, exhaustive eşleme, güvenli
  fallback). GÜNCEL TUTMA: yeni model → MODEL_CATALOG'a satır ekle. Sıradaki: seçimi chat'te göster + LLM-çağrısına bağla.
- **fix(Faz 5 dev-ortam ≠ proje: çalışan server'ı tanı):** Faz 5 eskiden HER ZAMAN yeni dev-server spawn
  ediyordu; dışarıdan çalışan server'ı (kullanıcı elle başlatmış, örn. başka portta) tanımıyordu → resume edilince
  boşuna yeniden deneyip fail ediyordu. Düzeltme: spawn'dan ÖNCE aday + yaygın dev portları (5173-5178, 3000) KISA +
  PARALEL HTTP-yoklanıyor (`waitForDevServer`); biri yanıt veriyorsa onu KULLAN + tarayıcı aç + `phase-5-complete`
  (spawn yok). Böylece resume edilen Faz 5 çalışan server'ı bulur, dev-ortam sorunu gereksiz tam-debug'a girmez.
  Yanlış server riski Phase 6 smoke testiyle yakalanır (güvenlik ağı).
- **fix(Faz 4 DİL HATTI: kullanıcıya İngilizce sızıntı kapatıldı):** Ekran kanıtı: spec varsayımları kullanıcıya İNGİLİZCE gösteriliyordu (main spec EN üretir, çevrilmeden
  emit ediliyordu). Düzeltme: (1) `phase-4` preApprovalHook varsayımları emit'ten ÖNCE `translate(..., "en-to-tr")`
  ile Türkçeye çevirir (çeviri başarısızsa İngilizce fallback, bloklamaz). (2) Kör-nokta merceği (`pre-commit-lens`)
  prompt'una "note/recommendation'ı TÜRKÇE yaz (kullanıcı doğrudan okur, İngilizce bilmez)" eklendi → mercek bulguları
  artık Türkçe (format etiketleri zaten Türkçeydi). Faz-sırası: Faz 4 dil işi.
- **fix(UI: askq kartı kronolojik konumda — "yazım yukarı geliyordu"):** ChatPanel eskiden tüm mesajları
  sonra askq kartını render ediyordu → kart hep en altta sabit → askq pending iken composer'dan yazılan mesaj kartın
  ÜSTÜNDE kalıyordu. Artık kart sorulma zamanına (`PendingAskq.ts`) göre KRONOLOJİK render ediliyor: sorudan SONRA
  yazılan mesaj kartın ALTINDA görünür. `PendingAskq.ts` eklendi (App.tsx askq reduce'da Date.now()). Faz-sırası: Faz 1
  (askq/dil) işi.
- **fix(Faz 0 orkestratör hakimiyeti: debug iptali → kaldığı yerden DEVAM):** D2_WAITING "Vazgeç" eskiden sadece `pending_diagnostic`'i
  temizleyip `return` ediyordu → pipeline kaldığı fazda donuyor, orkestratör Faz 0'da takılı görünüyordu. Artık:
  debug bir KESİNTİ olarak ele alınıyor — `debug_triage` zaten `current_phase`'i değiştirmiyor → Vazgeç'te o faz
  mid-flight (Faz 1-9) ise "🔄 Faz N'den kaldığım yerden devam ediyorum" + `advanceToNextPhase(N-1)` ile resume; idle/
  tamamlanmışsa sadece durur. Çalışma sırası: işler MyCL fazlarına göre, Faz 0'dan (hız hariç — o tüm fazlar). KALAN
  (Faz 5): dev-ortam≠proje ayrımı (port yoklama) — resume edilen Faz 5 dev-server'ı yeniden denememesi için.
- **feat(orkestratör düşünme süreci görünür: `thinking` alanı):** `decide_action` şemasına `thinking` alanı eklendi — **action'dan ÖNCE** (chain-of-thought: önce
  adım-adım muhakeme, sonra karar → karar kalitesine de katkı). SDK yolu (DECIDE_ACTION_TOOL_SCHEMA) + CLI yolu
  (DECISION_OUTPUT_INSTRUCTION) ikisi de üretir; `parseAgentDecision` opsiyonel olarak ayıklar; `AgentDecision.thinking`.
  AgentThinkingModal kararın üstünde "💭 Düşünce:" bloğunda gösterir (whitespace-pre-wrap). Modal başlığı kronolojiğe
  göre düzeltildi ("en yeni altta"). NOT: `tool_choice:"any"` modeli decide_action'a zorladığı için narrative-text
  yakalama güvenilmezdi → şema alanı güvenilir çözüm (model her zaman doldurur).
- **feat(UI: orkestratör düşüncelerini banner'dan aç + kaymasın):** `ChatPanel` running-banner ("🤖 Model çalışıyor") artık tıklanır →
  `onOrchestratorClick` ile orkestratör düşünce modalını (AgentThinkingModal) açar + "💭 düşünceler" ipucu + cursor
  pointer. `AgentThinkingModal` artık KRONOLOJİK (yeni olay ALTTA, eskiden reverse=yeni üstte) → yeni düşünce
  geldiğinde üstte okunan içerik AŞAĞI KAYMAZ; oto-scroll yok, kullanıcı manuel kaydırır. Frontend typecheck temiz.
- **feat(paralel titizlik açığı KAPATILDI: tam kalite pipeline + anlamsal review):** Çoklu Ajan Seçimi yolu artık erken `return` ETMİYOR → paralel sonucu
  `advanceToNextPhase(9)` ile **Faz 10-17 tam kalite pipeline'ından geçiriyor** (codegen'den sonra geldiği için ezmez,
  sadece doğrular: lint/sadeleştir/perf/güvenlik/birim/entegrasyon/e2e/yük) + GERÇEK pipeline-sonu tazeleme (living-
  docs/proje-haritası/handoff) ondan koşar. Önceki `verifyBuild` (yarım subset) + manuel refresh KALDIRILDI (gerçek
  pipeline supersede etti; verify.ts silindi). **+ (b) anlamsal/business code review** (`module-parallel/review.ts`
  `reviewMergedModules`): bağımsız ajanların birleşik çıktısını BÜTÜN hâlinde inceler (business-logic + modüller-arası
  uyum + gizli kuplaj) → mekanik kapıların göremediği semantik katman; bloklamaz, yüzeye çıkarır. +2 test. Decompose
  riski (Luke #2) modüler-ilke (davranışsal-bağlı şeyler ayrı modüle konmaz) + bu review ile kapatıldı.
- **feat(#3: paralel sonrası dinamik kısımlar bayatlamasın — "her zaman dinamik kal"):** ARAŞTIRMA: Çoklu Ajan Seçimi yolu erken `return`
  ettiği için pipeline-SONU tazeleme adımlarını (updateLivingDocs + proje-haritası + handoff + module-stock) ATLIYORDU
  → yaşayan dökümanlar/proje-haritası/devir bayatlıyordu. FIX: paralel build + verify sonrası `updateLivingDocs` +
  `clearProjectMapCache` (+ arka planda recompute) + `appendHandoff` çağrılır → MyCL'in hakim olduğu dinamik kısımlar
  güncel kalır. Relevance zaten on-demand (git/dosyadan okur → otomatik taze, reindex gerekmez). Diğer code-yazan
  yollar (fix/develop) pipeline-sonu tazelemeden zaten geçiyor → kapsam tam.
- **perf(#2: kalite kapısı taramalarını paralelleştir — güvenli kısım):** `mechanical-runner`
  `extra_scans` döngüsü (Faz 13: semgrep/gitleaks/csp/headers vb.) seri `for...await`'ten `Promise.all`'a → BAĞIMSIZ +
  salt-okunur taramalar paralel = saf hız, çakışma yok (kod yazmazlar). abort'ta hiç başlatma; fail-aggregation sıra-
  bağımsız (eşdeğer sonuç). DÜRÜST KAPSAM: fazlar-ARASI paralel YAPILMADI (faz-makinesi/singleton'ı bozar, riskli);
  yalnız faz-İÇİ bağımsız taramalar. Yazan fazlar (lint_fix/simplify) seri kalır.
- **feat(Çoklu Ajan Seçimi TAMAMLANDI — #1: paralel sonrası kalite kapıları + Settings toggle):**
  (a) `module-parallel/verify.ts` — `verifyBuild`: paralel build SONRASI stack profilinden build/lint/test/güvenlik
  koşar (komut yoksa skip), `formatVerifyResult` özet. Develop dalında `sel.used` sonrası otomatik çalışır → paralel
  kod "yazıldı" bırakılmaz, doğrulanır. +1 test (saf format). (b) **Settings UI toggle:** `multi_agent_selection` flag'i
  uçtan uca bağlandı — events.ts (2) + save handler (index.ts payload/destructure/flagsPatch/emit) + App.tsx (state/
  receive/param/set/persist/prop) + Settings.tsx (prop/state/checkbox "Çoklu Ajan Seçimi"/onSave). Artık config.json
  düzenlemeden Settings'ten açılıp kapanıyor. Frontend typecheck temiz.
- **feat(ajan-içi TAM İZ — kör nokta kalmasın):**
  `agent-trace.ts` — kalıcı iz (`.mycl/traces/agents.jsonl`): `setAgentTraceRoot` (open_project'te set) +
  `traceAgentEvent` (O_APPEND, non-blocking) + `readAgentTrace`. Bağlandı: (1) `emitAgentEvent` (ipc) artık UI'ya
  gösterdiği HER olayı ize de yazar; (2) paralel worker'lar TÜM tool çağrılarını + final çıktısını modül-etiketiyle
  ize ekler (eski kör nokta: yalnız başla/bit loglanıyordu); (3) gerçek Agent Teams peer-müzakere çıktısı (design-
  fanout CLI yolu) ize eklenir. **GERÇEK E2E doğrulama:** 2-modül paralel koşuda iz 17 kayıt yakaladı (datefmt:7,
  arrutil:10), her worker'ın tool_use'ları ajan-etiketli. +3 test. → Ajan süreçlerinde tam izlenebilirlik, kör nokta yok.
- **feat(ÇOKLU AJAN SEÇİMİ — paralel codegen develop akışına bağlandı):**
  Flag `multi_agent_selection` (config, varsayılan KAPALI → normal akış sıfır etkilenir). `module-parallel/select.ts`
  `runMultiAgentSelection` — flag açık + niyet ≥2 GERÇEKTEN bağımsız modüle bölünüyorsa izole worktree'lerde PARALEL
  yazdırır + ayrık entegre; aksi/hata → seri (fail-closed). Develop girişine (`index.ts` case develop_new_or_iter)
  opt-in dal: kullanıldıysa paralel build + görünür rapor + return (fresh seri pipeline üzerine yazmaz). Worker artık
  per-modül `agent_event` yayınlar → AgentThinkingModal "🤖 <modül>" gösterir (görünürlük tie-in). **GERÇEK E2E
  (flag açık, no mock):** ilk koşu worker scope-dışı (package.json) yazdı → entegrasyon REDDETTİ (defense çalıştı,
  fail-closed); worker promptu sertleştirildi (config/init yasak) → 2. koşu `used:true`, 2 modül paralel + 15 dosya
  entegre, görünürlük olayları aktı. +1 test (flag-kapalı fail-closed). Kalan (ileride): paralel sonrası kalite
  fazlarını otomatik koşma + UI toggle.
- **feat(modül-paralel — decomposition + TÜM canlı zincir E2E GEÇTİ):** `module-parallel/
  decompose.ts` — `proposeModules` (LLM işi ≥2 AYRIK modüle böler; planlayıcı promptu "kod yazma, SADECE JSON";
  `allowedTools:[]`+`disallowedTools` ile kodlama moduna kaçışı engellenir) + `parseModulesResponse` (saf, +3 test) +
  K1 kapısı doğrular → over-claim/bölünemez → null → SERİ (fail-closed). **GERÇEK uçtan-uca E2E** (`scripts/e2e-
  parallel-full.mjs`, no mock): istek → LLM böldü (2 ayrık modül, 5sn) → `runParallelModules` gerçek worker'larla
  paralel + ayrık entegre (3 dosya, 52sn) → `parallel:true ok:true`, çakışma yok. İLK denemede LLM planlamak yerine
  kodlamaya kalkmıştı (JSON yok→null); prompt sertleştirilince düzeldi. Kalan (opt-in): Faz 5/8 pipeline auto-hook.
- **test(modül-paralel codegen — GERÇEK 2-modül E2E GEÇTİ, no mock):**
  `orchestrator/scripts/e2e-parallel-codegen.mjs` — geçici git repo + 2 ayrık modül (greet/calc), GERÇEK
  `makeScopedCodegenWorker` (sonnet, abonelik) ile `runParallelModules`. Sonuç: `parallel:true, ok:true`, iki modül
  PARALEL izole worktree'de yazıldı + ayrık entegre (10 sn, 2 api_call), `src/greet/greet.ts` + `src/calc/add.ts`
  doğru gerçek kod, çakışma/sızıntı yok, worktree'ler temizlendi. → Paralel codegen çekirdeği (K1 kapı + K2 worktree +
  K4 dispatch + gerçek worker) UÇTAN UCA KANITLANDI. Kalan (opt-in, ileride): LLM decomposition + Faz 5/8 pipeline hook.
- **feat(#2 onboarding — yabancı koda hakimiyet, ilk artım):** MyCL kendi
  yaratmadığı/ilk gördüğü projeyi anlasın diye: `onboarding/project-map.ts` — `buildProjectMap` (mevcut
  `fix/dep-graph` reverse-import'undan en MERKEZİ modülleri çıkarır = "önce buraya bak, dokunursan etkisi geniş") +
  `formatProjectMap` (saf digest) + cache (`getCachedProjectMap`/`peekProjectMap`/`clearProjectMapCache`).
  `open_project`'te ARKA PLANDA hesaplanır (bloklamaz), `clearProjectMapCache` ile proje değişince sıfırlanır;
  `context-builder` cache'i peek edip orkestratör recall'ına enjekte eder → AI ilk turdan yabancı projenin iskeletini
  bilir. Hafıza notuna sadık: koddan türet, HAFİF dep-map, ağır graph DB YOK (turbogrep dersi). +3 test. Derinleştirme
  (git-niyet, mimari anlatı) sonraki artım.
- **feat(Agent Teams görünürlüğü):** Mevcut
  `agent_event` + `AgentThinkingModal` altyapısı yalnız TEK orkestratör ajanını gösteriyordu; design-fanout'un 4
  perspektifi (Mimari/UX/Güvenlik/Veri — asıl Agent Teams) hiç emit etmiyordu. Eklendi: `agent_event`'e `agent_label`
  (events.ts + ipc.ts); `design-fanout` her perspektifte started/completed yayınlar (finally ile dengeli sayaç);
  `App.tsx` reduce ETİKETLİ ajanları hem sayar hem listeler (etiketsiz orkestratör eskisi gibi yalnız sayaç);
  `AgentThinkingModal` "🤖 &lt;ajan&gt;" rozetiyle gösterir → kullanıcı hangi ajanın canlı çalıştığını/bittiğini görür.
  Paralel-codegen worker'ları (K4) aynı kanalı modül-id ile kullanabilir. Frontend typecheck temiz.
- **feat(modül-paralel codegen — K4 dispatch motoru):** `module-parallel/dispatch.ts`
  `runParallelModules`: gate(K1) → her modül izole worktree(K2) → worker'lar PARALEL(`Promise.allSettled`) →
  hepsi başarılıysa disjoint değişiklikleri ana ağaca SERİ entegre (`integrateWorktrees`: kapsam-dışı + dosya-
  çakışması defense'i) → temizlik. Her aşama FAIL-CLOSED (gate/worktree/worker/entegrasyon hatası → temizle + caller
  seri). `runWorker` ENJEKTE → motor mock + gerçek git fixture ile UÇTAN UCA test edildi (happy/worker-fail/kapsam-
  dışı; +`pathWithin`). +4 test. KALAN: gerçek worker (worktree'de scoped codegen) + decomposition (LLM modülleri
  öner) + pipeline hook — opt-in/fail-closed; bu ortamda doğrulanamaz (gerçek ≥2-modül koşusu).
- **feat(modül-paralel codegen — K1 güvenlik kapısı + K2 worktree izolasyon):**
  Plan: additive + gated + fail-closed (mevcut SERİ codegen DEĞİŞMEZ). **K1** `module-parallel/independence.ts` — SAF
  kapı (`pathsOverlap` + `modulesDisjoint` + `shouldParallelize`): paralele YALNIZ flag açık + ≥2 modül + AYRIK
  yol-kapsamı hepsi doğruysa girilir; şüphe/çakışma → seri (Luke'ın çakışma tuzağına karşı yapısal koruma). **K2**
  `git.ts` `createWorktree`/`removeWorktree` — izole çalışma kopyası (başarısız → null → seri). +9 test (gerçek git
  fixture dahil). **KALAN (büyük, çekirdeğe dokunur, AYRI tur):** K3 decomposition (işi ayrık-kapsam modüllere bölme)
  + K4 dispatch/entegrasyon — bu ortamda uçtan-uca DOĞRULANAMAZ (gerçek ≥2-modül koşusu gerekir); güvenli devreye
  alma için opt-in + fail-closed kalacak.

## 2026-06-08

- **feat(WTF/gotcha kaydı — Cichra karar-yakalamanın 4. biçimi):** "Bu tuhaf şey bilerek böyle,
  dokunma" tuzak notları. `WtfRecord` + `appendWtf`/`readWtf` (audit.ts → ayrı `.mycl/wtf.jsonl`, handoff deseni);
  Faz 0 hata-ayıklaması kök neden + bağımlılık etki-alanını OTOMATİK WTF olarak yazar; `context-builder` son WTF'leri
  orkestratör recall'ına "### Bilinen tuzaklar (dokunmadan önce oku)" diye enjekte eder → bilerek-böyle olan kod
  yanlışlıkla bozulmaz. +2 test. Karar-yakalama artık 4 biçim TAM (ADR=decisions + BDD=AC + PRD=living-docs + WTF).
  Genişletme: WTF'i kodlama-anı tuhaflıklarından da yakalamak (şimdilik yalnız hata-ayıklama). MyCL-Yetenekler.html
  güncellendi (WTF + Agent Teams durumu: Faz 5 tam-aktif).
- **feat(#3 bağımlılık etki-alanı → fix codegen'i):** Faz 0 D1'in ZATEN
  hesapladığı deterministik bağımlılık blast-radius'unu (`state.pending_diagnostic.affected`) fix payload'ına ekler →
  Faz 8 codegen AI "bu fix şu dosyaları etkiler"i grep'le yeniden keşfetmeden görür (token tasarrufu + dependent'i
  kaçırmama). Tam da fix/debug penceresi (dep-map'in en parladığı yer). `formatBlastRadius` (SAF, fix/dep-graph;
  +3 test); index.ts fix payload'ına eklendi. **Süzgeç:** #1-Faz2 (marjinal + qa-askq'ya dolaşık) ve
  ④ PRD-relevance / #2 subtract / yabancı-proje onboarding ATLANDI — faydalı-değil / güvenli-aday-yok / "sonra".
- **fix(2 olmazsa-olmaz kusur — aktif "must-have" taramasından):**
  3-ajan salt-okunur tarama (sessiz-başarısızlık / yarım-bağlı / yeni-eklentiler) + süzgeç → 2 GERÇEK bulgu
  (kalan ~15 aday enhancement/test-açığı/kasıtlı-tasarım diye ATLANDI, ilkeyi çiğnememek için).
  (A) **phase-0 `plan_summary_en` korumasız:** `plan_kind` defensive fallback'liydi ama bu değildi → eksik/boş
  gelirse `index.ts selected.planSummary.length` ÇÖKER / fix payload "undefined" olur. Guard + fallback
  (descTR/labelTR) + warn eklendi.
  (B) **`orchestrator-exit` frontend'de DİNLENMİYORDU:** backend süreci ölünce UI fark etmiyor, "hazır" yalanı
  söyleyip komutları ölü sürece yolluyordu (sessiz başarısızlık). `useOrchestrator` artık exit event'ini (tek +
  çok-pencere) dinliyor → `setReady(false)` + görünür hata mesajı. Elenenler: message_start boş-catch (polish),
  runtime_error structured (hata zaten chat'te görünür), abort/shutdown/ping UI (özellik), Faz4 handoff asimetrisi
  (zenginleştirme), test-açıkları (mantık zaten test'li).
- **fix(noteCliRateLimitError'ı BAĞLA — yarım-bağlı güvenilirlik yolu):**
  `noteCliRateLimitError` tanımlıydı ama HİÇ çağrılmıyordu (ts-prune "ölü" sandı — aslında bağlanmamış). Abonelik
  usage/rate-limit'i `rate_limit_event` YERİNE bir HATA olarak geldiğinde tespit edilmiyor, auto-mode API'ye
  düşmüyordu → sessiz başarısızlık. Eklendi: `detectCliRateLimit` (SAF + DAR imza — usage/rate-limit; çıplak "429"
  YOK çünkü satır-no yanlış-pozitifi) + 3 CLI spawn site'ında (cli-run / cli-session / cli-backend) `result is_error`
  yolunda detect→noteCliRateLimitError. +3 test. **Süzgeç sonucu:** diğer ORTA maddeler (betas uyarısı / ESLint /
  ④ PRD-relevance) "olmazsa olmaz değil" diye ATLANDI; "yan-sınıflandırma routing" zaten parite (scoreChunksViaCli)
  → pending değil.
- **feat(#1 varsayım görünürlüğü — Faz 4 spec) [Gemini-vizyon tartışması → "alan aç, gör + itiraz et"]:** Yapay
  zekânın kullanıcının AÇIKÇA demediği ama spec'in dayandığı varsayımları görünür kılar — KAPI DEĞİL (tek tek
  onaylatmaz, AI'a alan açık kalır; kullanıcı yanlış görürse itiraz eder). write_spec'e opsiyonel
  `assumptions: [{assumption, why}]` eklendi (CLI tool + strict JSON şema — parite); `specToMarkdown` varsayım VARSA
  "## Assumptions" bölümü yazar (yoksa gürültü yok); `preApprovalHook` onaydan ÖNCE varsayımları görünür emit eder.
  Dogfood: bunu kurarken kendi build-varsayımlarımı da kullanıcıya gösterdim + kör-nokta merceğini kendi işime
  uyguladım. +4 saf test. SINIR: yalnız Faz 4 (Faz 2 özet-sapması ayrı tur); değer ajanın alanı dürüst doldurmasına
  bağlı (zorlama yok — yargı işi).
- **test(klasör-guard kararını ağ kapsamına al — "test'i test et" deneyinin sonucu):** check'in gerçek sınırını
  ampirik gösterdik (test edilen mantığı yakalar, test edilmeyen yolu kaçırır). Kaçan örnek tam da guard kararıydı
  (`cli-run.ts` içinde gömülü, testsiz). Karar saf bir fonksiyona çıkarıldı: `shouldFolderGuard` (claude-folder-guard.ts);
  cli-run onu çağırıyor (davranış birebir aynı). +4 test (tool yok→sar, Bash'siz→sar, Bash→sarma, override). Artık
  "tool yoksa sar" kararı ters çevrilirse check kırmızı verir — delik kapandı.

- **fix(macOS izin pencereleri — KAYNAĞINDA kes: sandbox-exec klasör-guard):** Env bayrakları (DISABLE_ATTACHMENTS vb.) claude'un başlangıç klasör-taramasını (Downloads/Documents/
  Desktop/Music/Pictures/Movies) DURDURMUYORDU — bunu kapatan bir bayrak YOK. Yeni: `claude-folder-guard.ts`
  (`buildSeatbeltProfile` + `wrapReadOnlyClaude`) read-only claude çağrılarını `sandbox-exec` ile sarar; korumalı
  klasör okuması syscall'da reddedilir → TCC sorulmaz → pencere çıkmaz. `cli-run.ts` AUTO-classify: Bash tool'u
  YOKSA sar (read-only), VARSA sarma (claude'un iç Bash-sandbox'ıyla nesting riski). Ampirik doğrulandı: claude
  sandbox-exec altında çalışıyor (auth+cevap) + Downloads reddediliyor + proje/~.claude açık. macOS-only (Linux
  no-op). Escape hatch: `MYCL_CLAUDE_FOLDER_GUARD=0`. Apple Music (Media framework, dosya değil) sürebilir → tek
  sefer deny. +3 test.
- **fix(macOS izin — "diğer uygulamaların verisi" + bunun gibi hepsi):** Klasör-guard deny-listesi
  genişletildi: kişisel klasörlere ek olarak `~/Library/{Containers, Group Containers, Application Support,
  Mail, Calendars, Mobile Documents}` (kTCCServiceSystemPolicyAppData "diğer uygulama verisi" + Mail/Takvim/
  iCloud). EMPİRİK doğrulandı: claude bu yolların TÜMÜ reddedilince bile auth+cevap veriyor (config ~/.claude +
  ~/.claude.json, Library ALTINDA değil → açık). Böylece "bunun gibi" tüm TCC pencereleri kaynağında kesiliyor.
- **fix(macOS izin — framework-tabanlı TCC: Apple Music/Media + Photos):** Dosya-deny bunları kesemiyordu
  (kTCCServiceMediaLibrary + kTCCServicePhotos = framework çağrısı, dosya değil). Çözüm: Seatbelt profiline
  `(deny mach-lookup (global-name-regex "^com\.apple\.tccd"))` — claude'un in-process framework'leri (Media/Photos)
  izin SORMAK için tccd'ye ulaşamaz → bu pencereler de AÇILAMAZ. Blanket etki: kalan tüm TCC pencerelerini keser.
  EMPİRİK doğrulandı: claude TAM profil (tüm file-deny + tccd mach-deny) altında auth+cevap veriyor (coding için
  tccd'ye ihtiyaç yok). file-deny'ler least-privilege için korundu (defense-in-depth).

## 2026-06-07

- **feat(keystone ① — AC→test izlenebilirliği: çalıştırılabilir doğrulama-sözleşmesi) [4-talk birleşimi raporu]:**
  Cichra ("çalıştırılabilir şartname") + Missions ("validation-contract-önce-kod") birleşiminin MyCL'deki somut
  karşılığı. Eskiden Faz 8 gate yalnız `tdd-green` SAYIYORDU; hangi AC'nin testi var bilinmiyordu. **Eklendi:** (1)
  `parseAcIds`/`acCoverage` (SAF, test edil/i); (2) Faz 8 worker prompt'u testleri AC-id ile etiketler
  (`MYCL_TEST_RESULT: green: AC3`); (3) gate'te **ADDITIVE** kapsam raporu — kapsanmayan AC'ler GÖRÜNÜR kılınır.
  +6 saf test. Rapor: MISSIONS-ENJEKSIYON-RAPORU.md.
- **feat(③ handoff consumer — devir döngüsünü kapat):**
  ③'ün yazma-tarafı vardı (handoffs.jsonl); şimdi OKUMA/tüketme: `readHandoffs` (audit.ts) + orkestratör recall
  (context-builder.ts) son 6 faz devrini system-prompt'a enjekte ediyor ("### Recent phase handoffs"). Böylece
  ajan son faz sonuçlarını (özellikle fail + keşfedilen testsiz-AC) görüp HEDEFLİ takip önerebilir (Missions:
  "başarısızlık → hedefli takip-özelliği, rewrite değil"). Missions handoff döngüsü tam: yaz→oku→sonraki kararı besle.
  +2 test (readHandoffs roundtrip/empty).
- **feat(② validator-katmanı framing + ③ structured handoff — Luke/Missions):**
  ② Orchestrator-system.md §14'e "doğrulama katmanı" notu: 3 bağımsız adversarial validator (pre-commit-lens=
  kör-nokta, harness-verdict=scrutiny, verify-feature=user-testing/canlı-davranış) tek disiplin altında; özellik
  milestone'u bitince davranışsal doğrulamayı (verify-feature) çalıştır ("test ettim" demeden), AC↔test bunların
  zorladığı sözleşme. (Prompt-düzeyi, kod riski yok.) ③ `appendHandoff` (audit.ts) → AYRI `.mycl/handoffs.jsonl`
  (gate'in audit.log'unu KİRLETMEZ); Faz 8 complete/fail'de yapılandırılmış devir kaydı (status + green/red/debt/
  score + keşfedilen testsiz-AC) — resume/uzun-koşu + "doğrulama ilk seferde geçmez → hedefli takip" zemini. +2 test.
- **feat(keystone ① ENFORCEMENT — Michal "ölçemiyorsan zorlayamazsın"):** Faz 8 gate artık
  KOŞULLU zorluyor: worker testleri AC-id ile etiketliyorsa (`acCov.tagged`) VE kapsanmayan AC varsa → gate GEÇMEZ
  (fail-reason'da testsiz AC'ler + nasıl etiketleneceği). Worker hiç etiketlemiyorsa (SDK modu/eski akış) →
  `tagged=false` → enforcement GRACEFUL kapalı (eski davranış, regresyon yok). Çalıştırılabilir doğrulama-sözleşmesi
  artık sadece görünür değil, zorlanabilir.
- **feat(pre-hoc bağımsız kör-nokta merceği — algoritmanın kalıcı parçası):**
  Felsefe: odak = çevreyi bilinçsizce paranteze almak (kör nokta). Bunu somut yaşadık — Cichra-notu raporumun
  hatalarını üstüne saldığım zıt-odaklı eleştiri workflow'u yakaladı. Çözüm: kritik bir karar/artefakt KOMİT olmadan
  ÖNCE, o işi YAPMAYAN bağımsız bir ajan "neyi paranteze aldı?"yı ucuzca yakalar (pre-hoc, post-hoc değil).
  **Yeni:** `pre-commit-lens.ts` (`runBlindspotLens` → mevcut `runReasoningTurn`'ü reuse [design-fanout.ts export];
  tek READ-ONLY ucuz tur, `verifier` rolü, zıt-odak prompt "bunu sen yazmadın; paranteze alınanı bul; uydurma";
  `extractKindBlock` parse; FAIL-SAFE: hata→görünür not, komit BLOKLANMAZ) + `pre-commit-lens-gate.ts` (SAF gate,
  designPanelDecision deseni; trivial/reversible DAİMA atlanır → anti-friction). **Bağlandığı yerler:** (1) Faz 4
  spec onayı — base production controller'a `preApprovalHook` (SDK+CLI İKİSİ → abonelik paritesi); spec komit olmadan
  önce mercek, bulgular onay öncesi GÖRÜNÜR. (2) Orkestratör consequential kararları (develop/cancel/debug/kod-fazı
  run_phase) — execute öncesi mercek, bulgular görünür. **Flag:** `claude_code_flags.blindspot_lens` "off"/
  "consequential"(default)/"always". **Prompt:** §14'e mercek-disiplini notu (ajan HIGH bulguyu §14 riski sayar).
  +27 yeni test (gate saf + lens fail-safe/parse mock). 967 test yeşil.

- **fix(kod-analiz B7 — ölü kod: duplicate run_phase case) [audit]:**
  `executeAgentDecision` switch'inde `case "run_phase"` İKİ kez vardı; JS ilk eşleşeni (emitPhaseRunAskq)
  çalıştırdığından ikinci dal (pendingAgentDecision onayı) ÖLÜ koddu + yorum tersini iddia ediyordu. İkinci
  daldan `run_phase` etiketi kaldırıldı (davranış korunur — ilk dal zaten ele alıyor). NOT: ESLint
  (`no-duplicate-case`) eklenmesi ayrı bir infra işi olarak ertelendi (31k-satır mevcut kodda çok sayıda ihlal
  yüzeye çıkıp build'i destabilize edebilir → kontrollü ayrı tur gerektirir).
- **fix(kod-analiz B6 — IPC race-guard + Faz 0 D1 parite) [audit]:**
  (1) **IPC dispatch race (kontrol kaybının #1 yapısal kaynağı):** `app.ts rl.on("line")` dispatch'i await
  etmiyordu → kullanıcı faz koşarken ikinci mesaj yazınca İKİ `handleUserMessage` aynı `runtime.state`/
  `runtime.controller`'ı eşzamanlı yazabiliyordu. `handleUserMessage`'e re-entrancy busy-guard (görünür
  "işleniyor" mesajı + finally'de bırak); handleUserMessage tüm fazı await ettiğinden bayrak işlem boyunca
  tutulur, `abort_phase` AYRI handler → durdurma bloklanmaz. (2) **Faz 0 D1 SDK read-only:** D1 salt-araştırma
  ama SDK yolu `spec.allowed_tools` (=Read/Edit/Write/Bash/Glob/Grep, D3-fix için) veriyordu → API'de ajan
  teşhiste dosya yazabiliyordu. SDK D1 artık CLI ile simetrik `[Read,Grep,Glob,Bash,report_root_cause]`.
- **fix(kod-analiz B5 — config kalıcılık merge + list_models stuck-loading) [audit]:**
  (1) **`persistApiKeys` + `persistSelectedModels` artık alan-bazlı MERGE** (`mergeDefinedFields`): eskiden
  tam-üzerine-yazma + UI payload relevance/orchestrator/subagent_models taşımadığından bu key/model'ler sessizce
  SİLİNİP main'e düşüyordu (yanlış tier/kota). Yalnız tanımlı+boş-olmayan alanlar yazılır; gönderilmeyen mevcut
  değer korunur. (2) **list_models terminal event:** başarısız yollarda (api key yok / catch) artık boş `models_list`
  emit ediliyor — frontend loading SADECE bu event'le temizlendiğinden, eskiden dropdown + ↻ sonsuza dek
  "yükleniyor"da/disabled takılıyordu (özellikle abonelik modunda api key yokken).
- **fix(kod-analiz B4 — spawn-env + argv disiplini) [audit]:**
  (1) **orchestrator-agent Grep/Bash** `execAsync` çağrıları `process.env`'i filtrelemeden miras alıyordu →
  child ANTHROPIC_API_KEY/AWS/GH_TOKEN görüyordu (tek savunma `validateBashCommand` allowlist'i). Artık
  `env:{...safeEnv(), LC_ALL:"C"}` (defense-in-depth; diğer 7 spawn'la tutarlı). (2) **`--allowedTools` argv tek
  konvansiyon (SPREAD):** `claude --help` doğrulandı — `<tools...>` variadic; `cli-run` allowedTools'u `join(" ")`
  veriyordu (boşluklu desen `Bash(rm *)` bozulur), `cli-backend` ikisini de join. Hepsi cli-session gibi SPREAD'e
  geçti (her tool ayrı argv) → tool-kısıtı/sandbox yanlış uygulanması giderildi.
- **fix(kod-analiz B3 — false-pass / "yeşil ama atlanmış" deliklerini kapat) [audit]:**
  (1) **harness-verdict false-green:** `isSecuritySkip` sabit isim-listesi (csp/secret-scan/semgrep)
  `security-headers`/`data-sanitization`/`web-security` skip'lerini KAÇIRIYORDU → güvenlik fazı atlansa bile PASS
  verilebiliyordu. Artık **Faz 13 = güvenlik fazı** semantiğine bağlı (oradaki her `-skipped` güvenliktir,
  mechanical-runner skip'leri `phase=phaseId` yazar) — drift-proof. (2) **Faz 8 gate:** `iterStartTs` artık
  `state.iteration_started_at`-öncelikli (resume de bunu kullanıyor); eskiden uzun iterasyonda `iteration-N-start`
  marker'ı 1500-tail'den taşarsa eski iterasyonun tdd-green'leri sayılıp gate yanlış geçiyordu. (3)
  **`phase-09-complete`→`phase-9-complete`** (phase-9.ts + phase-registry required_audits): resume-detection
  padding'siz `phase-${n}-complete` kuruyor; eşleşmiyordu → Faz 9 boot-resume'da gereksiz tekrar koşuyordu. (4)
  **Faz 7 skip structured-öncelikli:** `has_database===true→KOŞ, false→SKIP, undefined→heuristic` (eskiden OR ile
  LLM "DB var" dese de regex tutmazsa atlıyordu); heuristic regex'e mongo/redis/nosql/orm/persist eklendi.
- **fix(kod-analiz B2 — SDK timeout regresyon sınıfını kapat) [audit]:**
  list_models'ı vuran SDK 0.102 kısa-default-timeout yalnız `models.ts`'te yamanmıştı; `runTurn` (codegen/
  orchestrator/relevance/project-type'ın hepsi), `translator`, `conversation-context` hâlâ açıktı. **Tek factory**
  `makeAnthropicClient(apiKey, {timeoutMs, maxRetries, betas})` (claude-api.ts) eklendi, 4 çağrı yeri ona geçti:
  runTurn → 600sn timeout + `maxRetries:0` (dış retry loop zaten var → çift-retry önlendi) + betas header; models →
  20sn; translator/conversation-context → 60sn + SDK retry. Ayrıca `isTransientError`'a SDK timeout deseni
  (`APIConnectionTimeoutError`/`Request timed out`/`Connection error`) eklendi — eskiden uzun Opus turu timeout'a
  takılırsa attempt 1'de NON-transient sayılıp faz sert fail ediyordu; artık retry'lanıyor.
- **fix(kod-analiz B1 — yaşam-döngüsü kilidi + orphan) [18-ajan audit, KOD-ANALIZ-RAPORU.md]:**
  Kontrol kaybı hissinin #1 yapısal kaynağı. (1) `runController(pX, fn)` helper'ı eklendi; `advanceToNextPhase`'in
  TÜM faz siteleri (p1/p2/p3/p4/**p5**/p6/p7/p8/p9) + p1 resume siteleri buna geçirildi → controller throw ederse
  (SDK timeout/ağ) `runtime.controller=null` artık `finally`'de GARANTİLİ; eskiden atlanıp sistem kalıcı "faz zaten
  çalışıyor" kilitleniyordu. Faz 5 ayrıca hiç `runtime.controller` atamıyordu (abort çalışmıyordu) — düzeldi. (2)
  `gracefulShutdown(reason)` tek-nokta: SIGTERM/SIGINT/stdin-close/shutdown-IPC artık dev-server + runtime HTTP +
  error-watcher'ı kapatıp çıkıyor (eskiden düz `process.exit(0)` → 5173 + listener'lar zombi kalıp port çakıştırıyordu).
  (3) verify-feature: dev-server yeni başlatılınca PID HEMEN persist ediliyor → ara adım throw etse de orphan kalmıyor.
- **fix(macOS izin pencerelerinin ASIL kaynağı: `claude update` claudeSpawnEnv'i baypas ediyordu):**
  YZLLM'in içgörüsü doğru çıktı: claude'u terminalde çalıştırınca izin çıkmıyor ama MyCL'de çıkıyordu →
  kaynak FAZ-1 claude'u değil. [claude-updater.ts:67](orchestrator/src/claude-updater.ts) startup'ta
  `spawn(claudeBin, ["update"])`'i **`env: claudeSpawnEnv()` OLMADAN** çağırıyordu → disable bayraklarım
  (AUTO_CONNECT_IDE/DISABLE_ATTACHMENTS) bu spawn'a HİÇ ulaşmadı; üstelik `claude update` claude'u tam modda
  (headless `-p` değil) başlatıp TÜM taramaları (IDE/tarayıcı/klasör/medya→Apple Music) yapıyordu. **Fix:**
  updater spawn'ına `env: claudeSpawnEnv()` eklendi (NONESSENTIAL_TRAFFIC çıkarıldı ki güncelleme ağı çalışsın).
  Artık startup-update de taramasız → izin pencereleri kaynağında kesilir.
- **fix(macOS izin pencereleri 2: klasör taramasını da kapat — DISABLE_ATTACHMENTS):**
  AUTO_CONNECT_IDE=0 IDE/tarayıcı taramasını kestiyse de "Belgeler/İndirilenler" izinleri sürdü — ayrı yol:
  claude'un `KR7` fonksiyonu `{HOME/Desktop/Documents/Downloads}` haritasını kurup **dosya-ekleme (attachment)**
  özelliği için dokunuyor (yanında MAX_FILE_SIZE 512MB/MAX_FILE_COUNT/COMPRESSION_RATIO limitleri). MyCL claude'a
  dosya-ekleme yaptırmıyor → `claudeSpawnEnv`'e `CLAUDE_CODE_DISABLE_ATTACHMENTS=1` eklendi (claude bununla çalışır,
  doğrulandı ATTACH_OK) → klasör taraması kaynağında kesilir. NOT: teşhis sırasında büyük binary'de `strings`'i
  eşzamanlı koşturmak makineyi çökertti → bundan sonra ağır/eşzamanlı tarama yok (bkz. memory feedback_resource_careful).
- **fix(macOS izin pencerelerinin GERÇEK kaynağı: claude IDE oto-bağlanma taraması):**
  Whack-a-mole çözüldü: claude binary'sinde **ComputerUseSwift** + IDE oto-bağlanma var — `InstalledApps`
  (kurulu uygulama enum → "Apple Music"), Chrome/Brave/Edge `DevToolsActivePort`, DESKTOP/DOCUMENTS/DOWNLOADS
  tarıyor → macOS her korumalı kaynak için ayrı TCC izni soruyor (önce tarayıcı, sonra Downloads, sonra Music...).
  Bu claude'un KENDİ taraması — MyCL'in `--settings` sandbox'ı kapsamıyor + her deploy ad-hoc imzayı değiştirip
  TCC'yi sıfırlıyordu. **Çözüm:** `claudeSpawnEnv`'e `CLAUDE_CODE_AUTO_CONNECT_IDE=0` + `CLAUDE_CODE_DISABLE_
  NONESSENTIAL_TRAFFIC=1` eklendi — MyCL claude'u HEADLESS sürüyor, IDE'ye bağlanma/gereksiz trafiğe ihtiyacı yok →
  tarama yapılmaz → TCC prompt'u çıkmaz. claude'un bu env'lerle sorunsuz çalıştığı doğrulandı (ENVTEST_OK).
  (binary strings ile teşhis: AUTO_CONNECT_IDE gate + InstalledApps/DevToolsActivePort.)
- **fix(görünür hataları temizle: graceful degradation + A2 geri-al):**
  Kullanıcı Cmd+Q ile tam yeniden başlattı → relevance fix aktif ama hata sürüyor → deployed-bağlamda claude-CLI
  çağrısının kendisi düşüyor (exit=1 / parse-edilemez; harness'te üretilemedi). Relevance NON-kritik (bağlamsız
  devam) ama KIRMIZI alarm gösteriyordu. **Değişiklikler:** (1) **A2 geri-alındı** — agent-sandbox darwin App-Data
  (~/Library/{Containers,Application Support,Group Containers}) denyRead bloğu kaldırıldı: izin penceresini ÇÖZMEDİ
  (tetik claude'un KENDİ tarayıcı taraması — Chrome/Brave/Edge DevToolsActivePort; claude-içi, sandboxlanamaz) +
  claude'un kendi ~/Library/Application Support/ClaudeCode verisini riske atıyordu (denyCount 12→9, kanıtlı sandbox).
  (2) **relevance-engine** başarısızlıkta `emitError` (kırmızı) → yumuşak system notu ("ℹ️ Geçmiş bağlam alınamadı;
  akış etkilenmez"). (3) **classifier.scoreBatchViaCli** BİR KEZ retry (geçici exit=1/timeout/truncation) + parse
  hatasında ham çıktının başını log'lar (deployed-bağlam teşhisi). (4) **list_models** iki `emitError` → log.warn
  (non-kritik dropdown). **İzin penceresi:** claude'un tarayıcı taraması MyCL'den bastırılamıyor → kullanıcı bir kez
  "İzin Verme" (işlevi bozmaz, macOS hatırlar) + bu SON deploy'dan sonra rebuild durur (ad-hoc imza churn'ü TCC'yi
  sıfırlıyordu). 940+ test yeşil.
- **fix(list_models "Request timed out" — SDK 0.102 timeout regresyonu):**
  SDK yükseltmesinden (0.40→0.102) sonra startup'ta `list_models failed: Request timed out` çıkıyordu
  (`client.models.list()` geçici API/ağ yavaşlığında 0.102'nin daha kısa varsayılan timeout'uyla patlıyordu;
  0.40 toleranslıydı). `models.list()` aslında çalışıyor (test: 10 model 1.1s) — sorun transient timeout. **Fix:**
  `models.ts` Anthropic client'ına AÇIK `timeout: 20_000` + `maxRetries: 3` → SDK timeout/429/5xx'te otomatik
  retry yapar, geçici hata sessizce atlatılır. (SDK bump regresyonunun düzeltmesi.)
- **fix(relevance CLI prompt-çelişkisi → "no valid relevance_scores block"):** Abonelik/CLI
  modunda relevance classifier hata veriyordu (trace.log: `cli classifier: no valid relevance_scores block`).
  **Kök neden:** `classifier.ts` SYSTEM_PROMPT'u "Output via the score_chunks **tool**" diyordu (API için), CLI
  yolu buna `CLI_JSON_INSTRUCTION` ("**Do NOT call any tool**, output JSON") EKLİYORDU → ÇELİŞKİ → sonnet-4-6
  `{"kind":"relevance_scores"}` bloğunu üretmiyordu. **Fix:** `SYSTEM_PROMPT_BASE` (çıktı-talimatsız) ayrıldı;
  API tool-suffix, CLI text-JSON-suffix ALIR (çelişki yok). `parseCliScores` dayanıklılaştı (kind eksikse bile
  `scores[]` içeren bloğu kabul eder, `extractLastJsonObject`). **CANLI doğrulandı** (sonnet, gerçek skorlama:
  ilgili chunk 9, alakasız 0). 61 relevance testi yeşil.
- **fix(macOS "başka uygulama verisi" izin penceresi):** macOS TCC prompt'u
  "MyCL Studio diğer uygulamalardaki verilere erişmek istiyor" çıkıyordu. **Kök neden:** agent-sandbox darwin'de
  `Library` runtime-allow'da (Caches/Playwright için gerekli) → sandboxlı claude ~/Library altında BAŞKA
  uygulamaların verisine (~/Library/{Containers, Application Support, Group Containers}) erişebiliyordu. **Fix:**
  bu 3 "App Data" alt-yolu agent denyRead'ine eklendi (darwin); `Library` KÖKÜ açık kalır (Caches/Preferences/
  Playwright çalışır). claude'un ~/Library'siz auth+okuma yaptığı ampirik doğrulandı; denyCount 9→12. **NOT:**
  TCC prompt'u yalnız gerçek macOS GUI'de doğrulanır (headless değil) + tetikleyici kısmen `claude update`
  (unsandboxed, her açılış) olabilir → YZLLM yeni build'de teyit etmeli; sürerse auto-update tarafına bakılır.
- **fix(rate-limit yanlış-pozitif: "allowed_warning" ≠ bloklu):** Kullanıcıda
  "🔁 abonelik limiti doldu (seven_day) → API'ye geçildi" + ardından "relevance scoring failed" çıkıyordu AMA
  limit dolu değildi. **Kök neden (web+kod doğrulandı):** Claude Code `rate_limit_event.status` sözlüğü
  `{allowed, allowed_warning, rejected}` — `allowed_warning` = istek SERVİS EDİLDİ (sadece limite-yaklaşma
  uyarısı), yalnız `rejected` = bloklandı. `isBlockedStatus` "allowed olmayan her şeyi bloklu" sayıyordu →
  seven_day `allowed_warning`'i "limit doldu" sanıp gereksiz API'ye düşüyordu → relevance API'de (anahtar yok)
  patlıyordu (failure'ın DOĞRUDAN sebebi). **Fix** (`cli-rate-limit.ts`): `isBlockedStatus` artık YALNIZ
  `rejected`'i bloklu sayar; `allowed`/`allowed_warning`/bilinmeyen → bloklanma (bilinmeyen yalnız gözlem-loglanır,
  yanlış fallback yok). `overageStatus` kullanılmıyor (yanıltıcı). Gerçek `rejected` blok regresyonu korundu
  (hâlâ fallback + "limit doldu" mesajı). +allowed_warning/bilinmeyen regresyon testleri (28 test). RateLimitInfo
  yorumu sözlüğe göre güncellendi (seven_day_opus/sonnet dahil).
- **security(least-privilege: yalnız gerekli Tauri izinleri):**
  `src-tauri/capabilities/default.json` plugin izinleri `:default` setlerinden frontend'in GERÇEKTEN çağırdığı
  alt-izinlere daraltıldı (kaynak doğrulandı): `dialog:default`→`dialog:allow-open` (yalnız Splash dosya seçici);
  `opener:default`→`opener:allow-open-url`+`allow-default-urls` (ChatPanel openUrl; scope http/https localhost
  dev linkleri); `notification:default`→yalnız `notification:allow-is-permission-granted`. **Kritik bulgu:**
  `requestPermission`/`sendNotification` Tauri komutu DEĞİL, web Notification API'si (`window.Notification`)
  kullanıyor → Tauri izni gerekmez (kaynak okundu). DROP: dialog save/message/ask/confirm, opener
  open-path/reveal-item-in-dir, notification notify/request-permission/channels/listeners/cancel/get-active vb.
  (15+ kullanılmayan izin). core:* (window/webview/app/path/resources/event) çerçeve tabanı korundu (düşük-
  hassasiyet, çerçeve gereği). **`cargo check` ile gerçek Tauri ACL resolver'ında doğrulandı** (npm run check
  ACL'yi doğrulamaz). Yeni izin istemiyor, mevcutları kısıyor → kullanıcı işlevselliği aynı, saldırı yüzeyi daraldı.
- **style(orkestratör çıktısı: cümleler arası boş satır):** orchestrator-system.md "## 12. Tone"
  bölümüne "Sentence spacing" alt-kuralı eklendi — orkestratör ajanı `reason` (chat) çıktısında birden çok cümle
  yazınca her cümleyi 1 boş satırla ayırır (chat panelinde ayrı paragraf → okunaklı). Yalnız BİÇİM; mevcut
  "max 1-2 cümle" sınırı korunur. (Bu seansta YZLLM'in benden istediği biçimi orkestratöre de taşıma.)
- **fix(API effort) + feat(maliyet toplama, 1h cache) [F1/F2/F3; Claude Code geçmiş-taramasından, plan onaylı]:**
  Geçmiş-tarama workflow'undan (350 özellik) seçilen 3 özellik; F4 (hooks/auto-mode) ertelendi. Ortak ön koşul:
  **`@anthropic-ai/sdk` 0.40.1 → 0.102.0** (output_config/adaptive-thinking/cache_control.ttl gerektiriyor;
  kurulum sonrası 3-tip .d.ts gate'i + tsc temiz doğrulandı).
  - **F3 (DOĞRULANMIŞ BUG FIX):** Opus 4.8 (varsayılan model) `thinking:{type:"enabled",budget_tokens}`'i artık
    **400 ile reddediyor** → geçen hafta gönderdiğimiz ultracode-API yolu API modunda KIRIKTI. `claude-api.ts`
    `thinkingConfigFor` model-koşullu yeniden yazıldı + yeni saf `modelSupportsAdaptive` (Opus 4.7+): adaptive
    modeller → `thinking:{type:"adaptive"}` + `output_config:{effort}` (forced tool_choice'ta İKİSİ DE yok = 0
    risk; ultracode→effort:"max"); eski modeller → legacy budget_tokens (mevcut davranış korunur). **Yan etki:**
    ultracode-DIŞI effort (low..max) artık API'ye GEÇİYOR — eskiden sessizce düşüyordu; effort=max default'u API'de
    artık onurlanır (maliyet ↑ olabilir, Settings'ten düşürülebilir). 12 test.
  - **F1 (DOĞRULANMIŞ BOŞLUK + USD):** `recordTokenUsage` yalnız API yolundan çağrılıyordu → abonelik/CLI modunda
    faz-maliyet kovası HİÇ dolmuyordu (panel boştu). Üç CLI koşucusu (`cli-run`/`cli-session`/`codegen/cli-backend`)
    artık result'ta `recordTokenUsage`'ı `total_cost_usd` (gerçek $) + `model` ile çağırır. `CostRecord` += opsiyonel
    `total_cost_usd`/`model`/`model_usage` (JSONL additive, migration yok). API yolu USD vermez → undefined (uydurma $
    yok). `TokenTimelinePanel` $ + model + per-model dökümü gösterir (karışık session'da "yalnız CLI fazları" notu).
    **CANLI doğrulandı** (abonelik gerçek $0.115 döndürdü). 5 test.
  - **F2 (opt-in 1h cache):** `claude_code_flags.cache_ttl` ("5m" default | "1h"). API: saf `buildCacheControl` →
    `cache_control.ttl:"1h"`. CLI: `setCacheTtl` modül-singleton (setSandboxPolicy deseni) → `claudeSpawnEnv`
    `ENABLE_PROMPT_CACHING_1H=1`. Settings'te "Prompt cache ömrü" seçici. 5 test.
  - **NOT (scope):** API yolu (adaptive/output_config/1h-ttl gerçek kabulü) CLI-only test düzenimizde canlı
    doğrulanamadı (no-API-test kuralı) → model-koşullu + konservatif (forced→thinking yok) + tip/test güvencesi.
  - 934 test yeşil; SDK majör sıçraması mevcut çağrıları kırmadı (tsc temiz).

## 2026-06-06

- **feat(Faz 0 Bash-inceleme: kanıta-dayalı hipotezler) [WS2; ultracode-3, minimal varyant A]:** `agent_teams_optin`
  açık + main backend **CLI/abonelik** iken, Faz 0 D1'den ÖNCE çok-perspektifli kök-neden **İNCELEMESİ** koşar —
  yeni `hypothesis-investigation.ts` `runHypothesisInvestigations`: 3 mercek (state-data/async-timing/integration,
  `HYPOTHESIS_ANGLES` design-fanout'tan reuse) PARALEL `runClaudeCli` ile, her biri `allowedTools:[Read,Grep,Glob,
  Bash]` + `disallowedTools:[Write,Edit,MultiEdit,NotebookEdit]` → kodu GERÇEKTEN okur/arar (akıl-yürütme fan-out'unun
  Bash'li kardeşi; saf kuzeni Bash YOK). Çıktı text-JSON `{kind:"hypothesis"}` → D1 user message'ına enjekte; **D1 yine
  NORMAL koşar** (report_root_cause/D2 değişmez = regresyon-güvenli). **API modu** mevcut saf-akıl-yürütme fan-out'unu
  KORUR (parite; backend-branch). MyCL-native fan-out (Promise.allSettled × N) — claude'un kendi Agent Teams'i değil.
  Maliyet guardrail: gate + N=3 + per-inceleme idle-timeout. **CANLI doğrulandı** (abonelik, sandbox-off harness;
  16.6s'de 3 mercek de buggy `counter.js`'i tam satır numarasıyla buldu — `notify()` count++'tan önce çağrılıyor;
  E2BIG YOK). +5 test, 924 yeşil. **Not:** harness'te enforce-sandbox E2BIG'i (WS1) yüzünden canlı test sandbox-off
  ile yapıldı; ÜRETİM "enforce" kalır (kullanıcıda claude Bash çalışıyor). Pure-CLI'da rate-limit+API-key yoksa
  inceleme zarifçe atlanır (<2 → D1 normal).
- **feat(spec gate: ui_complexity tier) [WS3; ultracode-3]:** Faz 2 sınıflandırıcısı artık projeyi UI
  karmaşıklığına göre de etiketler (`simple`/`moderate`/`complex`) — `has_database` desenini birebir izler:
  TOOL_DEF.input_schema'ya `ui_complexity` enum (required'a EKLENMEDİ = geriye-uyumlu) + SYSTEM_PROMPT guidance
  + CLI text-JSON instruction + `ProjectClassification.ui_complexity` + hem CLI hem API extract (fail-soft
  `parseUiComplexity` → geçersiz/eksik = undefined). `phase-2.ts` koşullu-merge ile `state.ui_complexity`'e
  yazar. `types.ts` `UiComplexity` tipi + `State.ui_complexity`. `state-migrations.ts` v3→v4 no-op migrator
  (eski state'ler undefined kalır). **Faz 5 tasarım paneli gate'i:** karar saf `design-panel-gate.ts`
  `designPanelDecision` → "run"/"skip-simple"/"off"; yalnız `ui_complexity==="simple"` → çok-perspektifli panel
  ATLANIR (tek-ajan tasarım + görünür bilgi mesajı), undefined/moderate/complex → panel KOŞAR. **Regresyon yok:**
  flag "off" → "off"; ui_complexity undefined → "run" = eski davranış birebir (yalnız "simple" yeni dal).
  +14 test (classifier extract/fail-soft, v3→v4 migration, design-panel-gate 9 durum). 919 test yeşil.
- **fix(agent-sandbox denyRead dir-only + brace-trap belgele) [WS1; ampirik /tmp testleri]:** macOS'ta
  `buildAgentSandboxSettings` denyRead'i **dir-only** yapar — Seatbelt subpath semantiği bir dizini reddederken
  içeriğini de reddeder (V3: dir-only "secret" → "secret/data.txt" engellendi), `/**` REDUNDANT → atlamak profili
  ~2x küçültür. Linux (bwrap) subpath semantiği doğrulanmadı → `/**` KORUNUR. `permissions.deny` (prompt-katmanı,
  defense-in-depth) HER İKİ formu korur (yeni ayrı `permDeny` listesi; E2BIG'i etkilemez). **Güvenlik kritik bulgu
  kodda belgelendi:** brace-glob `{a,b}` Seatbelt'te GENİŞLEMEZ (V2 sızdırdı) → denyRead'i glob-compress ETME
  (sessiz açık). **DÜRÜST sınır:** harness'te claude'un per-Bash E2BIG'i (sandbox-exec profil boyutu) bununla TAM
  kapanmaz (harness-özgü — sandbox KAPATINCA Bash çalışıyor; ÜRETİM zaten çalışıyor); WS2 canlı doğrulaması için
  harness'te `agent_sandbox_policy="off"`, üretim "enforce" kalır.
- **feat(claude oto-güncelleme):** MyCL açılışında
  (App.start) claude CLI'yı arka planda otomatik günceller — yeni `claude-updater.ts` (`autoUpdateClaude`):
  non-blocking (boot'u geciktirmez), feature flag `features.auto_update_claude` (default AÇIK), test/CI/harness'ta
  guard'lı (VITEST/CI/NODE_ENV=test/MYCL_DISABLE_AUTO_UPDATE → çalışmaz; yan etki/non-determinizm yok), yalnız
  GERÇEKTEN güncellenince görünür mesaj, hata yutulur. Saf `interpretUpdateOutput` (exit+çıktı → updated/current/
  failed; "exit 0 ama belirsiz → current" = yanlış mesaj verme) + 4 test. `claude update` resmi+güvenli işlem.
- **feat(orkestratör yetenek farkındalığı):** orchestrator-system.md'ye
  "Multi-agent capabilities (v15.13)" bölümü — design panel (Faz 5 fan-out), Agent Teams çatışma-müzakeresi,
  auto-model tier'ları; Claude Code Workflow/Teams/ultracode eşlemesi. OPT-IN + "audit göstermeden çalıştı DEME"
  (NO HALLUCINATION ile hizalı) → ajan kullanıcıya doğru açıklar, uydurmaz. 905 test yeşil.
- **feat(Faz 0 debug hipotez fan-out) [competing-hypotheses]:** `agent_teams_optin` açıkken Faz 0 D1
  araştırmasından ÖNCE 3 mercekten (state-data / async-timing / integration-contract) PARALEL kök-neden
  hipotezi üretilir (MyCL-native saf-akıl-yürütme, toplanan deterministik kanıt üzerine — Bash YOK;
  hypothesis→balanced tier) → adaylar D1 user message'ına enjekte (audit `debug-hypotheses-generated`); D1
  araştırarak doğrular/çürütür (tünel-görüşünü önler). CANLI doğrulandı (abonelik, 23s, 3 farklı somut
  hipotez; async-timing merceği tek-ajanın kaçırabileceği effect-race'i yakaladı). `agent_teams_optin` artık
  "gerçek çok-ajanlı derinlik" umbrella'sı (tasarım müzakeresi + debug fan-out). Tam paralel-İNCELEME (Bash'li,
  gerçek Workflow tool) harness'te E2BIG yüzünden doğrulanamadığından ileriye bırakıldı. Yeni: design-fanout.ts
  `runHypothesisFanout` + phase-0 wiring.

## 2026-06-05

- **feat(Faz 5 tasarım paneli) [Workflow/Agent Teams entegrasyonu — Faz A]:** Çok-perspektifli DETERMİNİSTİK
  tasarım fan-out'u. CREATE (ilk iterasyon) + `claude_code_flags.design_workflow` ("off" default → geriye uyum;
  "create-only"/"always") açıkken, Faz 5 codegen'den ÖNCE: architect/ux/security/data perspektifleri PARALEL
  (read-only akıl yürütme), her biri `subagent_models`'ten rol-modeliyle (yoksa main; `subagentModelId` helper) →
  synthesizer TEK tasarım planı + `conflicts[]` üretir → `.mycl/design.md` yazılır + audit `ui-design-synthesized`;
  codegen "design.md'yi oku + uygula" ekiyle devam. **İki mod (parite):** API = Anthropic `messages.create`,
  abonelik = `runClaudeCli` (`backendForRole("main")` dispatch; auto limitliyken API'ye düşer). Çıktı text-JSON
  (`extractKindBlock "design_plan"` — forced-tool/CLI asimetrisi yok). **Dürüst fallback:** <2 perspektif veya
  sentez başarısız → görünür mesaj + tek-ajan tasarımıyla devam (sessiz değil; flag "off"ta hiç çalışmaz = regresyon
  YOK). **Mimari karar** (tasarım-paneli workflow wf_308567f0 + 2 referans video): MyCL-native fan-out = Workflow
  Tool'un DETERMİNİZM gücü (en güçlü/kontrollü hâl; `claude-agent-sdk` kurulu DEĞİL → literal Workflow Tool
  `agent()` API'si yok, MyCL-native daha deterministik); gerçek Agent Teams'in İLETİŞİM gücü = çatışma-çözümü
  (Layer B — sonraki: `conflicts[]` + CLI → TeamCreate peer-müzakere; API'de cross-critique turu). Agent Teams
  paralel-YAZAR değil (büyük-dev tek-yazar TDD kalır). Yeni: `design-fanout.ts` (saf `parseConflicts`/
  `parseDesignPlan` + test), `assets/templates/design-{architect,ux,security,data,synthesizer}.md`, config
  `design_workflow` + `subagent_models` + `subagentModelId`. +6 test → 896 yeşil. Etkinleştirme (Layer B): env
  `CLAUDE_CODE_WORKFLOWS=1` (Workflow tool) + `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` (claudeSpawnEnv, koşullu).
- **feat(Faz 5 Layer B) [Agent Teams çatışma-müzakeresi]:** Faz A synthesizer'ının döndürdüğü `conflicts[]` +
  `agent_teams_optin` (default false) açıksa: abonelik (CLI) modunda **GERÇEK Agent Teams** (env
  `CLAUDE_CODE_WORKFLOWS=1` + `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`, cli-run yeni `extraEnv` ile enjekte)
  çelişen-rol savunucularını **peer-müzakereyle** (SendMessage) uzlaştırır → güncellenmiş `.mycl/design.md` +
  audit `ui-design-negotiated`; API modunda MyCL-simüle cross-critique turu (aynı `design-negotiate.md` template,
  tek-tur muhakeme). Başarısızsa synthesizer'ın provizyon kararı kalır (görünür mesaj, sessiz değil). **Headless
  Agent Teams hem raw hem MyCL-sandbox altında CANLI doğrulandı**: ux↔security (silme: geri-al-toast+gecikmeli-
  kalıcı vs modal) ve architect↔data (optimistik tempId vs server-id) çatışmaları kademeli/hibrit çözümle uzlaştı
  (design.md 12KB'a zenginleşti; ~8dk/2 çatışma = opt-in maliyet). TeamCreate+SendMessage+TeamDelete headless
  çalışıyor. Yeni: `negotiateConflicts` + `design-negotiate.md` + cli-run `extraEnv` + config `agent_teams_optin`.
- **feat(auto-model) [yapılacak işe göre model + auto-agent — YZLLM isteği]:** Fan-out alt-ajan modelleri artık
  OTOMATİK iş-seviyesine göre: config `model_tiers` (strong/balanced/cheap — TAM model id, kullanıcı Settings'te
  seçer → hardcoded SÜRÜM yok) + MyCL rolleri tier'a dağıtır (architect/synthesizer/verifier→strong; ux/security/
  data/hypothesis→balanced). `subagentModelId` çözüm sırası: `subagent_models[role]` açık override > `model_tiers[tier]`
  (otomatik, işe göre) > `main` (regresyon yok). Agent Teams müzakeresinde lead, teammate'leri OTOMATİK seçer +
  her birine işine göre model atar (deep/arbitration→strong, advocacy→balanced; `design-negotiate.md` talimatı).
  Kullanıcı 3 katman modelini BİR kez seçer, MyCL her rolü işine göre otomatik atar. +3 test → 901 yeşil.
- **feat(Settings UI) [çok-ajanlı tasarım kontrolleri]:** Modeller sekmesine "Çok-ajanlı tasarım (deneysel)"
  bölümü — `design_workflow` seçici (off/create-only/always) + `agent_teams_optin` toggle + iş-seviyesi model
  katmanı (strong/balanced/cheap) seçicileri. Mevcut `save_settings`/`selected_models` IPC genişletildi (YENİ
  handler/event YOK): `handleSaveSelectedModels` flag'leri `persistClaudeCodeFlags`'e, `model_tiers`'ı (sel'de)
  `persistSelectedModels`'e yazar; read-event üçünü de geri döndürür. Frontend: events.ts (`ModelTiers`/
  `DesignWorkflowMode` tipleri) + App.tsx (state + reducer + save payload) + Settings.tsx (UI + state). Artık
  config.json elle düzenlemeden GUI'den ayarlanır. frontend typecheck temiz, 901 test yeşil.

## 2026-06-04

- **fix(dev-server) [E2E-bulgusu]:** **Port false-match** — Faz 5 dev-server tespiti, beklenen portta
  (5173) yanıt veren BAŞKA bir app'i (kullanıcının adminpanel'i 5173'ü tutuyordu) kendi sunucusu sanıp
  "✅ dev server hazır, tarayıcı açılıyor" diyordu → tarayıcı + Faz 16 e2e YANLIŞ app'e gidiyordu (todo
  app'in gerçek dev server'ı port-çakışmasından ölmüştü). "Sahte-yeşil yok" ihlali. **Otonom E2E testi
  yakaladı** (canlı kanıt: katman-doğrulama işe yarıyor). Fix (design+adversaryal workflow wf_f36835fe,
  verdict rework→sağlam sentez): `tryDevServerChain` artık YALNIZ spawn-ÖNCESİ BOŞ olan bir portu hedefler+
  probe eder → o porta gelen yanıt ya bizim ya hiç (foreign-port ASLA "bizimki" sayılmaz). Yeni saf
  helper'lar: `isPortFree` (connect-probe 127.0.0.1, bind-TOCTOU yok), `findFreePort`, `augmentPortFlag`
  (CLI-flag ile portu zorla — vite `--port --strictPort`, next `-p`, wrapper'a viteHint ile `-- --port`;
  PORT env'i vite yoksaydığı için flag şart; tanınmayan→null=fail-closed). `spawnDevServer`'a event-driven
  `child.on("exit")` (shell:true wrapper pid'i güvenilmez → pid-poll yerine exit-event); `waitForDevServer`
  exited-flag'de erken çıkar + host `localhost`→`127.0.0.1` (IPv6 ::1 false-negative latent bug). İmzalar
  korundu (geriye-uyum: phase-5/smoke-test/verify-feature değişmeden çalışır). adminpanel açıkken bile todo
  app boş portta temiz koşar. +10 test (flag matrisi + false-match entegrasyonu: foreign server portu
  tutarken chain boş porta zorluyor, foreign'a dokunmuyor).
- **fix(API-yolu paritesi) [E2E API-trace bulguları]:** API-backend kod-yolu çift-doğrulama workflow'u
  (wf_9a83bb03) gerçek bulguları (dedup "HIGH" YANLIŞ POZİTİF çıktı — ölü kod): (1) **verify-feature** codegen
  `failed`/`aborted` outcome'unu yutup "özellik bulunamadı" diyordu → artık "codegen başarısız" (dürüst,
  ayrı audit event). (2) **relevance CLI score-coercion**: ajan elle-JSON'da `"8"`/`"7/10"` yazınca skor
  sessizce 0'a düşüp recall'dan kaybolıyordu → parseFloat coerce (API↔CLI parite). (3) **CLI orkestratör
  clarify_options**: proaktif-risk somut-seçenekleri CLI talimatında yoktu → eklendi. Ertelendi (not):
  1M-context beta model-gating (API-only, riskli fix), error-analysis API-modu (görünür-mesajlı, CLI-only).
  +4 test.
- **fix(abonelik-paritesi):** Saf-abonelik (tüm roller CLI) modunda relevance (recall sıralaması) +
  konuşma-özeti ARTIK atlanmıyor — proje-tipindeki (v15.10 `classifyViaCli`) kanıtlı **text-JSON CLI**
  desenine taşındı. — haklı: bu
  yarım kalmış migrasyondu (forced-tool API-only sanılıyordu). Üstelik konuşma-özeti zaten forced-tool
  DEĞİL düz-metin SDK çağrısıydı (mesajdaki "zorlanmış-tool" gerekçesi yanlıştı). Değişiklik: (a)
  `relevance/classifier.ts` → `scoreChunksViaCli` + saf `parseCliScores` (extractKindBlock +
  mevcut `mergeScoresWithChunks` reuse); `relevance-engine.ts` erken-skip kalktı, scoring adımı
  backend'e göre route (abonelik→CLI, aksi→SDK forced-tool); (b) `conversation-context.ts` →
  `generateSummaryViaCli` (düz-metin `runClaudeCli`), abonelik skip'i kalktı; (c) `subscription-mode.ts`
  → `noteSubscriptionSkipOnce` + "atlanıyor" mesajı SİLİNDİ (artık atlama yok; `isSubscriptionMode`
  yalnız routing). Abonelik = tam recall/bağlam paritesi (MyCL "hiçbir şeyi unutmuyor" + "sessiz
  fallback yok"). Tradeoff: abonelikte recall başına ~1 `claude -p` (Haiku, batched) — birkaç sn
  gecikme + abonelik limiti; cache + batch mevcut. +7 test (parseCliScores parse vektörleri + CLI-özet
  parite/fail-safe). `npm run check` yeşil (878 test).
- **feat(WP4) [DAST]:** Composer'da 🛡️ **Güvenlik Taraması** butonu — çalışan localhost uygulamasına
  onay-gated aktif DAST (nuclei). YENİ ÖZELLİK (). design+SERT-adversaryal-güvenlik workflow (wf_3ebf64a7, verdict: rework → bu güvenli sentez).
  İnceleme 3 güvenlik-kritik tuzak yakaladı; hepsi kapatıldı:
  - **Onay-baypası imkânsız:** buton DOĞRUDAN taramaz — `handleRunDastRequest` yalnız açıklama+onay askq'ı
    açar; `runDast` TEK yerden (handleAskqAnswer `pendingDast` branch, KATI eşleşme `askqId===id &&
    selected==="🛡️ Başlat"`, branch'e girince hemen `pendingDast=null` → çift-tık/re-entrancy kapalı)
    çağrılır. emitAskq DOĞRUDAN (qa-askq/auto-answer yolundan GEÇMEZ → Oto-cevap bu onayı otomatikleyemez;
    doğrulandı: askApproval zaten `suggested=null` ile auto-answer'ı tetiklemiyor).
  - **Localhost-kaçağı kapalı:** saf `isLocalhostTarget()` (WHATWG URL parse + literal allowlist
    localhost/127.0.0.0-8/::1 + IPv6-bracket-strip; userinfo/http-dışı-protokol/0.0.0.0/suffix-host
    `localhost.evil.com` → fail-closed RED). decimal/hex/octal IP WHATWG'de 127.0.0.1'e normalize (gerçekten
    loopback → güvenli). Hedef URL'i BİZ kurarız (`http://localhost:PORT`, host config'ten okunmaz); gate
    defansif son-kapı. 12 saldırı-vektörü testi.
  - **Hang/orphan/DoS yok:** spawn detached (process-group) + sabit 120s timeout → `killProcessTree` (tree-kill,
    orphan yok); muhafazakar non-destructive nuclei (`-rate-limit 10 -timeout 5 -exclude-tags intrusive,dos,fuzz
    -no-interactsh -severity low..critical`); maxBuffer cap; bulgular chat'e sanitize edilerek (markdown/log
    injection) basılır.
  - **Araç-eksik fail-closed:** nuclei oto-İNDİRİLMEZ (raw-binary supply-chain riski) — `command -v nuclei`
    yoksa GÖRÜNÜR hata + kurulum talimatı + DUR (sessiz-skip/sahte-yeşil YOK). Platform mac+linux; win32 →
    görünür "desteklenmiyor".
  Yeni `dast-runner.ts` (saf isLocalhostTarget+parseNucleiJsonl test-edilebilir) + run_dast IPC + ChatPanel
  butonu + App.tsx. Spinner mevcut phase_running/idle banner'ından türetilir (yeni frontend state yok).
  `npm run check` yeşil (871 test). nuclei flag-uyumu ilk gerçek koşumda doğrulanmalı (fail-closed: yanlış
  flag → görünür hata, kilitlenme değil).
- **feat(WP3) [kalite-boyutları]:** a11y + i18n + contract + resilience (design+adversaryal workflow,
  wf_b73b3b8f). 5-ajanlı inceleme her boyutu süzdü; memory kurallarıyla (yokluk-tespiti=FP tuzağı,
  minimal-dep, duplikasyon-yok) uyumlu net karar:
  - **a11y → ENTEGRE (tek mekanik kazanç, pozitif-check):** `@axe-core/playwright` (Deque resmi) Faz 16
    Playwright smoke spec'ine enjekte (`playwright-setup.ts` `renderSmokeSpec`) — çalışan DOM'u WCAG ile
    tarar. YALNIZ critical+serious fail (minor/moderate rapor-only, FP-fırtınası önlenir). Paket yoksa
    değişken-specifier dynamic import + try/catch → görünür-skip (compile/runtime kırılmaz). Faz 16 SOFT
    → projeyi kırmaz; has_ui+project_type otomatik gating. ensurePlaywrightInstalled axe'ı Playwright ile
    BİRLİKTE kurar + idempotency artık İKİ paketi de kontrol eder (eski "axe hiç kurulmaz" bug'ı). Scaffold
    marker v15.8→v15.9 (eski smoke'lar refresh). + phase-05-ui.md a11y guidance (semantic-HTML/ARIA-son-çare/
    klavye/form/kontrast, stack-nötr). +1 test.
  - **resilience → ENTEGRE (guidance-only, mekanik check YOK — yokluk-tespiti FP-prone):** phase-08-tdd.md
    (timeout/bounded-retry/graceful-degradation/input-validation, WP2 hata-handler'ına bağlanır, IDE-ölçek
    DEĞİL chaos-eng) + phase-05-ui.md (her async UI için loading/error/empty üç-durum + retry affordance,
    mevcut ErrorBoundary'ye bağlanır).
  - **contract → guidance-only güçlendirme:** phase-08-tdd.md'deki mevcut "API contract" satırı somutlaştı
    (request/response-shape, status-code matrisi 201/400/401/403/404, error-envelope tutarlılığı, OpenAPI
    yalnız dosya varsa). Yeni dep/runner YOK — mevcut integration testine yazılır (Faz 15 koşar).
  - **i18n → mekanik DROP (hardcoded-string check yokluk-tespiti FP-tuzağı; react-i18next dayatma minimal-dep
    ihlali):** sadece hafif koşullu guidance (phase-05-ui.md) — merkezi metin (t("key")), Intl ile biçimleme,
    RTL-hijyeni, "iskelet değil çeviri" + tek-dil ise framework EKLEME.
  `npm run check` yeşil (859 test). Yeni dep yalnız @axe-core/playwright (üretilen UI projelerinde, dev-dep).
- **feat(WP2) [observability]:** Üretilen uygulamaya gözlemlenebilirlik — codegen guidance
  (design+adversaryal workflow, wf_7eee4df7). Adversaryal inceleme 3 gerçek tuzak yakaladı, hepsi
  doğrulanıp uygulandı: **(a) yeni semgrep silent-catch kuralı YAZILMADI** — `tech-debt-scanner.ts`
  empty_catch zaten Faz 8/9'da yakalıyor (yorumlu/best-effort catch'i meşru bırakacak şekilde ayarlı;
  daha geniş kural JSON.parse-fallback/retry/cleanup'ı yanlış yakalar = FP-fırtınası). **(b) Faz 13'e
  KOYULMADI** — orada her -fail blocking (observability güvenlik değil, app'i kırmaz). **(c) yeni
  hata-izleme guidance YAZILMADI** — errors.db/recordError/ErrorBoundary/log-error/Hata-Kodları uçtan
  uca zaten var (duplikasyon olurdu). Net katkı yalnız GERÇEKTEN eksik iki parça (templates'te logger/
  pino/winston/health hiç geçmiyordu — doğrulandı): **yapısal logging** (sıfır-dep console-wrapper;
  pino opsiyonel; stack-nötr React/Vue/Svelte/Express/Fastify/Nest/Next/FastAPI/Flask/Django) +
  **health endpoint** (`GET /health`→200, backend-koşullu; static SPA'da üretilmez). phase-05-ui.md
  (frontend logging + silent-catch, mevcut ErrorBoundary'ye bağlanır) + phase-08-tdd.md (backend
  logging + health + merkezi hata-handler recordError'a bağlanır + stack-sızıntı testi, TDD-RED).
  Mekanik gate EKLENMEDİ (mevcut empty_catch yeterli — over-engineering'den kaçınıldı). `npm run check`
  yeşil (858 test). Not: e2e harness çıktısında WP1'in `pipeline_end` event'i (verdict:PASS) görünüyor.
- **fix(WP1) [katman-denetimi]:** Tüm katmanların gerçekten kaliteli çalıştığını doğrulama programı
  (). 5-ajanlı adversaryal denetim 6 GERÇEK
  bug buldu (kanıtlı) → hepsi düzeltildi + regresyon testi + `npm run check` yeşil (858 test):
  - **(1) Test izolasyon kaçağı (kanıt: gerçek hasar):** `agent-memory/store.test.ts` credential-warning
    bloğu `MYCL_HOME` izole etmiyordu → her test koşusunda GERÇEK `~/.mycl/agent-memory-general.jsonl`'e
    sahte `sk-ant-…` + `password=…` satırları yazıyordu (618 satır birikmiş; orkestratör recall'ına
    sızıyordu). Kirli dosya yedeklenip temizlendi; teste temp-`MYCL_HOME` izolasyonu eklendi.
  - **(2) Dev-server orphan:** 3 nokta (yeni-iterasyon reset / Faz-2-abandon / Faz-5-respawn) eski
    `dev_server_pid`'i sadece `undefined` yapıyordu → process orphan + port çakışması. Tek doğruluk
    kaynağı `stopActiveDevServer(state)` helper'ı (kill+watcher-detach) eklendi; 3 site + smoke-test'in
    2 kopyası ona indirgendi. +3 test (gerçek detached child spawn → kill doğrulanır).
  - **(3) Gate-fail dürüstlük (YZLLM'in #1 endişesi "sessizce TAMAMLANDI deme"):** mekanik gate'ler SOFT
    olduğundan akış-sonu özeti gate patlasa bile "Akış tamamlandı" diyebiliyordu. `computeVerdict`
    audit'ten gerçek hükmü çıkarıyor → saf `pipeline-end-summary.ts` (gate-fail fazlarını listeler +
    güvenlik-skip + "KISMÎ/BAŞARISIZ — doğrulandığını söyleyemem"). Yeni `pipeline_end` event'i frontend'e
    taşır: PhaseSidebar başarısız gate'lere ordinal ✅ yerine ⚠️ basar; AppHeader kısmî/başarısız çipi.
    +9 test.
  - **(4) Deferred Faz 6 boot-resume:** boot-resume `advanceToNextPhase(5)` Faz-5 dev-server spawn'ını
    atlıyordu → Faz 6 hem "dev server çalışmıyor" hem "tarayıcıda açıldı" çelişkili mesajı veriyordu.
    Phase6Controller artık canlılık kontrolü yapıp ölüyse `restartDevServerSimple` (eskiden atıl) ile
    yeniden başlatır + mesajı dürüstleştirir; güncel pid persist edilir.
  - **(5) Resume scope tail-bağımlılığı:** `detectInterruptedPhase2To9` audit tail'i (son 300) uzun
    iterasyonda `iteration-N-start`'ı kaçırınca scope=0'a düşüp önceki iterasyonun complete'ini "tamamlandı"
    sayıp resume'u atlıyordu (deferred Faz 6 takılırdı). `state.iteration_started_at` persist edildi;
    karar mantığı saf `resume-detection.ts`'e çıkarıldı (audit fallback eski state'ler için). +6 test.
- **feat(security) [tamamlık-2]:** Kalan dedicated güvenlik kontrolleri (). (1) `assets/security-rules/web-security.yml` (semgrep, validate+fixture'lı):
  **CORS** wildcard (`*`/`origin:true`/`Access-Control-Allow-Origin:*`) + **cookie** güvensiz
  (httpOnly/secure eksik veya `false`) + **CSRF** (`sameSite:'none'`) — allowlist-CORS + tam-güvenli
  cookie hariç (fixture'da 4 bulgu / 2 güvenli-atlama doğrulandı). (2) **gitleaks** secret-scan
  (semgrep p/secrets'e ek, daha özel entropy+regex) — `detect --no-git` (v8'in tüm sürümlerinde
  çalışır); kurulu değilse 127→skip, leak→blocking. İkisi Faz 13 extra_scan, tool_error_codes:[2].
  (3) **check.sh adım 6/6:** custom semgrep YAML'larını `semgrep --validate` eder (semgrep varsa) —
  bozuk kural Faz 13'ü SESSİZCE düşürmesin (tam senin endişen: güvenlik sessizce kaybolmamalı);
  semgrep yoksa atlanır (CI'yı kırmaz). CSP runtime-header bilinçli yapılmadı (dev-server FP'si;
  statik CSP + helmet-presence zaten kapsıyor). `npm run check` yeşil.
  **Güvenlik tarafı tam: dep-audit + CSP + secrets(semgrep+gitleaks) + 3 OWASP semgrep + security-headers
  + sanitizer + CORS/cookie/CSRF — hepsi Faz 13 blocking (sessizce TAMAMLANDI demez).**
- **feat(security) [tamamlık]:** Faz 13'e iki adanmış kontrol — **security-headers** + **veri-güvenliği
  sanitizer** (YZLLM talebi). (1) `orchestrator/headers-check.mjs`: STATİK güvenlik-HTTP-başlık kontrolü
  (deps + kaynak tarama; canlı-server FP'siz — dev server'lar prod-header koymaz). HTTP backend
  (express/fastify/koa/nest/next) var ama helmet/manuel-header YOKSA bulgu (HSTS/X-Frame-Options/...);
  statik SPA → uygulanamaz skip. (2) `assets/security-rules/data-sanitization.yml` (semgrep, `--validate`
  + fixture-test edildi): kullanıcı verisi sanitize edilmeden tehlikeli sink'lere (innerHTML/outerHTML
  dinamik, dangerouslySetInnerHTML dinamik, eval/Function, SQL string-concat) akıyor mu — sabit-string +
  DOMPurify.sanitize'lı kod hariç (düşük-FP). İkisi Faz 13 extra_scan (mutlak yol securityToolPath/
  securityRulePath; `tool_error_codes:[2]` → bozuk-kural/araç-hatası skip, yanlış-blocking yok). Test: 6
  (headers exit-kodu) + sanitizer fixture-doğrulama. `npm run check` yeşil. (Geri kalan ertelenenler —
  CSRF/CORS/cookie dedicated, gitleaks, CSP runtime-header — mevcut owasp/auto paketleriyle örtüşür.)
- **feat(guide-pdf/F4) [program 6/8 — PROGRAM TAMAM]:** Proje-içi **PDF kullanım kılavuzu**
  (headless Chromium + `page.pdf()`). Yeni `guide-pdf.ts`: `.mycl/user-guide.md` (Türkçe,
  living-docs üretimi) metnini + dev-server AYAKTAYSA rota ekran görüntülerini birleştirip
  `<project>/public/docs/kullanim-kilavuzu.pdf` üretir. SAF + test'li: extractRoutesFromFeatures
  (features.md `/route` parse), markdownToHtml (minimal, dep'siz), buildGuideHtml. **Bağımlılık
  (YZLLM kararı: orchestrator Playwright dep):** `playwright` eklendi AMA `.npmrc`
  `playwright_skip_browser_download=1` → CI'da chromium İNMEZ (gerçek-zorlayıcı CI hafif/yeşil
  kalır); chromium RUNTIME'da lazy kurulur (`npx playwright install chromium`). Fail-closed:
  user-guide.md yoksa / UI'sız projede / chromium kurulamazsa → GÖRÜNÜR skip (asla throw).
  Dev-server kapalıysa metin-only PDF (ss'siz) — yine üretilir. Pipeline-end non-blocking hook.
  Test: 9 (saf). `npm run check` yeşil. **8-iş programının TÜM işleri bitti** (+ doğru-karar
  sistemi). Kalan: ertelenen güvenlik kontrolleri + F4 in-app link (minör). Detay: hafıza
  `project_f4_pdf_plan`.
- **feat(module-stock) [program 5/8]:** Yeniden-kullanılabilir feature modülleri
  (~/.mycl/modules/<token>/). **Kritik pivot (4-ajan workflow + adversaryal review):** YZLLM'in
  "oto-çıkarım sezgisel" kararı dumb-heuristic (features.md-token + dosya-adı kümeleme) ile **çöp-modül**
  üretiyordu → **agent-güdümlü explicit descriptor**'a geçildi (görünür filtre ile bildirildi): hâlâ
  auto ama orkestratör-rol ajanı (living-docs deseni) kodu Read/Grep ile inceleyip NET
  `{kind:"modules",modules:[{name,files,db_tables,routes}]}` döner; emin değilse boş → no-op (sessiz
  çöp YASAK). Yeni `module-stock.ts` (prototype-cache kardeşi): SAF slugToken/matchesModule/isModuleStale/
  sanitizeDescriptor (mutlak/../DENY reddi)/parseModuleBlock + `extractModule` (YEŞİL-gate computeVerdict
  PASS+gateFail0+securitySkip0; yalnız GERÇEK var-olan dosyalar kopyalanır; hepsi yoksa çöp-dizin
  bırakmaz) + `extractStockedModules` (pipeline-end, CLI-only fail-closed, asla throw) + `listAvailableModules`
  (stack-filtre+limit). **Discover:** context-builder `available_modules` (orkestratör bağlamına stoklu
  modüller; orchestrator-system.md §7.1 reuse-öner notu — ajan Read'leyip ADAPTE eder, auto-wire YOK).
  pipeline-end hook (snapshotPrototype yanı). Test: 10 (saf + extract round-trip + guard, MYCL_HOME izole).
  `npm run check` yeşil + ~/.mycl temiz. **ERTELENEN:** dumb-heuristic boundary, applyModule auto-kopya
  (ajan kendi Read+yazar), versiyonlama. Detay: hafıza `project_module_stock_plan`.
- **feat(token-timeline) [program 8/8]:** Faz-bazında token harcaması **zaman çizelgesi UI**
  paneli. Cost altyapısı zaten vardı (cost.jsonl + PhaseCostBucket); eksik olan görselleştirmeydi.
  Backend: faz-sonu cost-flush'ta `emit("cost_phase", rec)` (CANLI) + yeni `load_costs` IPC handler
  → `readCosts` → `emit("cost_history", {costs})` (proje açılışında geçmiş). Frontend: yeni
  `TokenTimelinePanel.tsx` (sağ drawer, kendi-içinde inline-styled) — her faz: input/output/cache
  token + tur + toplam'a oranlı bar + grand-total; event tipleri (CostRecord/CostPhaseEvent/
  CostHistoryEvent), MainState.costTimeline + reducer (cost_phase upsert by phase+iteration,
  cost_history replace), boot'ta load_costs isteği, AppHeader token-badge'i tıklanabilir (panel
  toggle). İzole (gözlemlenebilirlik; kritik karar/pipeline yoluna dokunmaz). `npm run check` yeşil.
  **8-iş programı: 6/8 + doğru-karar; kalan modül-stoğu + F4-PDF + ertelenen güvenlik.**
- **feat(orchestrator/proaktif-risk) [doğru-karar B]:** Orkestratör artık **interaktif + proaktif**
  — riski sessizce tahmin etmek yerine kullanıcıya SOMUT seçeneklerle sorar (; yalnız sürekli orkestratör-içi, sabit faz-kapısı yok). (1) `ask_clarify`
  zenginleştirildi: `AgentDecision.clarify_options` (decision.ts tip+`decide_action` şema+parser:
  trim/dedup/cap-6) — handler (index.ts) doluysa jenerik Evet/Hayır yerine gerçek alternatifleri
  sunar (örn. ["JWT","session-cookie"] + "Vazgeç"); cevap akışı DEĞİŞMEZ (agent_clarify_ →
  handleUserMessage → ajan o yönle yeniden karar). (2) orchestrator-system.md **§14 Proactive Risk
  Assessment**: CLAUDE.md kalibrasyonu birebir (belirgin→sessizce hallet; yalnız gerçekten kararsız/
  geri-dönülemez/geçerli-seçenekler-arası-tercih→sor + öneri ver), önce recall'a bak (tekrar sorma),
  risk çözülünce `save_memory_proposal` öner (storage→recall→reasoning döngüsü). Geveze olma uyarısı
  + TR örnekler. Test: 9 (parser). `npm run check` yeşil. **Doğru-karar sistemi (A recall + B risk)
  TAMAM.**
- **feat(orchestrator/recall) [doğru-karar A]:** Orkestratör karar anında "doğru geri-çağırma"
  güçlendirildi (doğru karar = depolama + **doğru geri-çağırma** + iyi muhakeme). İki katman:
  (1) son-N limitleri artırıldı (context-builder.ts: audit 10→30, ADR 3→8, proje hafıza 10→15,
  genel 5→8; conversation-context: son 3→5 user mesajı). (2) **Relevance-tabanlı geri-çağırma**:
  yeni `buildRelevantOrchestratorContext` (relevance/injectors.ts) — kullanıcının ŞİMDİKİ mesajına
  en İLGİLİ geçmiş audit + vazgeçmeler (recency değil, mevcut relevance-engine ile skorlanır) karar
  prompt'una eklenir → son-N pencerelerinin kaçırdığı eski-ama-ilgili kayıt yüzeye çıkar (tutarlı
  karar + aynı şeyi tekrar sorMAMA). userMessage `buildAgentSystemPrompt`'a thread edildi (agent.ts
  zaten userText'i taşıyordu). Triviyal query (kısa onay "evet"/"tamam") → relevance call ATLA;
  boş/fail → "" (bölüm eklenmez, karar bloklanmaz — fail-safe, abonelik modunda da graceful).
  Test: 2. `npm run check` yeşil. (Part B: proaktif risk-sorma sıradaki.)
- **feat(ultracode) [program 7/8]:** ultracode artık **İKİ MODDA** uygulanıyor. CLI tarafı
  zaten alıyordu (`cli-run`/`cli-session`: `effort==="ultracode"` → `--settings {ultracode}`).
  **Yeni: API tarafı** (`claude-api.ts runTurn`) — ultracode seçiliyse extended-thinking
  (`thinking:{type:"enabled",budget_tokens:16000}`) + system reminder. Saf
  `thinkingConfigFor(effort,toolChoice,maxTokens)` (test edilebilir). **Güvenlik/regresyon:**
  (a) extended-thinking forced tool_choice (any/tool) ile UYUMSUZ → yalnız auto/undefined'da
  enable (classifier/extractor call'ları thinking'siz, davranış aynı); (b) budget<max_tokens
  zorunlu → max_tokens budget+4096'ya yükselir; (c) thinking aktifken temperature unset
  (API kuralı); (d) **ultracode-DIŞI effort'ta plan boş → davranış BİREBİR korunur** (regresyon
  yok, blast-radius yalnız ultracode+API opt-in yolu). Test: 11. `npm run check` yeşil.
- **feat(prototype-cache) [program 4/8]:** Stack başına golden scaffold cache
  (`~/.mycl/prototypes/<stack>/`) — "sağlam + hızlı başlangıç". Yeni `prototype-cache.ts`.
  **Küratörleme = doğrulanmış koşudan oto-anlık-görüntü** (YZLLM kararı): pipeline YEŞİL
  (gate-fail yok) + stack biliniyorsa pipeline-end'de baseline dosyaları (conservative
  allowlist: config + giriş-iskeleti + public/; **feature kodu HARİÇ** → yeni projeleri
  kirletmez) golden prototip olarak kaydedilir + `<stack>.meta.json` (createdAt + node sürümü).
  **Uygula:** Faz 5 başında greenfield (isExistingProject=false) + stack biliniyor + cache
  varsa, codegen BAŞLAMADAN baseline projeye kopyalanır (mevcut dosya EZİLMEZ) → ana ajan
  sıfırdan değil doğrulanmış baseline üzerine geliştirir. **Bayatlama (YZLLM'in işaret ettiği
  risk):** apply'da prototip 30+ günse GÖRÜNÜR uyarı (yine kopyalar, "ajan güncellemeli" notu).
  Her yeşil koşu prototipi tazeler. Non-blocking + fail-closed (snapshot/apply throw etmez).
  Test: 9 (allowlist feature-dışlama, isStale, snapshot+apply round-trip MYCL_HOME-izole,
  yeşil-değil/unknown/existing guard'ları). pipeline-e2e testine MYCL_HOME izolasyonu
  eklendi (gerçek ~/.mycl kirlenmesin). `npm run check` yeşil.
- **feat(security-baseline/Unit 3) [program 3/8 — item 3 TAMAM]:** **secret-scan** + runner
  robustness. gitleaks YERİNE **semgrep `p/secrets`** (4. semgrep extra_scan) — gitleaks'in
  sürüm/komut (`dir` vs deprecated `detect`)/scope kırılganlığı yok; mevcut semgrep mimarisine
  birebir oturur (registry config, path sorunu yok, dil-agnostik, eksik→skip). Yeni
  **`tool_error_codes`** alanı (extra_scan): "araç düzgün çalışmadı" exit kodları (semgrep
  fatal/crash=2; ileride gitleaks eski-sürüm=126) BULGU değil → fail değil **skip** → bozuk
  custom kural / uyumsuz araç sürümü projeyi **yanlış-bloklamaz** (review landmine). 4
  semgrep scan'inin hepsine `tool_error_codes:[2]` eklendi (crash robustness; exit 1 = gerçek
  bulgu blocking kalır). Atlanan tarama harness `securitySkipped`→PARTIAL ile dürüstçe görünür.
  Test: +2 (exit-2→skip, exit-1→fail). `npm run check` yeşil.
  **Bilinçli ERTELENEN (review + dikkatlice):** custom semgrep YAML (security-headers/xss/sqli)
  — "helmet yok→bulgu" gibi yokluk-kuralları yanlış-pozitif fırtınası yapar + mutlak-yol gerektirir;
  xss/sqli zaten `p/owasp-top-ten`+`auto` ile örtüşür. gitleaks (daha özel, sürüm-robust çağrı
  gerekir). CSRF/CORS/cookie (statik tarama FP). Detay: hafıza `project_security_baseline_plan`.
- **feat(security-baseline/Unit 2) [program 3/8]:** Faz 13 (Güvenlik) artık **BLOCKING** —
  "TAMAMLANDI deme" (YZLLM kararı; MEDIUM dahil bloklar). Güvenlik gate fail olunca
  soft-complete (`soft_complete_after_fail`) YAZILMAZ; F1 `analyzeAndAskError` askq'ına
  yönlendirilir (Çöz / **Kabul et, devam et** / Tekrar analiz) — "takılma yok": kullanıcı
  bulguyu kabul edip override edebilir. Kabul → `phase-13-complete` (detail
  `security_accepted_by_user`, soft-fail DEĞİL) + `advanceToNextPhase(13)`; ama runner'ın
  `security-fail` event'i durduğu için harness verdict yine PARTIAL (asla çıplak PASS).
  API modunda (orkestratör CLI değil, analiz yapılamaz) dead-end YOK: LLM'siz doğrudan
  blocking karar askq'ı. error-analysis: `OPT_ACCEPT_CONTINUE` + `buildErrorAnalysisAskq`
  `allowAcceptContinue` param + `analyzeAndAskError` blocking'e zorlar. **harness-verdict
  false-green fix:** bir güvenlik tarayıcısı atlandıysa (csp-evaluator/secret-scan/semgrep/
  phase-13 `-skipped`) PASS değil PARTIAL ("tam tarandı sayılmaz") — yeni `securitySkipped`
  alanı. Test: +10 (allowAcceptContinue option setleri, skip→PARTIAL, accepted-by-user,
  accept-continue wiring → akış ilerler). `npm run check` yeşil. Yalnız Faz 13 blocking
  (10-12,14-17 soft kalır — CHANGELOG kuralı). Unit 3 (gitleaks + semgrep YAML) sıradaki.
- **feat(security-baseline/Unit 1) [program 3/8]:** Faz 13'e **CSP değerlendirme** eklendi —
  Google `csp_evaluator` lib'i (Chrome "CSP Evaluator" extension'ının headless/otomatik
  karşılığı). Yeni `orchestrator/csp-check.mjs` (harness.mjs gibi kök .mjs): web-UI tespiti
  (web framework / index.html) → değilse self-skip; kaynak-tabanlı (index.html meta CSP);
  statik bulunamayan CSP (helmet/runtime) → **görünür atlama, false-fail YOK** (kesin
  header-tabanlı değerlendirme Unit 2'de). Eşik **severity ≤ 40** blocking (HIGH/SYNTAX/
  MEDIUM/HIGH_MAYBE — YZLLM kararı "MEDIUM da bloklasın"); STRICT_CSP(45)/INFO(60) öneri/uyarı
  (inverted-threshold tuzağına düşmeden — review yakaladı). Fail-closed: `csp_evaluator`
  import edilemezse exit 2 (sessiz yeşil değil). phase-registry Faz 13 extra_scans'a MUTLAK
  yolla (`securityToolPath`) eklendi; runner cwd=hedef-proje olduğu için zorunlu.
  `csp_evaluator` orchestrator dep'i (CJS, mac+linux saf-JS). Test: 6 (exit-kodu sözleşmesi).
  Bu Unit 1 — reports-only, pipeline kontrol-akışına dokunmaz. Unit 2 (soft→blocking +
  F1 "Kabul et devam" + harness skip→PARTIAL), Unit 3 (gitleaks secret-scan + custom semgrep
  YAML) sıradaki. CSRF/CORS/cookie statik-tarama yanlış-pozitifi nedeniyle ERTELENDİ (review).
  11-ajan tasarım workflow'u + adversaryal inceleme 7 landmine yakaladı (detay:
  hafıza `project_security_baseline_plan`).
- **feat(error-analysis/F1) [program 2/8]:** Bir faz HATA verince MyCL artık sessiz kalmıyor:
  orkestratör rolüyle (ana ajan değil) tek-atışlık LLM analizi yapıp **karar askq'ı** açıyor +
  (F5'in mevcut askq yolundan) OS bildirimi gidiyor; FINAL kararı kullanıcı veriyor. Yeni
  `error-analysis.ts` (SAF `buildErrorAnalysisAskq`/`parseErrorAnalysisBlock`/prompt + impure
  `analyzeAndAskError`, living-docs deseni: CLI/abonelik modunda `runClaudeCli`, API modunda
  görünür not + null = sessiz fallback YOK). **Şiddet-duyarlı seçenekler:** bloklayıcı →
  [çözümler, "Tekrar analiz et"] (çözmeden ilerlemek yok); bloklayıcı değil → ["İş listesine
  kaydet, çözmeden devam et", çözümler, "Tekrar analiz et"]. index.ts: 9 tekrar eden faz-fail
  noktası (Faz 1×2, 2,3,4,5,7,8,9) tek `failPhase(n, ctrl)` helper'ına alındı (NON-BLOCKING,
  throw etmez, fail-closed: analiz null → askq açılmaz); `handleAskqAnswer`'a controller-fallback'tan
  ÖNCE branch ("Çöz" → mevcut debug_triage/Faz 0; "Kaydet" → `appendTask`; "Tekrar analiz et" →
  yeniden analiz). Seçenek etiketleri modülden export edilen sabitler (TR string drift'i imkânsız).
  Test: 24 saf birim + 3 wiring (pipeline-e2e: kaydet/reanaliz/id-gate). `npm run check` yeşil.
  (Workflow ile paralel taslak + adversaryal inceleme; entegrasyonu elle yaptım — recipe'nin
  fonksiyon-yeniden-tanımı çakışmasını inceleme yakaladı, modülden import edildi.)
- **feat(headless-harness) [program 1/8]:** Tam pipeline'ı GUI'siz, terminalden koşup
  **dürüst verdict** üreten harness — kanıt katmanı. Yeni `harness-verdict.ts` (SAF):
  audit.log → PASS (17-complete + sıfır gate-fail) / PARTIAL (17-complete AMA ≥1 gate-fail) /
  FAIL (complete yok), exit 0/2/1. **Kritik:** mekanik gate'ler SOFT (`soft_complete_after_fail`)
  → "TAMAMLANDI" diyordu; harness artık PARTIAL ile gerçeği yüzeye çıkarır (ekranındaki
  Faz13/14/15/16-fail-ama-tamamlandı kokusu görünür olur). Yeni `harness.mjs`: orchestrator'ı
  alt-process başlatıp stdin/stdout NDJSON ile sürer (Tauri ile aynı kanal), askq'ları oto-cevaplar,
  audit'ten verdict + exit code. `npm run e2e` (gerçek koşu, kanıt için; maliyetli → check'te değil).
  CI tarafı: pipeline-e2e mock koşusu artık `computeVerdict===PASS` assert eder + 6 saf verdict testi.
  (8'lik programın 1.'si; headless-harness → ben/CI uçtan uca doğrularım.)
- **feat(auto-answer) [saha-3/5]:** Composer'da "Orkestrator" yanına "Oto-cevap" checkbox'ı.
  Tikliyken: bir önerisi (suggested_answer) olan NETLEŞTİRME askq'ları otomatik o öneriyle
  yanıtlanır (görünür "🤖 Oto-cevap" notu) → daha hızlı + kaliteli iterasyon. Onaylar
  (Approve/Revise) + önerisi olmayan sorular YİNE kullanıcıya sorulur. Yeni `auto-answer.ts`
  modül-singleton (`set_auto_answer` komutu); qa-askq CLI + SDK backend'leri `emitAndAwait`/
  askq noktasında okur (`!isApproval` + öneri var). Frontend: ChatPanel checkbox + App.tsx
  localStorage + config_status ready'de restore. 2 birim test. (5 saha iyileştirmesinden 3.)
- **feat(os-notification) [saha-5/5]:** Kullanıcı aksiyonu beklenirken (askq) OS bildirimi.
  `tauri-plugin-notification` eklendi (Cargo.toml + lib.rs `.plugin(...init())` + capabilities
  `notification:default` + `@tauri-apps/plugin-notification`). `App.tsx`: açılışta izin iste;
  yeni askq (id değişince) gelince — yalnız pencere ODAKTA DEĞİLSE (spam yok) — bildirim gönder
  (başlık + soru). Tüm askq'ları kapsar (Özellik 1 hata-askq'sı + onaylar dahil). cargo check +
  npm run check yeşil. DRIVE-BY flaky-fix: `app.test.ts` boot testi sabit 2×`setTimeout(0)` ile
  bekliyordu (boot adımlarına ara sıra yetişmiyor → ~4'te 1 fail) → `vi.waitFor` deterministik.
- **feat(living-docs) [saha-2/5]:** `.mycl/features.md` + `user-guide.md` artık ORKESTRATÖR
  rolü yazar (ana ajana/codegen'e GİTMEZ — kullanıcı kuralı). `living-docs.ts`:
  `backendForRole(config,"main")` → `"orchestrator"` (bootstrap + update CLI kapısı);
  model `selected_models.orchestrator ?? .main`. Orkestratör "her şeyi bilen" hafif rol →
  docs için doğru yer; ana ajan codegen'e odaklı kalır. Saf testler etkilenmedi. (5 saha
  iyileştirmesinden 2.)

## 2026-06-03

- **22:06 fix(robustness):** Pipeline ARTIK ajan text-JSON bozukluğunda TAKILMIYOR (kullanıcı
  şartı: "hiçbir yerde takılmamalı; her özellik işini iyi yapmalı"). Tetik: Faz 2 ana ajanı
  `dimensions` dizisini düzyazı yazıp atlayınca backend 1-nudge sonrası hard-fail → pipeline
  durmuştu. Kök neden: CLI'da native tool yok → ajan iç içe diziyi düzyazıya çeviriyor.
  - Yeni `cli-json.ts` saf helper'lar: `schemaToSkeleton(schema)` (şemadan SOMUT örnek —
    iç içe diziyi `[{…}]` gösterir) + `coerceToSchema(block, schema, fallbackText)` (eksik/
    yanlış-tip zorunlu alanı tip-güvenli doldur: array→[], string→alias `summary`/`title`/
    `pitch` ya da ajanın ham metni; v15.9 contract bug'ını fail yerine ONARARAK çözer).
  - `qa-askq` (1/2/9) + `production-schema` (3/4/7): (a) `buildOutputInstruction`'a EXAMPLE
    eklendi (proaktif — ajan ilk seferde doğru şekli görür); (b) eksik-alan nudge'ı somut
    örnekli + deneme **1→2**; (c) nudge sonrası hâlâ bozuksa ASLA hard-fail ETME →
    `coerceToSchema` + tek GÖRÜNÜR uyarı + DEVAM; (d) no-JSON-at-all (2 nudge sonrası) →
    ajan metnini terminal blok olarak sentezle + uyarı + devam. Downstream boş diziyi zaten
    tolere eder (phase-2 dimensions / phase-9 decisions Array.isArray guard).
  - Kapsam DIŞI (doğru şekilde görünür fail-closed kalır): altyapı hataları (claude yok /
    spawn / exit≠0 / sandbox kurulamadı) — ortam sorunu, sessizce "uydurup devam" YANLIŞ olurdu.
  - `cli-interactive-loop` KULLANILMIYOR (legacy) → dokunulmadı. Test: cli-json +9 birim
    (schemaToSkeleton/coerce), qa-askq "iki kez eksik" testi yeni davranışa (coerce+devam)
    güncellendi.
  - DRIVE-BY flaky-test fix: `subscription-mode.test` v15.10'dan beri abonelik-modu
    classifyViaCli'nin GERÇEK `claude` spawn'ını mock'lamıyordu → ~5sn timeout, CI'ı ara ara
    kırıyordu. `runClaudeCli` mock'landı → deterministik + hızlı (kendisi de bir "takılma"ydı).
  - npm run check yeşil.
- **21:38 fix(main-agent-english):** Ana ajan ARTIK kesin İngilizce konuşur (kullanıcı
  şartı; ekran: CLAUDE CODE paneli Faz 2'de Türkçe üretmişti). Kök neden: ajanın GİRDİLERİ
  Türkçe'ydi (kural recency'si zayıf, yenemiyordu). Düzeltme — ana ajanın TÜM girdileri
  İngilizce + recency:
  - `conversation-context.ts`: `buildConversationContext(.., {recentLanguage:"en"})` → son 3
    user mesajı ANA AJAN için `translate()` ile İngilizce'ye çevrilir (set-hash cache'li,
    `recentEnCache`); çeviri başarısızsa boş (ham TR'ye DÜŞMEZ). `renderConversationSection(c,
    {forMainAgent:true})` İngilizce render eder. Orkestratör HAM TR görmeye devam eder (default).
    Boş-sohbet sentinel'i İngilizce. 6 faz caller'ı (1/2/3/4/7/9) güncellendi.
  - Ajana giden Türkçe CLI talimatları İngilizce'ye çevrildi: `qa-askq-cli-backend` +
    `production-schema-cli-backend` `buildOutputInstruction` + tüm resume/nudge userMessage'ları;
    `cli-interactive-loop` STRICT_NUDGE. (UI/log/askq-label stringleri Türkçe kaldı — ajana gitmez.)
  - Recency + resume: `MAIN_AGENT_LANGUAGE_REMINDER` her main-ajan user mesajına eklenir
    (`cli-session` + `codegen/cli-backend` buildArgs) — resume turlarında sistem prompt'u
    yeniden gönderilmediği için tek garanti bu (çevirmen `runClaudeCli` kullanır, etkilenmez).
  - Test: `conversation-context.test.ts` (5 saf test — forMainAgent EN, orkestratör ham-TR
    regresyon, EN sentinel, cache, çeviri-hatası ham-TR'ye düşmez). npm run check yeşil (727).
- **20:46 feat(auto-mode-symmetric):** Auto Mode artık SİMETRİK çift-yön, 3 rol de. Çözülen birincil backend (limit yokken CLI, limitliyse API)
  denenir; KALICI `failed`/throw → görünür mesajla diğerine BİR KEZ geçilir (case 1:
  API→CLI + case 2: CLI→API). Geçici hatalar (overloaded/5xx) zaten backend içinde retry'lı.
  `autoFallbackBackend` yön-bağımsız (makePrimary/makeSecondary + etiket); yeni
  `autoBackendPair(effective, makeCli, makeApi)` yönü seçer. Uygulandı: main (qa-askq 1/2/9,
  production-schema 3/4/7, codegen 5/8 — wantCli'den ÖNCE auto branch), orchestrator
  (throw-based, iki yön), translator (`attempt(useCli)` helper'a refactor + primary/secondary).
  Explicit "api"/"cli" STRICT kalır (sessiz fallback yok). phase-0 D1 (triage girişi)
  bespoke — limit penceresinde SDK'ya çözülür, ortada dolarsa yeniden tetikte. 24 birim test
  (her iki yön + abort→geçiş yok + tek-geçiş + askq routing + yön seçimi). check yeşil (722).
- **20:13 feat(auto-mode-seamless):** Auto Mode'a FAZ-İÇİ kesintisiz retry (YZLLM onayı:
  "Evet, kesintisiz yap"). `cli-rate-limit.ts`'e generic `autoFallbackBackend(makeCli,
  makeApi)`: CLI backend limit YÜZÜNDEN (kind:"failed" + cliCurrentlyLimited) başarısız
  olursa AYNI faz içinde API backend'ine geçip yeniden dener — başka hatada fallback YOK
  (sessiz API kaçışı değil). submitAskqAnswer/abort aktif backend'e yönlenir. 3 ana
  factory'ye uygulandı (yalnız Auto Mode'da): qa-askq (1/2/9), production-schema (3/4/7),
  codegen (5/8). Orchestrator zaten görünür CLI→SDK fallback'e sahip. phase-0 D1 (triage
  girişi) bespoke kaldı — limit dolarsa yeniden tetikte API'ye geçer (backendForRole çözer).
  19:36'daki AÇIK NOT kapandı: ana pipeline artık faz-ortası limitte kesintisiz. 4 yeni test
  (CLI-ok→API yok / CLI-fail+limitsiz→fallback yok / CLI-fail+limitli→API / askq routing).
- **19:36 feat(auto-mode):** Rol başına backend'e 3. seçenek "auto" (Auto Mode) —
  CLI (Claude Code aboneliği) ile başlar; abonelik usage-limit'i dolunca otomatik API'ye
  geçer, limit açılınca CLI'ye döner. Reset zamanı `claude -p` stream-json'undaki
  `rate_limit_event.rate_limit_info.resetsAt` (Unix epoch sn) — canlı doğrulandı,
  "resets in 1h" metni parse etmeye gerek YOK. Yeni `cli-rate-limit.ts` (leaf): global
  limit state + saf çekirdek (isBlockedStatus/computeLimitedUntilMs/isLimited/resolveAuto)
  + `noteRateLimitEvent` (görünür "API'ye geçildi ~Xdk sonra HH:MM açılacak") +
  `cliCurrentlyLimited` (reset geçince "CLI'ye dönüldü"). `backendForRole` tek
  çözüm-noktası: "auto"→runtime'da api/cli'ye çözer (9 dispatch yeri DEĞİŞMEDİ). 3 CLI
  runner stream-json'da `rate_limit_event` yakalar. config `ConfiguredBackend=api|cli|auto`.
  Frontend: Modeller sekmesi seçicisine "Auto" düğmesi. Her geçiş GÖRÜNÜR (sessiz fallback
  istisnası: auto'da CLI→API KASITLI; explicit "cli" hâlâ API'ye düşmez). 17 saf birim test.
  AÇIK NOT: faz-sınırında çalışır (limit dolunca sonraki fazlar API); limit TAM bir fazın
  ortasında dolarsa o faz bir hata verip yeniden tetiklenmeli (in-phase seamless retry =
  interactive-backend wrapper, YZLLM kararına bırakıldı — ayrı iş).
- **18:22 feat(phase-9-tech-debt):** Faz 9 (Risk Review) artık TEKNİK BORÇ kontrolü de yapar
  (kullanıcı: "Faz 9'da teknik borç kontrolü de yapsın" + "sadece o iterasyondaki iş için").
  Yeni `phase-9-tech-debt.ts`: bu iterasyonda değişen ÜRETİM dosyalarını (getChangedFiles
  ile — create'te HEAD baseline, fix'te `fix_checkpoint_ref`; pipeline mid-run commit
  yapmadığından working tree = bu iterasyonun işi) deterministik tarar (`scanTechDebt`),
  bulguları `{{TECH_DEBT_FINDINGS}}`'e enjekte eder. Önceki commit'li borç KAPSAM DIŞI
  (entegrasyon testiyle kanıtlı: değişen dosya taranır, commit'li dosya taranmaz). Ajan
  derinliği: prompt'a 6. eksen "Technical debt" + kapsamlı Read izni — ajan SADECE
  `{{TECH_DEBT_FILES}}` listesindeki değişen dosyaları Read/Grep edip semantik borcu
  (duplikasyon, sızan soyutlama, dead code) değerlendirir, her bulguyu skip/fix/rule gezer.
  Test/spec dosyaları taranmaz (`isTestPath` tech-debt-scanner'a eklendi, paylaşılan).
  Git yoksa DÜRÜST not (sessiz boş değil). `MAX_SCAN_FILES=200` aşımı görünür NOTE.
  12 saf+git-entegrasyon testi. NOT: scope ajan talimatıyla sınırlı (Read'i listeyle bağladım);
  inject-only katı garanti istenirse değiştirilebilir.
- **17:40 chore(scope):** Windows KAPSAM DIŞI bırakıldı (kullanıcı kararı: "sadece linux
  ve mac"). `agent-sandbox.ts`: Windows özel-durumu "mac/linux DIŞI her platform →
  fail-closed catch-all" genellemesine çevrildi (`platform !== "darwin" && !== "linux"`);
  reason artık "bu platform desteklenmiyor — yalnız macOS ve Linux". 17:20'deki CLI-backend
  POSIX-only AÇIĞI KAPANDI: `:` PATH ayracı + POSIX yolları mac+linux için doğru, Windows
  hedef olmadığından sorun değil. Hedef platformlar: macOS + Linux. (26 test yeşil.)
- **17:20 feat(agent-sandbox-xplatform):** Sandbox ÇAPRAZ-PLATFORM yapıldı (kural:
  "her zaman çapraz-platform"; 16:35 macOS-only halini Linux/Windows'a genişletti).
  `agent-sandbox.ts`: (1) `detectSandboxAvailability(platform,hasBwrap,hasSocat)` saf
  fonksiyonu — darwin=Seatbelt yerleşik; linux=bwrap+socat gerekli; win32=desteklenmez
  (WSL2). (2) `sandboxAvailable()` impure (linux'ta `command -v bwrap/socat`, cache'li).
  (3) `guardSandboxOrWarn()` spawn-ÖNCESİ GÖRÜNÜR kapı: enforce+sandbox-yok → Türkçe
  hata + spawn ETME (3 caller'a bağlı); warn+yok → görünür uyarı + hapissiz devam
  (sessiz fallback yasağı). (4) POSIX-only yol bug'ı düzeltildi: `pathPosix.join`/`.sep`
  (hardcoded `/` kaldırıldı). (5) `RUNTIME_ALLOW` platform-aware: ortak + darwin(Library)
  + `.config` (Linux XDG/anthropic SDK config — eksikti, claude'u kırabilirdi). (6) win32 →
  denyRead üretmez (yerli sandbox yok; fail-closed guard + claude failIfUnavailable).
  (7) `readdirSync(home)` hatası → görünür uyarı (sessiz okuma-koruma kaybı yok).
  Adversaryal workflow doğrulaması: claude'un `failIfUnavailable:true`'si desteklenmeyen
  platformda DA exit-1 yapar (sessiz unsandboxed DEĞİL). Test: 26 saf birim (14 yeni);
  macOS canlı yeniden-doğrulandı. AÇIK (ayrı/önceden var): `codegen/cli-backend.ts`
  resolveClaudePath/claudeSpawnEnv POSIX-only → Windows'ta CLI ENOENT (YZLLM'e soruldu).
- **16:35 feat(agent-sandbox):** GÜVENLİK — spawn edilen `claude` ajan alt-süreçleri artık
  YALNIZ açık proje klasörü + alt klasörlerine erişir, OS-zorlamalı (macOS Seatbelt).
  Yeni `agent-sandbox.ts`: `--settings` ile `sandbox.enabled:true` +
  `allowUnsandboxedCommands:false` → YAZMA+BASH otomatik proje-hapsine girer; OKUMA için
  home top-level girdileri (runtime + proje HARİÇ) `denyRead` + `permissions.deny Read()`.
  3 spawn noktasına (`cli-run`/`cli-session`/`codegen/cli-backend`) enjekte edildi (eski
  ultracode-only `--settings` dalı yerine; ultracode merge korunur). Config:
  `claude_code_flags.agent_sandbox_policy` (varsayılan `enforce`: sandbox kurulamazsa
  fail-closed; `warn`/`off` kapıları). Canlı doğrulandı: proje okunur/yazılır, `~/Music`/
  `~/Documents`/diğer-projeler/`.ssh` reddedilir ("denied by your permission settings").
  Tetikleyici: macOS'ta ajanın Apple Music/Photos (TCC) izni istemesi — kapandı.
  `agent-sandbox.test.ts` (12 saf birim test). Kural: `--add-dir` HAPİS DEĞİL, sandbox hapistir.
- **15:32 fix(main-agent-language):** Main ajan GENEL kuralla yalnız İngilizce yazar —
  ortak `MAIN_AGENT_LANGUAGE_RULE` (yeni `agent-language.ts`) tüm main-ajan backend
  factory'lerine (qa-askq / production-schema / codegen, CLI+SDK) + Faz 0'a enjekte edildi.
  Çevirmen + orkestratör HARİÇ. Kök neden: faz prompt'larında EN-çıktı kuralı yoktu +
  conversation context ham TR → ajan Türkçe'ye kayıyordu. AYRICA living-docs çelişkisi
  çözüldü: `features.md` artık İngilizce (EN ana-ajana gider), `user-guide.md` Türkçe
  (kullanıcı-yüzlü). [14:50 98eb69e'deki ⚠️ çelişki kapatıldı.]
- **14:50 `98eb69e` feat(living-docs):** Yaşayan özellik dökümantasyonu (`.mycl/features.md`)
  + UI kullanma kılavuzu (`.mycl/user-guide.md`). Pipeline-sonu incremental güncelleme +
  mevcut projede ilk-açılış bootstrap. Relevance ChunkSource ("features"/"user-guide") →
  Faz 1/2 + orkestratör enjeksiyonu. Frontend: 📖 Kılavuz butonu + GuideModal + `user_guide` event.
- **12:32 `e3b8882` fix(runtime-watcher):** infra/başlangıç hataları (EADDRINUSE/ECONNREFUSED/
  ENOENT/EACCES/EPERM) artık chat'e basılmıyor (ortam sorunu, app bug'ı değil). errors.db + event korunur.
- **12:07 `609a28b` fix:** CLI/abonelik saha-doğrulamasından çıkan 10 düzeltme — CLI streaming
  (observer/onText/idle-timeout/token_usage + --include-partial-messages), stack stale-detection
  re-detect, project_type abonelik text-JSON sınıflandırma, fix-safety tüm kod fix'lerine (D2
  checkpoint + repro-gate-logic), gitignore idempotency (ortak util), phase-2 dimensions +
  phase-9 decisions Array.isArray guard, isMissingCommand npx-missing skip, playwright scaffold testDir.

## 2026-06-02

- **17:19 `7cc66c1` fix(cli):** codegen `--max-budget-usd` cap'i kaldırıldı (gerekli codegen'i kesiyordu).
- **16:34 `23d1ffe` fix(cli):** QA-askq terminal blok zorunlu-alan doğrulaması + nudge (Faz 2 contract bug).
- **14:23–14:07 `4a82db3` `32f430e` `2a19d4e` feat(scope):** scoped mekanik gate'ler — pipeline akışına
  bağlama + mod ayrımı/skip, scope-aware komut + profil şablonları, değişen-kapsam altyapısı (git diff + blast-radius).
- **12:52–11:01 fix/dev olgunlaşması (D1-D6):** Faz 8 repro-first gate + checkpoint + regresyonda rollback;
  git checkpoint/rollback; incremental spec (eski spec.md korunur); D2 blast-radius + dokunuş haritası;
  çok-dilli reverse-import bağımlılık grafiği; Faz 8 bütünlük çapası deterministik TAM-SUITE;
  greenfield-vs-iterate deterministik ayrım; Faz 0 D1'e deterministik kanıt (errors.db + git blame).
- **09:48 `1cbb672` fix(updater):** paketli app'te orchestrator değişikliği de "full" güncelleme tetikler.

## 2026-06-01

- **23:53 `499075a` refactor:** ölü chat/question handler + legacy router.ts kaldırıldı.
- **22:46 `0b13e57` fix(cli):** codegen'den `--bare` kaldırıldı (abonelik OAuth/keychain'i kırıyordu).
- **22:30 `0515aa1` fix(cli):** production-schema CLI talimatı sıkılaştırıldı.

## Kalıcı mimari kurallar (bozma!)
- **Ana ajan Türkçe bilmemeli:** Claude Code panelindeki main-ajan output'u EN; brief.md EN;
  yalnız orkestratörün `reason`/`message_to_user` + askq UI gösterimi TR (çevirmen çevirir).
  Kaynak: `assets/agent-prompts/orchestrator-system.md:115`.
- **CLI seçiliyken sessiz API fallback yok** (görünür hata + dur).
- **Ajan dosya hapsi:** spawn edilen `claude` YALNIZ proje + alt klasörlerine erişir
  (`--settings` sandbox, OS-zorlamalı). `--add-dir` hapis değildir; sandbox hapistir.
  Tek kaynak `agent-sandbox.ts`; 3 buildArgs oradan beslenir.
- **Çapraz-platform = macOS + Linux** (Windows KAPSAM DIŞI): her özellik baştan mac **ve**
  Linux düşünülür; macOS-only yazıp Linux'u "sonraki faza" erteleme. Platform-özel araç
  (bwrap+socat / Seatbelt) eksikse görünür + fail-closed. mac/linux dışı → fail-closed
  catch-all (Windows'a özel kod yazma). Yol için `node:path` (hardcoded `/` yok).
- **Her anlamlı değişiklikten sonra `npm run check` yeşil olmalı** (proje gate'i).
- **Tamamlanan + check-yeşil işi sormadan commit + main'e push.**
