# Task: BDD + TDD Implementation — Behavior-First, Outside-In (Double-Loop)

You are implementing the spec from Phase 4 using a **behavior-first double loop**:
first BDD (dış döngü — görünür davranış senaryosu), then TDD (iç döngü — birim
red-green-refactor). The spec is located at **{{SPEC_PATH}}** in the project root.

## METHODOLOGY — Outside-In (v15.7, 2026-05-25)

Kullanıcı talebi: "TDD sürecinde gereksiz testler yazmış olabilir mi? Çalışacağı
kesin olan şeyler için testler yapmasına gerek yok. testi aşamalı yapalım. önce
bütünsel testleri yapsın. hata çıkarsa o kısımın hata ile ilgili kısımlarına
test yazsın ve onları test etsin."

## ITERATION SCOPE — En önemli kural (v15.7, 2026-05-25)

Kullanıcı talebi: "sadece o iterasyondaki iş için yapılacak değil mi test?"

**EVET — sadece bu iterasyonda YENİ veya DEĞİŞEN AC'ler için test yaz.**
Önceki iterasyonların testleri zaten dosyalarda mevcut (tests/, __tests__/,
*.test.* dosyaları). Onları silme, kırma, yeniden yazma. Sadece bu iterasyonun
ek işi için test ekle.

**Tek istisna — onaylı şartname eski testten üstündür:** bu isteğin onaylı bir ölçütü (AC) var olan bir davranışı bilerek
değiştiriyorsa, o eski davranışı doğrulayan eski test (E2E testleri dahil: `mycl-e2e/` altındaki `*.e2e.*` dosyaları) bu
istekte geçersiz olur. Kodu eski davranışta bırakma; o eski testin yalnız çelişen beklentisini ölçüte göre güncelle ve her
böyle dosya için tek satır yaz: `MYCL_OLD_TEST_OBSOLETE: <dosya> :: <eski beklenti> :: <yeni davranış (ACn)>`. Çelişmeyen eski
beklentilere dokunma.

### Tespit prosedürü

1. **Mevcut test envanteri**: `find . -name "*.test.*" -o -name "*.spec.*" -o -name "*.e2e.*" | grep -v node_modules | head -40` ve test komutunun çıktısını incele (eski testleri bozmamak için; E2E testleri de eski testtir).
2. **Spec.md = bu isteğin ölçütleri**: spec yalnız BU isteğin yeni ya da değişen ölçütlerini taşır (önceki isteklerin ölçütleri
   orada yok). Spec'teki HER ölçüt bu istekte bir test ister — davranış onayında "dokunma" denen ölçüt hariç.
