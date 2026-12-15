#!/usr/bin/env bash
# scripts/check.sh — Tek doğruluk kaynağı: yayın/geliştirme gate'i.
#
# Hem yerel (`npm run check`) hem CI (.github/workflows/check.yml) BUNU çağırır.
# Herhangi bir kontrol başarısızsa exit 1 → push/CI kırmızı, gürültüyle patlar.
# Yeni kontrol eklemek = buraya bir blok; tek artefakt, çürüyen state tablosu yok.

set -uo pipefail
cd "$(dirname "$0")/.."

fail=0
skipped=0
step() { printf '\n── %s ──\n' "$1"; }
ok()   { printf '  ✓ %s\n' "$1"; }
skip() { printf '  ⏭ %s\n' "$1"; skipped=$((skipped + 1)); }
bad()  { printf '  ✗ %s\n' "$1"; fail=1; }

step "1/10 Orchestrator build (tsc)"
if npm --prefix orchestrator run build; then ok "build temiz"; else bad "orchestrator build"; fi

step "2/10 Orchestrator testleri (vitest)"
if npm --prefix orchestrator test; then ok "testler yeşil"; else bad "orchestrator test"; fi

step "3/10 Frontend tip kontrolü (tsc --noEmit)"
if npx tsc --noEmit; then ok "frontend typecheck temiz"; else bad "frontend typecheck"; fi

# Pattern'ler bu dosyada da geçtiği için taramadan check.sh + lockfile hariç tutulur.
EXCL=(':(exclude)scripts/check.sh' ':(exclude)package-lock.json')

step "4/10 Sızıntı taraması (secret dosya / gerçek anahtar)"
secrets=$(git ls-files | grep -iE 'secrets\.json|auth\.json|(^|/)\.env$|\.key$|\.pem$' || true)
skant=$(git grep -nE "sk-ant-[A-Za-z0-9]{6}" -- . "${EXCL[@]}" 2>/dev/null \
        | grep -viE "test|placeholder|redact|SECRET_KEY_RE" || true)
if [ -z "$secrets" ] && [ -z "$skant" ]; then
  ok "sızıntı yok"
else
  bad "sızıntı bulundu"
  [ -n "$secrets" ] && { echo "    secret dosya:"; echo "$secrets" | sed 's/^/      /'; }
  [ -n "$skant" ]   && { echo "    olası anahtar:"; echo "$skant" | sed 's/^/      /'; }
fi

# Not: "Opus 4.7" gibi model isimleri DESEN DEĞİL — "ultracode yalnızca Opus
# 4.7/4.8'de geçerli" gibi meşru/doğru kullanımlar var (false positive olur).
# Yalnızca tartışmasız eskimiş sürüm/mimari banner'ları taranır.
step "5/10 Eski-iddia taraması (aktif/tracked dosyalar)"
stale=$(git grep -lE "20 Faz|20-phase|MIMARI YASAKLARI|126 test|v1[34] —" -- . "${EXCL[@]}" 2>/dev/null || true)
if [ -z "$stale" ]; then ok "eski iddia yok"; else bad "eski iddia bulundu"; echo "$stale" | sed 's/^/      /'; fi

