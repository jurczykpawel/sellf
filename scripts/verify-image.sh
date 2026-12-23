#!/usr/bin/env bash
# Usage: scripts/verify-image.sh <version>
# Downloads the image manifest of a release, checks its signature with the key in
# this repository and prints the SELLF_IMAGE line for the .env of docker compose.
set -euo pipefail

VERSION="${1:-}"
VERSION="${VERSION#v}"
if ! [[ "$VERSION" =~ ^[0-9]{4}\.[0-9]{1,2}\.[0-9]+(-rc\.[0-9]+)?$ ]]; then
  echo "Usage: $0 <version>, for example 2026.12.6" >&2
  exit 1
fi
KEY="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/admin-panel/scripts/release-signing-key.pub.pem"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
for file in sellf-image.manifest sellf-image.manifest.sig; do
  curl -fsSL --max-filesize 65536 -o "$TMP/$file" \
    "https://github.com/jurczykpawel/sellf/releases/download/v$VERSION/$file"
done
openssl pkeyutl -verify -pubin -inkey "$KEY" -rawin \
  -in "$TMP/sellf-image.manifest" -sigfile "$TMP/sellf-image.manifest.sig" >&2
if ! grep -qx "version=$VERSION" "$TMP/sellf-image.manifest"; then
  echo "The signed manifest is for another version than $VERSION" >&2
  exit 1
fi
IMAGE="$(sed -n 's/^image=//p' "$TMP/sellf-image.manifest")"
if ! [[ "$IMAGE" =~ ^ghcr\.io/jurczykpawel/sellf@sha256:[0-9a-f]{64}$ ]]; then
  echo "The signed manifest holds no image address" >&2
  exit 1
fi
printf 'SELLF_IMAGE=%s\n' "$IMAGE"
