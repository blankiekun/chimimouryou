#!/bin/bash
# Builds the published standalone site into apps/web/build: the app (VITE_EDITION=standalone), the
# analysis tools, JMdict, VNBox with its hooks, the VN OCR models and the theme guide. Used by the Pages workflow
# (deploy/pages/pages.yml) and the VPS workflow (.github/workflows/vps-site.yml).
# Run after `pnpm install`. Environment:
#   VITE_BASE_PATH     the site's address, e.g. https://chimireader.blankie.moe (required)
#   VITE_CANONICAL_URL the address search engines should list, when it isn't this one (optional)
#   VITE_GDRIVE_CLIENT_ID, VITE_GDRIVE_CLIENT_SECRET  Google Drive sync (optional)
#   VNBOX_CACHE        a folder kept between runs for VNBox's ~125 MB of zips (default: a new temp dir)
# Needs Rust (rustup) besides what scripts/analysis-tools/build.sh and scripts/vnbox/build.sh need.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${VITE_BASE_PATH:?Set VITE_BASE_PATH to the site address}"

VITE_EDITION=standalone VITE_STORAGE_ROOT_NAME=chimi-reader-data pnpm build
# /version.txt names the commit, as in the server edition (scripts/deploy.sh, the web image).
git describe --tags --always --long --dirty > apps/web/build/version.txt

# Settings → Analysis tools: Sudachi (wasm), Pyodide and yurigana, built from source (~10 min).
rustup target add wasm32-unknown-unknown
scripts/analysis-tools/build.sh

# Settings → Dictionary's one-tap JMdict (EDRDG, CC BY-SA 4.0, see NOTICE), served same-origin.
mkdir -p apps/web/build/dictionaries
scripts/fetch-jmdict.sh apps/web/build/dictionaries/JMdict_english.zip

# VNBox (Windows games) and its root fs, served same-origin (release assets have no CORS).
# build.sh keeps the zips in VNBOX_CACHE that still pass their sums.
vnbox=${VNBOX_CACHE:-$(mktemp -d)}
VNBOX_OUT="$vnbox" scripts/vnbox/build.sh
mkdir -p apps/web/build/vn
cp -r "$vnbox" apps/web/build/vn/vnbox
# vita-vn-ocr's models for the VN overlay (GPL-3.0-or-later, non-commercial), served the same way.
VN_OCR_OUT=apps/web/build/vn/ocr scripts/vn-ocr/fetch.sh

# For search engines: the public pages with text of their own, under the canonical address.
site=${VITE_CANONICAL_URL:-$VITE_BASE_PATH}
printf 'User-agent: *\nAllow: /\nSitemap: %s/sitemap.xml\n' "$site" > apps/web/build/robots.txt
{
  echo '<?xml version="1.0" encoding="UTF-8"?>'
  echo '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
  for page in about word-test hard-word-test; do echo "  <url><loc>$site/$page</loc></url>"; done
  echo '</urlset>'
} > apps/web/build/sitemap.xml

# Settings → Themes links to the theme guide (the web image copies it the same way).
cp themes.md apps/web/build/themes.md

# No file from server/ in the published site (the engine it needs lives in engine/).
python3 scripts/check-standalone-artifact.py apps/web/build
