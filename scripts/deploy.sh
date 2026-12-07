#!/usr/bin/env bash
# scripts/deploy.sh — Tauri bundle build + safe deploy to /Applications.
#
# v15.7 (2026-05-26): Production readiness madde 17 (rollback). Eski
# "MyCL Studio.app" varsa "MyCL Studio.app.prev" olarak yedeklenir; deploy
# fail ederse manuel restore mümkün: `mv .app.prev .app`.
#
# Akış:
#   1. orchestrator + frontend build (tsc)
#   2. Test (varsa --skip-tests ile atlanır)
#   3. Tauri bundle
#   4. Backup mevcut /Applications/MyCL Studio.app → .app.prev (varsa)
#   5. Yeni bundle'ı /Applications/ altına kopyala
#   6. Başarılıysa .app.prev korunur (bir sonraki deploy'da rotate)
#
# Derleme numarası: kaynak dosyaların özeti (hash) son kurulumdakiyle aynıysa
# derleme ATLANIR ve numara aynı kalır; değiştiyse numara 1 artar, yeniden derlenir.
# Numara uygulamanın CFBundleVersion alanına yazılır (Finder → Bilgi Al → Sürüm).
# Durum: .deploy-state (git dışı) — "<hash> <numara>".
#
# Usage:
#   scripts/deploy.sh           # full: build + test + deploy (değişiklik yoksa atlar)
#   scripts/deploy.sh --skip-tests
#   scripts/deploy.sh --force   # değişiklik olmasa da yeniden derle (numara artar)
#   scripts/deploy.sh --restore # rollback: .app.prev → .app

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_NAME="MyCL Studio.app"
APPS_DIR="/Applications"
CUR="$APPS_DIR/$APP_NAME"
PREV="$APPS_DIR/$APP_NAME.prev"
BUNDLE="$ROOT/src-tauri/target/release/bundle/macos/$APP_NAME"

cd "$ROOT"

# --restore flag — quick rollback path
if [[ "${1:-}" == "--restore" ]]; then
  if [[ ! -d "$PREV" ]]; then
    echo "❌ Backup yok: $PREV" >&2
    exit 1
  fi
  echo "🔄 Rollback: $PREV → $CUR"
  rm -rf "$CUR"
  mv "$PREV" "$CUR"
  echo "✅ Eski sürüm geri yüklendi. $PREV silindi."
  exit 0
fi

SKIP_TESTS=false
FORCE=false
for arg in "$@"; do
  case "$arg" in
    --skip-tests) SKIP_TESTS=true ;;
    --force) FORCE=true ;;
    *) echo "❌ Bilinmeyen seçenek: $arg" >&2; exit 1 ;;
  esac
done

# Kaynak özeti: uygulamanın içine giren her şey (dokümanlar, testler-dışı md, e2e, prototypes hariç).
STATE="$ROOT/.deploy-state"
HASH="$(git ls-files -co --exclude-standard -z -- src src-tauri orchestrator assets public \
  index.html package.json package-lock.json vite.config.ts tsconfig.json tsconfig.node.json 'müfettiş.md' \
  | sort -z | xargs -0 shasum | shasum | cut -d' ' -f1)"
LAST_HASH=""; NUMBER=0
if [[ -f "$STATE" ]]; then read -r LAST_HASH NUMBER < "$STATE" || true; NUMBER="${NUMBER:-0}"; fi

if [[ "$FORCE" != "true" && "$HASH" == "$LAST_HASH" ]]; then
  if [[ -d "$CUR" ]]; then
    echo "✅ Değişiklik yok — build $NUMBER zaten kurulu: $CUR"
    exit 0
  fi
  if [[ -d "$BUNDLE" ]]; then
    echo "♻️  Değişiklik yok — derlemeden build $NUMBER kuruluyor."
    cp -R "$BUNDLE" "$APPS_DIR/"
    echo "✅ Kuruldu: $CUR"
    exit 0
  fi
fi
NUMBER=$((NUMBER + 1))
echo "🔢 Yeni build numarası: $NUMBER"

echo "📦 Orchestrator build…"
npm --prefix orchestrator run build

if [[ "$SKIP_TESTS" != "true" ]]; then
  echo "🧪 Orchestrator tests…"
  npm --prefix orchestrator test
fi

echo "🏗  Tauri bundle build…"
npm run tauri build -- --config "{\"bundle\":{\"macOS\":{\"bundleVersion\":\"$NUMBER\"}}}"

if [[ ! -d "$BUNDLE" ]]; then
  echo "❌ Bundle bulunamadı: $BUNDLE" >&2
  exit 1
fi

# Backup mevcut sürüm
if [[ -d "$CUR" ]]; then
  echo "💾 Backup: $CUR → $PREV"
  rm -rf "$PREV"
  mv "$CUR" "$PREV"
fi

echo "🚀 Deploy: $BUNDLE → $CUR"
cp -R "$BUNDLE" "$APPS_DIR/"

echo "$HASH $NUMBER" > "$STATE"
echo "✅ Deploy OK (build $NUMBER)."
echo "   Yeni: $CUR"
if [[ -d "$PREV" ]]; then
  echo "   Önceki: $PREV (rollback: scripts/deploy.sh --restore)"
fi