# Custom semgrep kuralları (güvenlik=Faz 13, kod-kalite=Faz 10) bozuksa runner
# tool_error_codes ile SESSİZCE skip eder → gate sessizce düşer. O yüzden YAML'ları
# validate et. semgrep yoksa (CI'da kurulu olmayabilir) ATLA — eksik araç CI'yı KIRMASIN
# (bu bir geliştirme-zamanı drift guard'ı; gerçek tarama runtime'da Faz 10/13'te).
step "6/10 Custom semgrep kuralları (güvenlik + kod-kalite; --validate, varsa)"
if command -v semgrep >/dev/null 2>&1; then
  if semgrep --validate --config assets/security-rules/ >/dev/null 2>&1; then
    ok "custom güvenlik kuralları geçerli (Faz 13)"
  else
    bad "assets/security-rules/ — geçersiz semgrep kuralı (Faz 13 güvenlik gate'i sessizce düşer)"
  fi
  if semgrep --validate --config assets/quality-rules/ >/dev/null 2>&1; then
    ok "custom kod-kalite kuralları geçerli (Faz 10)"
  else
    bad "assets/quality-rules/ — geçersiz semgrep kuralı (Faz 10 kod-kalite gate'i sessizce düşer)"
  fi
  # 2026-11-29 (prompt 55; prompt 91 Python): hata yutma kurallarının davranış kilidi. Örnek dosyada işaret satırının
  # (EXPECT_FINDING_NEXT_LINE) bir altındaki satırlar raporlanmalı, başka hiçbir satır raporlanmamalı.
  for pair in "swallowed-error.js:mycl-swallowed-error-js" "swallowed-error.py:mycl-swallowed-error-python"; do
    fx="scripts/semgrep-fixtures/${pair%%:*}"
    rid="${pair#*:}"
    want=$(awk '/EXPECT_FINDING_NEXT_LINE/ && !/MARK =/ {print NR+1}' "$fx")
    got=$(semgrep --metrics=off --quiet --json --config assets/quality-rules/code-quality.yml "$fx" 2>/dev/null \
          | RID="$rid" node -e 'let s="";process.stdin.on("data",(d)=>{s+=d}).on("end",()=>{const r=(JSON.parse(s||"{}").results)||[];const l=[...new Set(r.filter((x)=>String(x.check_id).endsWith(process.env.RID)).map((x)=>x.start.line))].sort((a,b)=>a-b);console.log(l.join(" "))})' 2>/dev/null)
    if [ -n "$(echo $want)" ] && [ "$(echo $got)" = "$(echo $want)" ]; then
      ok "hata yutma kuralı ($rid) örnek dosyada beklenen satırları raporluyor (Faz 10)"
    else
      bad "$rid davranışı değişti — beklenen satırlar: $(echo $want) | raporlanan: $(echo $got) ($fx)"
    fi
  done
elif [ -n "${CI:-}" ]; then
  # CI tek zorlayıcı kat: orada atlamak "doğrulandı" demek olurdu. Kurulum adımı check.yml'de.
  bad "semgrep CI'da kurulu değil — kural doğrulaması koşamadı (check.yml 'Install semgrep' adımına bak)"
else
  skip "semgrep yok — kural doğrulaması ATLANDI (CI'da koşar; yerelde: pipx install semgrep)"
fi

# setup.sh "kopyala/clone → çalışır" sözleşmesini taşır. Kod yeni bir dış araç eklerse
# (toolInstalled("X")) setup.sh onu kurmuyorsa burada PATLAR → "eksik kalmasın" otomasyonu.
step "7/10 setup.sh dış-araç kapsamı (eksik kalmasın)"
req=$(grep -rhoE 'toolInstalled\("[a-z0-9_-]+"\)' orchestrator/src 2>/dev/null \
      | sed -E 's/.*"([a-z0-9_-]+)".*/\1/' | sort -u)
req="$req semgrep gitleaks playwright cargo node osv-scanner"  # toolInstalled kullanmayan sabit baz araçlar
miss=""
for t in $req; do grep -qw "$t" setup.sh 2>/dev/null || miss="$miss $t"; done
if [ -z "$miss" ]; then
  ok "setup.sh tüm dış araçları kapsıyor ($(echo $req | tr ' ' ',' ))"
else
  bad "setup.sh eksik araç(lar):$miss — setup.sh'e kurulum ekle (yeni makine bunlarsız çalışmaz)"
fi

