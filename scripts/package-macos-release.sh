#!/usr/bin/env bash
# Mengemas "Muse Hub.app" menjadi zip rilis macOS beserta berkas checksum
# SHA-256 pendampingnya. Updater macOS hanya memasang paket zip yang checksum
# pendampingnya ("<nama zip>.sha256") ada di rilis dan cocok; tanpa berkas itu
# pembaruan otomatis dibatalkan (fail-closed). Unggah KEDUA berkas ke Release.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_PATH="${1:-$ROOT_DIR/dist/Muse Hub.app}"
VER="${2:-$(node -p "require('$ROOT_DIR/package.json').version")}"
ARCH="$(uname -m)"
OUT_DIR="${3:-$ROOT_DIR/dist/release-${VER}}"
ZIP_NAME="Muse-Hub-${VER}-macOS-${ARCH}.zip"
OUT_ZIP="$OUT_DIR/$ZIP_NAME"

if [ ! -d "$APP_PATH" ]; then
  echo "App bundle not found: $APP_PATH (jalankan scripts/build-app.sh dulu)" >&2
  exit 1
fi
if ! command -v ditto >/dev/null 2>&1; then
  echo "ditto tidak ditemukan; skrip ini hanya berjalan di macOS" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
rm -f "$OUT_ZIP" "$OUT_ZIP.sha256"

# --keepParent: zip berisi folder "Muse Hub.app" di tingkat teratas, sesuai
# yang dicari updater setelah ekstraksi.
ditto -c -k --keepParent "$APP_PATH" "$OUT_ZIP"

# Format sama dengan workflow Windows: "<64 hex>  <nama berkas>" tanpa newline akhir.
HASH="$(shasum -a 256 "$OUT_ZIP" | awk '{print $1}')"
printf '%s  %s' "$HASH" "$ZIP_NAME" > "$OUT_ZIP.sha256"

echo "Built macOS zip: $OUT_ZIP ($(du -sh "$OUT_ZIP" | awk '{print $1}'))"
echo "SHA256: $HASH"
echo "Unggah ke GitHub Release: $ZIP_NAME dan $ZIP_NAME.sha256"