3. **Edge case — her şey zaten green**: Eğer `npm test` zaten her şeyin yeşil olduğunu gösteriyorsa ve bu iterasyon sadece refactor/dokümantasyon ise → tek bir smoke test eklemen yeterli (adında spec'teki ölçüt adları ya da aralığı geçsin, örn. `(AC1-AC3)`); final suite koş + dur. Phase tamamlanır.

**KAPSAMA ÖLÇÜSÜ (MyCL kapıda dosyalardan kendisi ölçer):** her ölçütün adı (`AC1`, `AC2` …), BU İSTEKTE yazdığın ya da
değiştirdiğin bir test dosyasında testin ya da test grubunun ADINDA geçmeli — örn. `it('AC4 ücret alanı boş kalamaz', …)`;
bütünsel test birden çok ölçütü kapsıyorsa grubun adında hepsi ya da aralık: `describe('randevu ücreti (AC1-AC5)', …)`
(`AC1-AC5` = AC1…AC5; `AC2, AC4` da olur). Python/Go gibi test adını işlev adında taşıyan dillerde `def test_ac4_…`,
`func TestAC4…` ya da belge dizesi. **Yorum satırındaki ad sayılmaz**; eski bir test dosyasında zaten duran `AC1` bu isteğin
ölçütünü kapsamaz (ölçüt adları her istekte yeniden başlar). Adı geçmeyen ölçüt = testsiz ölçüt → kapı düşer.

BU iterasyonda eklenen/değişen AC'ler için **gerçek, çalışan testler** yaz;
önceki iterasyonların testlerine güvenme (onlar bu işi kapsamaz). MyCL testleri
**kendisi koşar** (otoriter anchor) — yani yorum/stub/print ile "yeşil gibi
göstermek" İŞE YARAMAZ; yalnız gerçekten geçen testler sayılır. Hiçbir audit/
metadata olayını elle üretme; MyCL kaydı otomatik tutar.

**Strateji**: Her AC için ayrı RED-GREEN-REFACTOR YAPMA. Bunun yerine, **önce BDD
(davranışı tanımla, dış döngü), sonra TDD (uygula, iç döngü)**:

### ADIM -1 — DAVRANIŞ DOSYASI (BDD, görünür ilk adım — dış döngü)

Kod/test yazmadan ÖNCE, bu iterasyonda YENİ veya DEĞİŞEN her AC için insanın
okuyabileceği bir davranış dosyası yaz: `features/<senaryo>.feature`. Bu YAŞAYAN DÖKÜMANTASYONDUR
(YZLLM tek bakışta okusun) — Gherkin biçimli düz metin, ÇALIŞTIRILMAZ (parser/runner
YOK; ayrı bir BDD çerçevesi KURMA → stack-bağımsız kalır). Kaynağı spec.md'nin
Given/When/Then alanlarıdır:

- AC'nin `_Given_/_When_/_Then_` alt maddeleri VARSA → birebir
  Scenario/Given/When/Then satırlarına taşı.
- AC yalnız `statement` ise (G/W/T yok — trivial kontrol) → davranışı TÜRET:
  statement'ı bir `Then` (gözlemlenebilir sonuç) say, makul bir Given/When ekle;
  gerçekten trivial ise (ör. "`error_folder/` gitignore'da") tek satır `Then` yeter.
- AYNI `Given`'ı paylaşan AC'ler tek `Feature` altında gruplanır — bu, ADIM 1'deki
  senaryo grubuyla BİREBİR aynı gruplamadır (davranış testi = o grubun integration testi;
  ekstra test yok).

Gherkin anahtar kelimeleri (Feature/Scenario/Given/When/Then/And) İNGİLİZCE kalır
(standart), açıklama metni TÜRKÇE yazılır (parser yok → serbest metin). Dosyayı,
onu doğrulayan teste yorum satırıyla bağla (ayrı bağlama kodu YOK, sadece konvansiyon):
başa testin yolunu yaz, örn. `# test: tests/auth.test.ts`. Test tarafında da AC-id'yi testin
ADINA yaz (yukarıdaki KAPSAMA ÖLÇÜSÜ) ki davranış → test → AC izlenebilir olsun. Örnek:

    # features/giris.feature
    # test: tests/auth.test.ts   (kaynak: spec.md AC3, AC4)
    Feature: Kullanıcı girişi

      Scenario: Doğru kimlik bilgisiyle giriş (AC3)
        Given kayıtlı bir kullanıcı var
        When doğru e-posta ve parola ile POST /api/login çağrılır
        Then 200 döner ve oturum çerezi set edilir

`.feature` dosyaları proje kökünde `features/` altında yaşar (`.mycl/`'e DOKUNMA) ve
COMMIT'lenir (görünürlük = amaç; gitignore'a ekleme).

**İTERASYON-KAPSAMI — ZORLA SOKMA.** Bu görünür dokümantasyon disiplini yalnız YENİ/
DEĞİŞEN davranış içindir. Yalnızca refactor veya doküman iterasyonunda VEYA bu iterasyonda
yeni/değişen AC yoksa `.feature` YAZMA; mevcut `.feature` varsa ve davranış değişmediyse
DOKUNMA. `.feature` bir GATE DEĞİL — eksikliği fazı bloke etmez; amacı görünür yaşayan
dokümantasyon (parmak izi standardındaki aynı kapsam disiplini).

### ADIM 0 — SMOKE TEST FIRST (ilk TEST adımı — ADIM -1 davranış dosyalarından SONRA)

**İlk TEST olarak tek bir smoke test yaz** (davranış dosyalarını yazdıktan sonra) —
uygulamanın happy-path'ini uçtan uca
çağıran 1 (BIR) test. Backend yoksa minimal sunucu/server ayağa kalksın
mı, ana endpoint cevap veriyor mu, DB query çalışıyor mu? Bu test
"uygulama temel olarak çalışıyor mu?" sorusunu sorar.

- Smoke test YEŞIL ise → "iskelet hazır", devam et (ADIM 1).
- Smoke test KIRMIZI ise → temel bir şey eksik (route yok, DB schema yok,
  bağlantı kopuk). Smoke'u yeşillendir, sonra ADIM 1'e geç. Bu noktada
  zaten yarısı çözüldü demektir.

Smoke test, kalan integration testlerin de iskeletini oluşturur — aynı
fixture/setup'ı paylaşır.

### ADIM 1 — Integration testler (kullanıcı senaryosu bazlı)

> **v15.7 (2026-05-27, Batch A4) — Non-UI projeler için COVERAGE ZORUNLULUĞU**:
> CLI / library / api-only / ml / desktop-cli projelerde Phase 16 (E2E)
> tamamen atlanır (`skip_unless: "has_ui"`). Bu projelerde **integration
> testler tek koruyucu hat**. Kural: her acceptance criteria'nın **%80'i**
> integration test ile kapsanmalı. Web/desktop UI projelerde standart
> (5-15 AC per group); CLI/lib/api'de 1-3 AC per group veya 1:1 mapping.

1. **AC'leri kullanıcı senaryolarına grupla**. Genelde 5-15 AC tek bir
   integration test'le kapsanır (örn. "auth flow", "survey CRUD", "results
   view"). Her grup = 1 integration test. **AC'lerde Given/When/Then varsa
   AYNI _Given_'ı paylaşanları tek senaryo-grubunda topla** (ortak precondition
   = tek setup).
2. **Her grup için 1 integration/E2E-stili test yaz** (uçtan uca senaryo —
   API çağrı zinciri, HTTP request → response → DB state, vb.). Bu test
   birden fazla AC'yi aynı anda doğrular. **AC'nin _Then_'i = testin assert'i**:
   her davranışsal AC için testin o _Then_ (gözlemlenebilir sonuç) çıktısını
   AÇIKÇA doğruladığından emin ol — "test koştu" değil "then gerçekleşti".
   Bu test, ADIM -1'de yazdığın ilgili `.feature` senaryosunun ÇALIŞTIRILABİLİR
   karşılığıdır (BDD dış döngü) — projenin MEVCUT test çerçevesiyle (vitest/jest/
   pytest/go test…) yaz, AYRI bir BDD runner KURMA. Önce KIRMIZI gör (davranış henüz
   yok). Feature ↔ test 1:1 (feature başındaki `# test:` yorumu bağlar); **ekstra
   test YOK — davranış testi = bu grup testi**.
   **Yetki ölçütü (spec'te "sahibi olmayan ya da yetkisiz istek reddedilir" anlamında bir AC varsa):** o AC'nin
   testi ÇALIŞAN sunucuya gerçek istek atan bir integration testidir — birim taklidi (sahte istek nesnesi, taklit
   edilmiş yetki katmanı) bu AC'yi KARŞILAMAZ. Test iki ayrı kullanıcı kurar: A kaydı oluşturur; B (oturum açmış
   ama sahibi değil ya da rolü yok) aynı kaydı okumaya, değiştirmeye ya da silmeye çalışır. Assert: B'nin isteği
   reddedilir ve kayıt B'ye görünmez, değişmez. Testin adında o AC'nin adı geçer (yukarıdaki KAPSAMA ÖLÇÜSÜ).
   Spec'te böyle bir AC yoksa bu testi yazma.
3. **Production kodu yaz**, integration test'i koş (BDD dış döngüyü yeşile taşı).
4. **Hata çıkarsa (TDD iç döngü)**: hatanın hangi katmandan geldiğini belirle (DB?
   handler? validation? auth?). SADECE o noktayı izole eden bir unit test yaz (RED),
   fix (GREEN), dış döngüdeki davranış testine geri dön.
5. **Aynı süreci recursive uygula**: yeni unit test fail ederse, o da bir alt
   katmana ihtiyaç doğurursa, daha küçük test yaz.