# YZLLM 2026-09-12: "aracın tek dile bağlı olma ihtimalini ortadan kaldır."
# Bir kalite BOYUTU yalnız bazı stack profillerinde tanımlıysa, o boyut geri kalan stack'lerde HİÇ
# ölçülmez ve bu sessizce olur (adli denetim: `simplify` 19 profilin 4'ünde vardı, Faz 11 cave'in 94
# iterasyonunda bir kez bile koşmadı). Kural: profil komutu her stack'te tanımlı DEĞİLSE, o fazın
# stack bağımsız bir taban taraması (extra_scans + run_extras_when_main_skipped) olmak ZORUNDA.
step "8/10 kapı boyutları stack bağımsız mı (tek dile bağlanma yasağı)"
gaps=""
# YALNIZ ÖLÇÜM komutları (scan_cmd). `fix_cmd` bir onarım aracıdır — yokluğu "boyut ölçülmedi"
# demek değil, "otomatik onaramıyorum" demektir; onu boşluk saymak yanlış alarm olurdu.
for key in $(grep -oE 'scan_cmd: \{ type: "profile_key", key: "[a-z_]+"' orchestrator/src/phase-registry.ts | sed -E 's/.*key: "([a-z_]+)".*/\1/' | sort -u); do
  missing=0
  for prof in assets/profiles/*.json; do
    node -e "
      const c = require('./$prof');
      const cmds = c.commands ?? c;
      process.exit(cmds['$key'] ? 0 : 1);
    " 2>/dev/null || missing=1
  done
  [ "$missing" -eq 0 ] && continue                      # her stack'te tanımlı → sorun yok
  # Boşluk var → o boyutun stack bağımsız tabanı olmalı.
  if ! grep -q "run_extras_when_main_skipped" <(awk "/key: \"$key\"/,/^    },\$/" orchestrator/src/phase-registry.ts); then
    gaps="$gaps $key"
  fi
done
if [ -z "$gaps" ]; then
  ok "her kapı boyutu ya tüm stack'lerde tanımlı ya da stack bağımsız tabanı var"
else
  bad "tek dile/stack'e bağlı boyut(lar):$gaps — stack bağımsız taban tarama ekle (extra_scans + run_extras_when_main_skipped)"
fi

# 2026-11-29 (koşu 51): yazarken `\b` kaçışı tek bayta (0x08) dönüştü; kaynakta görünmeyen bayt bir kalıbı öldürdü,
# yalnız bir test yakaladı. İzlenen kaynak ve şablonlarda ham denetim karakteri (sekme, LF, CR hariç) olmamalı;
# bilinçli kullanım kaçış dizisiyle yazılır ("\0", "\x1f").
step "9/10 Ham denetim karakteri taraması (kaynak + şablon)"
ctrl=$(git ls-files -z -- 'orchestrator/src/*.ts' 'orchestrator/*.mjs' 'orchestrator/test/*.ts' 'assets/templates/*.md' \
       | xargs -0 perl -ne 'print "$ARGV:$.\n" if /[\x00-\x08\x0B\x0C\x0E-\x1F]/; close ARGV if eof' 2>/dev/null || true)
if [ -z "$ctrl" ]; then
  ok "ham denetim karakteri yok"
else
  bad "ham denetim karakteri bulundu (kaçış dizisiyle yaz: \\b, \\0, \\x1f):"
  echo "$ctrl" | sed 's/^/      /'
fi

# 2026-12-15 (prompt 258, Ümit): MyCL'in kendi kaynağında yorum ve boş satırlar çıkınca hiçbir fonksiyon 200 kod satırını
# geçemez. Bugün geçen 30 işlev betiğin içindeki listede bugünkü boyunda dondurulur; liste büyüyemez. Atlama dalı yok.
# Yalnız MyCL'in kendi kodu ölçülür (prototypes/ hariç); hedef projelerin kapılarına bu sınır eklenmez.
# Prompt 259 (Ümit): 80 kod satırını geçen fonksiyon kendi dosyasında durur; bir dosyada en çok bir büyük birim.
# Bugün birden çok büyük birim taşıyan 13 dosya betiğin içindeki ikinci listede dondurulur.
step "10/10 Fonksiyon boyu (en çok 200 kod satırı; 80'i geçen fonksiyon kendi dosyasında)"
if node scripts/function-size.mjs; then
  ok "iki kural da tutuyor: 200 satır sınırı ve dosya başına tek büyük birim"
else
  bad "fonksiyon 200 kod satırını geçti, bir dosyaya ikinci büyük birim (80'i geçen fonksiyon) eklendi ya da dondurulmuş listelerden biri güncel değil (yukarıdaki ✗ satırları)"
fi

printf '\n'
if [ "$fail" -eq 0 ] && [ "$skipped" -gt 0 ]; then
  # Atlanan adım "geçti" DEĞİL: özet satırı bunu saklamasın (CI'da atlama yoktur, orada adım koşar ya da kırmızıdır).
  echo "✅ check: GEÇTİ — ama $skipped adım ATLANDI (yukarıdaki ⏭ satırı); tam doğrulama CI'da"
elif [ "$fail" -eq 0 ]; then
  echo "✅ check: HEPSİ GEÇTİ"
else
  echo "❌ check: BAŞARISIZ — yukarıdaki ✗ satırlarını düzelt"
fi
exit "$fail"
