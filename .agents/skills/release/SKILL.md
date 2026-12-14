---
name: release
description: >-
  Use this skill when the user asks to cut a release, bump version, tag,
  cross-compile single-binary executables (Windows/macOS/Linux), or
  publish/upload binaries to GitHub Releases for SpriteForge (including /release).
---

# SpriteForge Pure-Go Single-Binary Release Runbook

Use this runbook whenever cutting a new SpriteForge release or rebuilding cross-platform binaries (`CGO_ENABLED=0`) for GitHub Releases.

> **Synchronization rule**: Identical copies of this `SKILL.md` live at `.agents/skills/release/SKILL.md`, `.claude/skills/release/SKILL.md`, and `.gemini/skills/release/SKILL.md`. Whenever one is updated, copy it identically to the other two (no symlinks so Windows/macOS/Linux checkouts stay compatible).

---

## Non-Negotiable Rules

1. **NEVER commit binaries or build outputs to Git**: `dist/`, `*.exe`, and `internal/webui/dist/*` (except `.gitkeep`) stay gitignored and are ONLY attached to GitHub Releases.
2. **All versions (`VERSION`, `package.json`, `packages/core/package.json`, `packages/web/package.json`) must stay in lockstep** via `.agents/skills/release/scripts/bump-version.mjs`.
3. **Always run `pnpm -r typecheck && pnpm web:build && pnpm test`** before tagging or building release binaries so the embedded Web UI (`internal/webui/dist/`) is fresh and all tests pass.
4. **Always clean `dist/`** (handled automatically by `scripts/build-all.sh`) so stale binaries are never uploaded.
5. **Verify `gh auth status`** before running `gh release` commands.

---

## Mode A — Cut a New Release

Use when creating a brand-new `vX.Y.Z` release from `main`.

### 1. Pre-flight Checks & Build Web UI
```bash
git status -s
gh auth status
pnpm -r typecheck
pnpm web:build
pnpm test
```
Stop if `git status -s` shows unexpected uncommitted changes or if any check fails.

### 2. Bump Version Across `VERSION` and JS Packages
Preview first, then apply:
```bash
node .agents/skills/release/scripts/bump-version.mjs <X.Y.Z> --dry-run
node .agents/skills/release/scripts/bump-version.mjs <X.Y.Z>
```
*(Skip this commit if `VERSION` and the `package.json` files already match `X.Y.Z` in your current release commit.)*

### 3. Cross-Compile All 5 OS Targets (`CGO_ENABLED=0`)
Build standalone binaries (`windows-amd64.exe`, `darwin-arm64`, `darwin-amd64`, `linux-amd64`, `linux-arm64`) + `dist/SHA256SUMS.txt` from any Linux/macOS host:
```bash
bash scripts/build-all.sh
```

Verify the native binary responds to `--version` and `--mcp` stdio `initialize` + `tools/list` (13 tools) before pushing/publishing:
```bash
./dist/spriteforge-linux-amd64 --version
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"release-check","version":"1.0"}}}\n{"jsonrpc":"2.0","method":"notifications/initialized","params":{}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}\n' | ./dist/spriteforge-linux-amd64 --mcp --data-dir /tmp/sf-release-check
```

### 4. Commit, Tag & Push
```bash
git add VERSION package.json packages/core/package.json packages/web/package.json
git commit -m "chore(release): v<X.Y.Z>"
git tag -a v<X.Y.Z> -m "Release v<X.Y.Z>"
git push origin main --follow-tags
```

### 5. Create GitHub Release
```bash
gh release create v<X.Y.Z> \
  dist/spriteforge-windows-amd64.exe \
  dist/spriteforge-darwin-arm64 \
  dist/spriteforge-darwin-amd64 \
  dist/spriteforge-linux-amd64 \
  dist/spriteforge-linux-arm64 \
  dist/SHA256SUMS.txt \
  --title "SpriteForge v<X.Y.Z> (Pure Go Single Binary)" \
  --generate-notes
```

### 6. Verify Release Assets
```bash
gh release view v<X.Y.Z> --json tagName,url,assets
git status -s
```

---

## Mode B — Re-upload / Patch Assets on an Existing Tag

If a release tag `vX.Y.Z` already exists and you need to rebuild or re-upload assets:

```bash
git fetch --tags
git checkout v<X.Y.Z>
pnpm install --frozen-lockfile
pnpm web:build
bash scripts/build-all.sh
gh release upload v<X.Y.Z> dist/spriteforge-* dist/SHA256SUMS.txt --clobber
gh release view v<X.Y.Z> --json tagName,url,assets
git checkout main
```