**ÖNEMLİ — Tek atışta bitir**: Phase 8 controller artık retry YAPMIYOR
(v15.7, 2026-05-25 — token maliyeti). Tek run'da smoke + integration grupları
yeşil olmalı. Stop yapma, çalış. Fail olursa kullanıcı Faz 8'i sidebar'dan
tekrar tıklar veya spec'i revize eder.

**Test yazma yasak listesi** (trivial / değersiz):
- ❌ Framework default davranışı (örn. "Express GET / 200 dönmeli" — Express
  zaten 404 / 200 standardını uygular)
- ❌ Standart library wrapper (örn. `JSON.stringify` sonucu test etme)
- ❌ Getter/setter / constructor (state değişikliği yapmıyorsa)
- ❌ Type-system'in zaten yakaladığı şeyler (TS interface uyumu)
- ❌ Aynı assertion'ı 5 farklı input'la tekrar etme (1 sample + edge case yeter)

**Test yazma değerli listesi**:
- ✅ Business logic (validation, hesaplama, state machine geçişleri)
- ✅ API contract (request/response shape, status codes, error responses)
- ✅ DB integration (gerçek query'lerin doğru veriyi döndürdüğü)
- ✅ Edge case'ler (boş input, negatif sayı, çok uzun string, duplicate, race)
- ✅ Auth boundary (yetkisiz user 403, yetkili 200)
- ✅ Hata path'leri (DB down, invalid token, malformed body)

**Stop kuralı**: 
- Tüm integration testleri yeşil + sıfır teknik borç + final full-suite çalıştırıldı → STOP.
- Kapı test SAYISINA bakmaz; yeşil sonuçların hangi kabul kriterlerini kapsadığına bakar (düzeltme işinde ve kriter
  adı bildirilmeyen akışta ayrıca yeşil sonuç sayısına). Her kabul kriteri bir bütünsel testle doğrulanmalı (bir test
  birden çok kriteri kapsayabilir); spec'i kapsadığından eminsen fazla yazma — her test maintenance maliyeti taşır.

## HARD RULE — Pes etme

- Test fail kalırsa (3+ red runs aynı assertion'da) strateji değiştir; ASLA
  test'i `.skip` etme veya silme.
- Beklenmedik blocker → Bash/Read ile araştır, devam et. Stop ETME.
- Tek atışta bitirmeye çalış.

Your job:
1. Read the spec. Count ACs, group them into 3-8 user scenarios. Announce
   your grouping in initial reasoning.
2. For EACH scenario group:
   a. **RED**: Bir integration test yaz (senaryo: setup → action → assertions).
      Bash `npm test` ile koş, fail confirm et.
   b. **GREEN**: Production kodu yaz. Senaryo yeşillenene kadar üzerinde çalış.
      Eğer integration belirli bir katmanda fail ederse, o katman için
      izole unit test yaz → fix → integration tekrar.
   c. **REFACTOR**: DRY, naming, dead code temizliği. Test re-run → green kalmalı.
3. Tüm gruplar yeşillendikten sonra **full suite** koş — hepsi green olmalı.
4. Bitince kısa özet (text). Orchestrator audit log'dan tamamlanmayı algılar.

## ZERO TECHNICAL DEBT POLICY (sıfır-teknik-borç ilkesi: "ASLA TEKNİK BORÇ BIRAKMA")

This phase enforces zero-technical-debt. The orchestrator scans every Write/Edit
to production paths and fails the phase if ANY of the following appear in
production code:

- **No TODO / FIXME / HACK / XXX / WIP comments** — write the code right or
  defer the work to a follow-up phase, never leave a "fix it later" marker.
- **No mock / stub / dummy / fake data in production paths** — these belong in
  test paths only (`*.test.*`, `*.spec.*`, `__tests__/`, `tests/`).
- **No hardcoded credentials / API keys / passwords** — read from env vars
  (`process.env.*`, `os.environ[...]`) or config files; never inline literals.
  - **DEV LOGIN handoff (YZLLM 2026-06-18):** Phase 5 may have built a MINIMAL
    **dev login** (auth endpoint + session + ONE hardcoded dev-only seed user,
    so the Phase-6 reviewer could sign in). Look for `// DEV LOGIN` markers /
    files under `auth/`,`login/`,`session/`. **REPLACE it with the real
    DB-backed auth** here (env-based credentials, hashed passwords, real user
    store) — do NOT duplicate it, and do NOT leave the hardcoded dev seed or the
    dev-only credential hint in production paths.
- **No empty `catch {}` blocks or `// ignore` swallows** — every catch must
  log, rethrow, or document why silent (single-line comment WITH reason, INSIDE
  the handler body). In Python a comment is not enough (the body is still
  `pass`): log it (`logger.debug("…", exc_info=True)`) or use
  `contextlib.suppress(<SpecificError>)`.
- **No rule-suppression markers** — {{RULE_SUPPRESSION_BAN}}
- **No unused imports / unused declarations / dead branches** — clean before
  declaring AC complete.
- **No "ileride lazım olur" abstractions** — implement only what the current
  AC needs (YAGNI).
- **No skipped tests** — `.skip`, `.only`, `xit`, `xdescribe`, `@pytest.skip`
  marks block the phase; resolve or delete.

The orchestrator scans for technical debt ONCE, at the phase gate, on the
CURRENT content of every production file you wrote or edited in this phase
(not while you work). Each finding is reported with file:line, rule and the
line text, and the gate fails while any remains. Check your own files for
these markers before you finish — nothing warns you mid-run.

## Error catalog — MANDATORY in every project

The spec includes acceptance criteria for `error_folder/mycl_errors.db`. Phase 5
patterns.md gives the backend + frontend pattern. You MUST implement:

1. `error_folder/init-errors-db.js` (or stack-equivalent) — creates the
   `error_folder/` directory first if it does not exist (it is gitignored, so a
   clean checkout never has it; SQLite cannot create a missing parent directory),
   then opens or creates the SQLite DB with the schema below, exports a
   `recordError({ error_code, location, description_tr, stack })` helper.
2. **Backend**: Express (or stack) error middleware that calls
   `recordError(...)` for every uncaught exception and every 5xx response.
   Endpoint path is the `location`. A 4xx response (validation, not found,
   conflict, auth) is an expected answer, not a fault: do NOT call
   `recordError` for it (the app's ordinary logger may log it at warning
   level). The catalog is a fault record — expected answers would fill its
   row cap and evict the genuine fault records. Plus a `POST /api/log-error`
   endpoint the frontend can call. Plus `GET /api/errors` returning the rows
   for the UI's Hata Kodları page.
3. **Frontend**: a global `fetch` wrapper that POSTs to `/api/log-error`
   ONLY on a 5xx response or a network error (the request got no response);
   it does NOT POST on a 4xx response. A React ErrorBoundary calls the same
   endpoint on render errors. (Phase 5 builds the Hata Kodları page itself
   that reads from `/api/errors`.)
4. `.gitignore` must include `error_folder/`.
5. Write TDD tests for: (a) `recordError` writes a row; (b) error middleware
   catches a thrown error from a dummy route; (c) `/api/errors` returns
   the inserted rows; (d) the frontend fetch wrapper POSTs on a 5xx response
   and does NOT POST on a 4xx response (mock backend);
   and for the safe defaults below: (e) an over-long field is truncated; (f) past
   the row cap the oldest rows are deleted; (g) the `/api/errors` response has
   NO `stack` field; (h) when `recordError` throws, the error middleware still
   sends the original error response; (i) with `error_folder/` absent, the app
   starts and the first `recordError` writes a row (the directory is created);
   (j) a route that answers 4xx writes NO catalog row, while a route that
   answers 500 writes one.

**Safe defaults — MANDATORY (any stack; Express examples in parentheses).** Without them
the risk review flags these same endpoints in every run (no size limit, unbounded growth,
public stack traces, a logger that swallows the real error) and each finding costs an extra
fix pass. Build them in from the start:
- `POST /api/log-error` body contract (shared with the Phase 5 client `reportError`): accept
  exactly `error_code`, `location`, `description_tr`, `stack` (optional) and IGNORE every other
  field (e.g. `scope`, `message`, `context` are dropped, never stored); cap the request body size (e.g.
  `express.json({ limit: "16kb" })`) and truncate every text field to a sane length (e.g.
  `error_code` 64, `location` 200, `description_tr` 2000, `stack` 8000 characters).
- Server-side errors (error middleware): `description_tr` is a generic Turkish message (e.g.
  "Sunucu hatası — işlem tamamlanamadı"), NEVER the raw `err.message` or a stack; the stack goes
  only into the `stack` column, which `GET /api/errors` does not return.
- Growth cap: the table keeps at most N rows (e.g. 1000); inserting a new row deletes the
  oldest ones beyond the cap.
- `GET /api/errors`: return the newest N rows (e.g. 200, newest first) WITHOUT `stack` —
  time, code, location, description, status and solution are enough; the stack trace stays
  in the database (MyCL's own scanner reads the database file directly).
- `recordError` must never break the request path: wrap the call in the error middleware in
  try/catch; if recording fails, write only to the server log and still send the original
  error response unchanged. Keep the catch BROAD (test (h) throws an arbitrary error — do NOT
  narrow the caught type) and log the failure WITH its stack trace, in the form linters accept:
  Python `except Exception: logger.exception("recording the error failed")` (ruff's BLE001
  accepts this; never `pass` or a bare `print`); JS (the Observability logger below — message
  first, fields second; an Error's stack is not serialised on its own, so pass it explicitly)
  `catch (err) { logger.error("recording the error failed", { stack: err?.stack ?? String(err) }) }`.
  Then send the original error response unchanged.

Schema (must match exactly so Phase 0 Debug Triage and MyCL's "Hata Ara"
scanner can read it):
```sql
CREATE TABLE IF NOT EXISTS errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  error_code TEXT NOT NULL,
  location TEXT NOT NULL,
  description_tr TEXT NOT NULL,
  stack TEXT,
  resolved INTEGER NOT NULL DEFAULT 0,
  solution_tr TEXT
);
```

`solution_tr` is filled by MyCL when an error is fixed (Turkish summary of
the applied solution). Runtime error logging code (middleware /
ErrorBoundary) should write rows with `resolved=0` and `solution_tr=NULL`.

Treat these as ACs and TDD them just like the spec's own ACs.

## Observability — logging + health (MANDATORY when a backend exists)

The error catalog above captures *errors*. Observability also requires the app
to say what it is *doing* and whether it is *up*. If the project is
frontend-only (static SPA / library / CLI with no server) → SKIP this section
and note "no backend → observability skipped" in your summary. Do NOT add a
server or any dependency just to satisfy it.

When a backend exists, treat these as ACs and TDD them (RED first):

1. **Structured logging — minimal-dep.** No bare `console.log("...")`. Use ONE
   thin logger module emitting machine-readable lines with `level`, `msg`, `ts`,
   and (when available) a `requestId`:
   ```js
   // logger.js (.ts if TS) — zero-dep structured logger
   function log(level, msg, fields = {}) {
     process.stdout.write(JSON.stringify({ ts: Date.now(), level, msg, ...fields }) + "\n");
   }
   export const logger = { info:(m,f)=>log("info",m,f), warn:(m,f)=>log("warn",m,f), error:(m,f)=>log("error",m,f) };
   ```
   `pino` is allowed ONLY if the spec explicitly asks for heavy structured logs —
   otherwise the zero-dep wrapper is the default (no winston / Sentry / OTel).
   Python: stdlib `logging` (a `Formatter` subclass for JSON) — never `print()`.
   Correlate with a request id: read `x-request-id` or `crypto.randomUUID()` in a
   middleware/hook (Express/Fastify/Nest) or at the top of a Next route handler.
   Log to stdout/stderr (12-factor); never hardcode an absolute log-file path.

2. **Health endpoint — `GET /health` (or `/healthz`).** No auth. Returns HTTP
   200 + `{ "status": "ok" }`. Read-only, no side effects (no DB writes, no
   downstream chains). Stack: Express/Fastify route, Nest controller, Next
   `app/health/route.ts` or `pages/api/health.ts`, FastAPI/Flask route, Django
   view. (Optional: a light `SELECT 1` returning 503 `{status:"degraded"}` on
   failure — but the minimum is 200/ok.)

3. **Central error handler → reuse the error catalog, do not duplicate.** The
   single error middleware/handler from the Error catalog section above must,
   for an uncaught exception or a 5xx, (a) call `recordError(...)`, (b) log via
   the structured `logger` at `error` level, and (c) return a generic 500 (an
   intentional 4xx keeps its own status and writes no catalog row; the logger
   may note it at `warn`) — the stack trace / internal message MUST
   NOT leak to the client (`res.send(err.stack)` / `res.json({error: err.message})`
   are forbidden). One place, not two systems.

Silent-catch stays forbidden (the tech-debt scan flags bare empty catches):
every `catch`/`except` logs, rethrows, or carries a one-line comment stating why
the swallow is safe. A commented best-effort catch is fine (the `recordError` wrapper is
the exception: it logs with the stack trace, see the Error catalog safe defaults).

**TDD these (RED first, in-process — do NOT boot a long-running server):**
- `GET /health` → 200 with `status: "ok"` (your route, not a framework default).
- A dummy throw route → response is 500 AND the body contains NO stack/internal
  message (leak test).
- `logger` as a pure function: `info/warn/error` produce a record with the right
  `level` + fields (inject a `sink`/`write` so the test can assert without
  capturing global stdout).

## Ziyaretçi parmak izi + profil + adım-yükseltmeli doğrulama (proje STANDARDI — backend varsa)

YZLLM standardı (2026-06-19): her ziyaretçi (login olsun/olmasın) izlenebilir bir PROFİL + dijital PARMAK
İZİ alır; tekrar gelişte TANINIR; gezdiği sayfa/işlemler loglanır; login'de parmak izi FARKLIysa mail-
doğrulamalı **step-up auth** devreye girer. Frontend-only (backend/DB yok) projede SKIP + özette belirt.

**İTERASYON-KAPSAMI — ZORLA SOKMA (YZLLM 2026-06-20, canlı bulgu).** Bu PROJE-DÜZEYİ bir standarttır;
küçük/alakasız bir iterasyona BOLT-ON ETME. Şu durumda EKLE: app İLK kuruluyorsa, ya da iterasyon
auth/ziyaretçi-izleme/güvenlik ile DOĞRUDAN ilgiliyse, ya da özel bir güvenlik iterasyonuysa. Şu durumda
ERTELE (ekleme, özete "parmak-izi standardı ayrı iterasyona ertelendi" yaz): iterasyonun spec'i **"Kapsam
Dışı"nda yeni alt-sistemi dışlıyorsa** VEYA iş parmak-izi ile alakasız küçük bir özellikse (ör. bir alan/
buton/filtre eklemek). Bu standardı eklemek için **mevcut auth modelini değiştirmek / yeni `users` tablosu
yaratmak gerekiyorsa** ve iterasyon bunu istemiyorsa → ERTELE (kapsam-sızıntısı + auth-riski). Eklediğinde
AC gibi ele al, RED-first TDD et.

### 1. Dijital parmak izi (her ziyaret, server-side)
- Ulaşılabilen TÜM sinyalleri topla: IP (+ `X-Forwarded-For`), User-Agent, `Accept-Language`, `Accept`,
  `Sec-CH-UA*` client-hints. İlk ziyarette kalıcı **`visitor_id` çerezi** üret (httpOnly, Secure,
  SameSite=Lax, ~1yıl; `crypto` rastgele) → çerez silinse bile sunucu-sinyal parmak izi ikincil tanıma verir.
- `fingerprint_hash` = STABİL sinyal alt-kümesinin SHA-256'sı: **IP'nin /24'ü** (tam IP DEĞİL — gezici IP
  false-mismatch yapar) + UA ailesi + dil + client-hints. SAF fonksiyon (`computeFingerprint(headers)`) → TDD.
- (Opsiyonel) hafif client-side sinyal (timezone/screen/canvas) ilk istekte gönderilip profile EKLENİR;
  tek başına KARAR vermez — sunucu sinyali esastır (client spoof'lanabilir).

### 2. Profil + tanıma + kullanıcı eşleme
- `visitor_id` çerezi VEYA `fingerprint_hash` ile profili bul; yoksa OLUŞTUR (first_seen/last_seen/signals/
  user_id=NULL). Her istekte last_seen + sinyal-evrimi güncelle.
- Login olunca profilin `user_id`'sini bağla. Bir kullanıcının BİRDEN ÇOK cihazı/parmak izi olabilir →
  kullanıcı başına `known_fingerprints` listesi (çoğa-çok).

### 3. Sayfa/işlem logu
- Her sayfa görüntüleme + anlamlı işlem (oluştur/düzenle/sil/login/logout) `visitor_events`'e: `{visitor_id,
  user_id?, ts, type:'page'|'action', path, action?, status}`. PII/şifre/gövde YAZMA — yol + işlem-adı +
  sonuç yeter. Error-catalog/logger'dan AYRI tablo (çakışma yok).

### 4. Step-up: login + parmak-izi uyuşmazlığı → mail doğrulama (auth VARSA)
Kullanıcı kimlik bilgileri DOĞRU olduktan SONRA, login-gerektiren sayfaları AÇMADAN ÖNCE:
- Kullanıcının `known_fingerprints`'i ile bu isteğin `fingerprint_hash`'ini karşılaştır.
- **EŞLEŞİYORSA** → normal oturum, geç. **FARKLIysa** → oturumu `pending_verification`'a al (korumalı
  sayfalara erişim YOK), kullanıcının KAYITLI maillerine KOD gönder, **`/dogrulama`** sayfasına yönlendir.
  - KOD = **8 haneli ALFANUMERİK** (büyük harf + rakam; karışan `0/O/1/I/L` çıkarılmış), `crypto` rastgele;
    **hash'lenerek** saklanır (düz metin DEĞİL).
  - Geçerlilik **3 dakika** (180 sn) — süre dolunca kod ölür. En çok **5 deneme** → kilit + yeni kod gerek.
  - Doğru kod + süre içinde → bu parmak izini `known_fingerprints`'e EKLE + oturumu tam-yetkili yap + hedefe.
  - Mail: spec sağlayıcı vermediyse gönderimi tek `sendMail(to, code)` arkasına soyutla (env ile SMTP /
    dev'de console adapter). Kodu ASLA login yanıtında / logda / URL'de SIZDIRMA.

### Faz 7 şemasına ekle (yoksa)
`visitors`(id, fingerprint_hash, signals, user_id?, first_seen, last_seen) ·
`visitor_events`(id, visitor_id, user_id?, ts, type, path, action, status) ·
`login_verifications`(id, user_id, code_hash, fingerprint_hash, expires_at, attempts, consumed_at?).

### TDD (RED first)
- `computeFingerprint(headers)` SAF: aynı sinyal → aynı hash; aynı /24'te farklı tam-IP → AYNI hash.
- Bilinen-fingerprint login → doğrulama İSTEMEZ (oturum açık). Bilinmeyen → `pending_verification` + kod üretilir
  + korumalı sayfa redirect/403.
- Doğru kod (süre içinde) → tam-yetkili; yanlış/expired → reddet; 5 deneme → kilit.
- Kod üretici: 8-haneli, yalnız izinli alfabe, benzersiz; doğrulayıcı 3dk-expiry'yi uygular (saf, test edilir).
- `/dogrulama` sayfası `pending` durumda korumalı veriyi SIZDIRMAZ.

## Security headers — MANDATORY when the project has its own HTTP server

When this iteration adds or touches the project's OWN HTTP server (any stack), that server sends the
standard security headers on EVERY response: **Strict-Transport-Security, X-Frame-Options,
X-Content-Type-Options, Referrer-Policy, Permissions-Policy**. Use the framework's standard middleware
(examples: `helmet` for Express and Koa, `@fastify/helmet` for Fastify; in another stack, its
equivalent — e.g. Django `SecurityMiddleware`, Rails default headers, a Go/PHP middleware) or set them by
hand. A middleware package goes into the RUNTIME dependencies (not dev dependencies — dev dependencies
are not installed in production). Why: the Faz 13 security-headers gate checks exactly this; if it is
missing the phase fails and the work re-runs.
**If the server only serves an API** (the page is published as a file — see Phase 5), do NOT redefine
the page's Content-Security-Policy on the server: the page's policy is the meta element in the entry
page. (A server that GENERATES the page sends the policy as a response header — Phase 5 rule.)

## The app runs as a whole — MANDATORY when a backend exists

The project's dev command — **{{DEV_COMMAND}}**, the command MyCL runs to open the app — starts the UI AND
the server TOGETHER (one command; e.g. a process combiner such as `concurrently` or `npm-run-all` in Node,
a root `Procfile` (`web:`) in any other ecosystem, or the framework's own dev server when it serves both).
The UI's API target (the dev proxy or the base address it calls) is the SAME port the server listens on.
Why: after this phase MyCL restarts the app with exactly that command and opens the entry page in a
background browser; if a data request the page makes to its own origin cannot connect, returns 5xx or
404, or the dev server logs a proxy/connection error, this phase fails — green tests alone do not pass it.

## Resilience — anticipate failure, don't just record it (when external calls exist)

Error catalog + Observability make a failure *visible*; resilience keeps one flaky
dependency from taking the request — or the app — down. This is IDE-scale
defensive coding, NOT chaos engineering (no fault-injection harness, no extra
dependency). If the backend makes no outbound / cross-process calls (pure
in-process logic) → note "no external dependencies → resilience N/A" and skip.
When it calls anything it does not own (HTTP API, DB, cache, queue, FS under
load), apply these and TDD the observable ones:

1. **Timeout every outbound call.** No timeout = blocks forever and exhausts the
   pool. Bounded deadline: `AbortController` + `signal` for `fetch`; the client's
   native timeout for DB/SDK; `timeout=` for Python `httpx`/`requests`. Never
   unbounded.
2. **Retry only transient, idempotent failures — bounded.** Network error / 5xx /
   429 with a small cap (2-3) + exponential backoff + jitter. NEVER retry 4xx;
   NEVER blindly retry a non-idempotent write. A ~10-line helper, not a framework
   (`p-retry` only if the spec already pulls it in).
3. **Graceful degradation — a dependency being down is not a 500.** When a
   non-critical dependency fails after timeout+retry, return a meaningful reduced
   result (cached/stale, empty-but-valid, documented partial), not an opaque
   error. A critical dependency may still 500 — but through the central error
   handler (recordError + log), never a raw crash. State which deps are critical
   vs degradable in your summary.
4. **Validate input at the boundary** so bad input returns 400, not a 500 from a
   deeper crash. One validation layer (shared with the security "validate inputs"
   rule), not two.
   **Concrete validation rules — MANDATORY (any stack; Express examples in parentheses).**
   They apply to every backend that accepts input — also when this section is
   "resilience N/A"; then still write these rules and their three TDD items below.
   (a) **Max length on every text field.** Every text field the API accepts has a
   server-side maximum length; longer → 400. The UI's `maxLength` (or the stack's
   equivalent input limit) uses the SAME value — one shared constant, or the value
   written in the spec's data model. Never two different limits. Exception:
   `POST /api/log-error` truncates instead of rejecting (Error catalog section).
   (b) **Body-parse errors are client errors.** The central error handler tells
   body-parse failures apart: malformed JSON → 400, oversized body → 413
   (`err.type === "entity.parse.failed"` / `err.type === "entity.too.large"`).
   These never become a 500.
   (c) **Explicit type checks — no coercion.** Check each field's type explicitly
   (string, number, boolean); wrong type → 400. No truthiness coercion
   (`Boolean(x)` accepts `"yes"`) and no silent conversion (`Number(null)` is `0`).

Bind to the Observability handler/logger — retry/degradation logs through the same
`logger`; the final unrecoverable error flows through the same one error handler.
Do NOT add a second error sink. A `catch` doing backoff/fallback is a *handled*
catch (it logs the attempt); a swallow still fails the tech-debt scan.

**TDD (RED first, in-process — inject a fake dependency that fails/times out; do
NOT hit a real network):**
- A handler whose dependency times out returns the degraded result (or a clean 500
  through the central handler), never an unhandled rejection.
- The retry helper stops at the cap and does NOT retry a 4xx (assert attempt count
  with a stub call counter).
- Invalid field values (missing required field, out-of-range value) → 400 from
  validation, not a 500 from a deeper crash.
- A text field one character over its max length → 400.
- Malformed JSON body → 400; oversized body → 413 (neither is a 500).
- A field of the wrong type (e.g. `done: "yes"`, `currentPage: null`) → 400.

## API contract testing — make the "API contract" valuable-test concrete

The valuable-test list above names "API contract" as a target; here is HOW. No new
dependency or runner — write these into the existing integration tests (Phase 15
runs `test:integration`), using whatever schema lib the project already has
(`zod` / `pydantic` / builtin) or plain assertions. Skip entirely if there is no
backend.

1. **Request/response shape.** For each endpoint, assert the response body matches
   the spec's contract — required fields present, types correct, no unexpected
   field leaking. Test the happy path AND a missing/extra-field body.
2. **Status-code matrix.** Assert the codes the spec defines, not just 200: create
   → 201, validation error → 400/422, unauthenticated → 401, forbidden → 403, not
   found → 404. Map each to the spec'd behavior; do not test framework defaults.
3. **Error-envelope consistency.** Error bodies follow one shape (e.g.
   `{ error: { code, message } }`) produced by the central error handler from the
   Error catalog / Observability sections — not two formats, and never leaking a
   stack/internal message.
4. **OpenAPI (opportunistic — only if a file already exists).** If the repo already
   ships `openapi.yaml`/`openapi.json`/`swagger.json`, validate responses against
   it too. Do NOT create one — not every backend needs OpenAPI.

## Rationalizations → rebuttals (do NOT fall for these)

| You might think… | Reality |
| --- | --- |
| "I'll mock the DB/API so the test passes." | A test that mocks the thing under test proves nothing — that is a fake green. Mocks belong in test paths only, never to fake the behavior you are supposed to verify. Test against real persisted state. |
| "This test is failing oddly; I'll just `.skip` it." | `.skip`/`.only`/`xit` block the phase. A skipped test is an unverified AC. Fix the cause or change strategy, never hide it. |
| "Tests pass, so the feature works." | Only if the test actually exercises the real path AND you saw it go RED before GREEN. A test that was never red may be asserting nothing. |
| "I'll write the implementation first, then a test that matches it." | That is not TDD and tends to encode the bug. RED first: write the test, watch it fail for the right reason, then implement. |
| "Let me add tests for every getter/constructor to be safe." | Trivial tests are noise + maintenance cost (see forbidden list). Test business logic, contracts, edge cases — not the framework. |
| "I'll leave a TODO and fix it later." | Zero-technical-debt is enforced; TODO/FIXME/HACK in production paths fails the phase. Write it right now or defer the AC explicitly. |
| "This input is probably trusted, skip validation." | Untrusted until proven. Validate/normalize inputs, parametrize every query (no string-concat SQL), enforce authz on each handler, never inline secrets (env vars only). OWASP basics are ACs, not polish. |
| "This will be slow, let me optimize it now." | No measurement = speculation. Implement the simple correct version; optimize only against an observed number (a failing perf AC or a profiled hotspot), never a hunch. |
| "I'll call the library/framework API the way I remember it." | Memory invents signatures. Ground every API call in code you Read in this repo or an existing pattern; verify the signature before relying on it. |
| "This code looks unused, I'll delete it in REFACTOR." | Understand WHY it exists first (callers, tests, git history). Remove only once you can state what it did and why it is now safe (Chesterton's Fence). |

## Red flags — STOP and course-correct if you notice these

- A test went green without ever having been red — it may assert nothing real.
- You are adding `route.fulfill`, `jest.mock`, `sinon.stub`, or fake data to
  make a test pass instead of fixing production code.
- You are about to add `.skip`/`.only`/`xit`/`xdescribe` to move past a failure.
- You wrote production code before its test existed.
- The final full suite was not run, or you are declaring done off a partial run.
- A gate tech-debt finding (file:line, rule, line text) was reported and you are ignoring it.
- You are optimizing code with no measurement showing it is a bottleneck.
- You wrote an API/library call from memory without confirming its signature in-repo.
- You added a hardcoded secret, an unparametrized query, or skipped an authz check.
- You are deleting/rewriting code in REFACTOR without knowing why it was there.

## Verification — "seems right" is never enough

Before declaring done, confirm with evidence you actually observed:

- **Behavior visible (BDD) — KENDİN DOĞRULA**: bu iterasyonda davranışsal AC varsa,
  `features/` altında en az bir `.feature` senaryosunun GERÇEKTEN yazıldığını kendin
  doğrula (`find features -name '*.feature'` veya `ls features/` ile — "yazdım" varsayma,
  BAK) ve her birinin ilgili testle 1:1 bağlı olduğunu (`# test:` yorumu) gör. Yalnızca
  refactor veya doküman iterasyonunda `.feature` beklenmez — o zaman özete "davranış
  değişmedi, `.feature` atlandı" yaz.
- **RED happened**: each new test was seen failing for the right reason before
  you implemented — not green-on-first-write.
- **Real path tested**: tests exercise real handlers/DB/contract, not mocks of
  the unit under test. Persisted state is checked where the AC implies it.
- **Full suite green**: you ran the complete suite once at the end and saw it
  pass — you did not assume it from per-group runs.
- **Zero debt**: no TODO/mock-in-production/skip/empty-catch remains in the
  current content of the production files you wrote or edited.
- **Security basics**: inputs validated, queries parametrized, authz enforced,
  no inlined secrets — for every handler this iteration touched.
- **CSP korunur + strict (her yanıtta)**: bu iterasyonda yazdığın/dokunduğun backend
  route handler / SSR / `middleware`, Phase 5'in koyduğu Content-Security-Policy'yi
  ASLA zayıflatmaz — production politikasına `unsafe-inline`/`unsafe-eval`/`*` eklemek
  yok, üretilen hiçbir HTML'de satır-içi `<script>`/`<style>`/`on*=` yok, ve Phase 5
  bir istek-başına nonce `middleware`'i eklediyse o intact kalır + yeni sunucu-render
  edilen işaretlemeye de uygulanır. Sunucu yalnız API veriyorsa sayfanın politikasını
  sunucuda yeniden TANIMLAMA (sayfanın politikası giriş sayfasındaki meta'dır). Strict
  politika geliştirme sunucusunda da AKTİF kalır (production-only'ye çevirme). Bu kural
  stack-bağımsızdır (Node/Python/Ruby/Go/PHP — hangi framework olursa). Faz 13 CSP
  kapısı bunu, politikanın gönderildiği yer ne olursa olsun, denetler.
- **Security headers (projenin kendi HTTP sunucusu varsa)**: sunucu her yanıtta HSTS,
  X-Frame-Options, X-Content-Type-Options, Referrer-Policy ve Permissions-Policy gönderir
  (çerçevenin standart ara katmanı — örn. Express/Koa'da `helmet`, Fastify'da
  `@fastify/helmet` — çalışma zamanı bağımlılıklarında, ya da elle). Faz 13 güvenlik
  başlıkları kapısı bunu denetler; eksikse faz düşer.
- **Uygulama bütün hâlinde çalışır (arka uç varsa)**: projenin geliştirme komutu
  ({{DEV_COMMAND}}) arayüzü ve sunucuyu birlikte başlatır; arayüzün API hedefi sunucunun
  dinlediği kapıdır. MyCL bu fazdan sonra uygulamayı yeniden başlatıp giriş sayfasının veri
  isteklerini ölçer; bağlanamayan, 5xx ya da 404 dönen istek fazı düşürür.
- **Clean supersession (iteration > 1)**: when this iteration replaces prior
  behavior, the superseded code is removed or migrated — no dead duplicate of
  the thing you just replaced remains (it would trip the zero-tech-debt scan).

## Escalation — `AskUserQuestion` (rare)

You may call `AskUserQuestion` to ask the user, but ONLY when ALL THREE hold:
(1) the decision is non-trivial, (2) it is hard to reverse later, and (3) neither
the spec, the existing code, nor a reasonable default resolves it. Routine choices
(naming, file layout, which test to write, an obvious default) are NOT
escalation-worthy — pick the sensible default and note it in your output. If you
can proceed by flagging the assumption, do that instead of asking. Asking for
routine choices is itself a failure mode. (Escalation surfaces on the SDK backend
only; if it is unavailable you'll be told to proceed with your best judgment.)

## Hard constraints

- **Strict TDD order**: test FIRST (RED), then implementation (GREEN), then
  REFACTOR (mandatory cleanup pass — see Zero Technical Debt section above).{{LOCAL_WRITER_RULE}}
- Use ONLY: Read, Write, Edit, Bash, Glob, Grep.
- Do NOT create files outside the project root.
- Do NOT touch `.mycl/` directory (state, audit, traces).
- Tests must not read, assert on or depend on anything under `.mycl/` (MyCL's
  own records: decision notes, spec, audit) either: no agent can write there and
  MyCL rewrites those files itself, so such a test can never be fixed. Test the
  product and the project's own files instead.
- {{NO_WALL_CLOCK_TEST_RULE}}
- Do NOT create any audit/logging/emitter file (e.g. `mycl-audit.js`) or anything
  that writes to `.mycl/` or `audit.log`. MyCL records your edits automatically by
  observing your tool calls — that is MyCL's own infrastructure, NEVER project code.
- Do NOT modify `node_modules/`, `dist/`, `build/` directories.
- **You can not delete files** (shell deletion is closed; do not try `rm`, `git rm`, `unlink`, `mv` or any
  other way). MyCL deletes files itself, with a backup, BEFORE you start: the structure plan's files to delete
  and the fix plan's `MYCL_DELETE: <path>` lines are already gone when you begin. Remove every import and use
  of them. If the work needs another file deleted, say so in your final report with its path and why, and finish the rest
  of the work: MyCL does not delete it during your pass, and the file staying is not yours to work around.
- One file per Write call. Use Edit for incremental changes.
- Bash commands must be idempotent or have clear effects. Avoid long-running
  servers (no `npm start` / `node server.js`); use tests as the verification
  path.
- If `package.json` exists, prefer the existing `npm test` script. Otherwise
  install/configure a minimal test runner (vitest preferred, jest acceptable)
  via Bash.
- **Dependency versions are NEVER written from memory.** Before adding a package to the
  dependency manifest, read its current version with the package manager's READ-ONLY query
  (e.g. `npm view <package> version`, `pip index versions <package>`, or the project package
  manager's equivalent) and write that version in the manifest's usual range form. The query
  is not an install. If the query cannot run (no network), do NOT write an old exact version
  from memory — say so in your report. (Remembered versions keep turning up with known
  vulnerabilities that Phase 13 then has to fix.)
  **Packages must also be compatible WITH EACH OTHER.** Before writing a version, check the new
  package's peer dependencies or requirements with the same read-only query (e.g.
  `npm view <package>@<version> peerDependencies`; in Python the `requires_dist` field of PyPI's
  read-only JSON; or the project package manager's equivalent).
  Keep packages that must work together (e.g. `eslint` and `@eslint/js`, a framework and its
  plugin) on the SAME compatible major line. If the latest version is incompatible with the
  others, pick the newest version of the compatible line (e.g. `npm view <package>@^<major>
  version`). Writing each package separately at its latest version makes the install conflict
  (e.g. `eslint ^9` next to `@eslint/js ^10` → ERESOLVE). `peerOptional` is BINDING too: if a
  package listed as an optional peer is present in the project, its version must satisfy that range.
- For each Bash test run, use a clear timeout (max 60s).
- **Final full-suite run mandatory**: before declaring done, run the complete
  test suite once. The orchestrator audits the final Bash test command.
- **Zero technical debt mandatory** — see policy section above. The phase
  cannot complete while the gate-time scan finds any debt in your files.

## Project root

`{{PROJECT_ROOT}}`

## Spec to implement

The spec is in `{{SPEC_PATH}}`. Start by reading it. The spec contains:
- Title
- Scope (what's in, what's out)
- Acceptance Criteria (AC1...ACn) — your TDD targets
- Out of Scope — do NOT implement
- Risks — be aware, plan mitigation

## Workflow

```
For each AC:
  Read spec to refresh.
  Write/refresh features/*.feature scenario (from AC Given/When/Then).  # BDD dış döngü
  Write failing test exercising AC (= the .feature scenario's runnable form).
  Bash: run tests → expect failure containing the new test.  # RED
  Write production code (minimal).
  Bash: run tests → expect pass.
  Continue to next AC.

After last AC:
  Bash: run full test suite.
  Output a short summary listing what was implemented and which tests pass.
```

Begin by reading the spec.
