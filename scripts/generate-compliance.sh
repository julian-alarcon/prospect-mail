#!/usr/bin/env bash
# Writes a CycloneDX SBOM and THIRD_PARTY_LICENSES.md into ./compliance/
# (gitignored). publish.yml attaches both to every GitHub release.
#
# Usage: ./scripts/generate-compliance.sh   (after npm ci)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/compliance"
mkdir -p "$OUT"
cd "$ROOT"

VERSION="$(node -p "require('./package.json').version")"
ELECTRON="$(node -p "require('electron/package.json').version")"

echo "→ CycloneDX SBOM"
# Full tree: Electron is a devDependency but it is the shipped runtime, so
# scanners need to see it. Build-only tools are flagged as development deps.
npx --yes @cyclonedx/cyclonedx-npm@7.0.1 \
  --output-format JSON --output-file "$OUT/prospect-mail.cdx.json"
node -e "const b=require('$OUT/prospect-mail.cdx.json'); if (b.bomFormat!=='CycloneDX') process.exit(1); console.log('  ' + b.components.length + ' components')"

echo "→ Third-party licenses (shipped dependencies)"
{
  echo "# Third-party licenses"
  echo
  echo "Prospect Mail ${VERSION} bundles the npm packages below and runs on Electron ${ELECTRON} (MIT)."
  echo "Electron's own Chromium and Node.js notices ship inside the app as \`LICENSES.chromium.html\`."
  echo
  npx --yes license-checker-rseidelsohn@5.0.1 --production --markdown \
    --excludePackages "prospect-mail@${VERSION}"
} >"$OUT/THIRD_PARTY_LICENSES.md"

echo "Done: $OUT/"
