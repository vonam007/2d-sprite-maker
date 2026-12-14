#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

GO_BIN="${GO_BIN:-$(command -v go || echo /usr/local/go/bin/go)}"
if [[ ! -x "$GO_BIN" ]]; then
  echo "Error: Go binary not found at $GO_BIN" >&2
  exit 1
fi

VERSION="$(tr -d '[:space:]' < "$ROOT_DIR/VERSION")"
if [[ -z "$VERSION" ]]; then
  echo "Error: VERSION file is empty" >&2
  exit 1
fi

echo "Building SpriteForge v${VERSION} using ${GO_BIN}..."

if [[ ! -f "internal/webui/dist/index.html" ]]; then
  echo "Web UI bundle missing in internal/webui/dist; running pnpm web:build..."
  pnpm web:build
fi

rm -rf dist
mkdir -p dist

LDFLAGS="-s -w -X main.Version=${VERSION}"

build_target() {
  local goos="$1"
  local goarch="$2"
  local out="$3"
  echo "  -> ${goos}/${goarch} => dist/${out}"
  CGO_ENABLED=0 GOOS="$goos" GOARCH="$goarch" \
    "$GO_BIN" build -trimpath -ldflags="$LDFLAGS" -o "dist/${out}" ./cmd/spriteforge
}

build_target windows amd64 "spriteforge-windows-amd64.exe"
build_target darwin  arm64 "spriteforge-darwin-arm64"
build_target darwin  amd64 "spriteforge-darwin-amd64"
build_target linux   amd64 "spriteforge-linux-amd64"
build_target linux   arm64 "spriteforge-linux-arm64"

(
  cd dist
  sha256sum spriteforge-* > SHA256SUMS.txt
)

ls -lh dist/
