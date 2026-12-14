---
name: release
description: >-
  Use this skill when the user asks to cut a release, bump version, tag, build
  desktop installers (Windows/macOS/Linux), or publish/upload binaries to
  GitHub Releases for SpriteForge (including /release).
---

# SpriteForge Multi-OS Manual Release Runbook

Use this runbook whenever cutting a new SpriteForge release or attaching another OS installer build to an existing GitHub Release tag.

> **Synchronization rule**: Identical copies of this `SKILL.md` live at `.agents/skills/release/SKILL.md`, `.claude/skills/release/SKILL.md`, and `.gemini/skills/release/SKILL.md`. Whenever one is updated, update all three copies (no symlinks so Windows/macOS/Linux checkouts stay compatible).

---

## Non-Negotiable Rules

1. **NEVER commit installers or build outputs to Git**: `.exe`, `.dmg`, `.AppImage`, `.deb`, `.zip`, `.blockmap`, `dist/`, and `packages/desktop/release/` stay gitignored and are ONLY attached to GitHub Releases.
2. **All 5 `package.json` files must share the exact same version** via `.agents/skills/release/scripts/bump-version.mjs`.
3. **Always run typechecks, builds, and tests** before tagging or publishing.
4. **Always clean `packages/desktop/release/`** before building so stale installers from an earlier version are never uploaded.
5. **Verify `gh auth status`** before running `gh release` commands.

---

## Mode A — Cut a New Release (First OS)

Use when creating a brand-new `vX.Y.Z` release from `main`.

### 1. Pre-flight Checks
```bash
git status -s
gh auth status
pnpm -r typecheck
pnpm build
pnpm test
```
Stop if `git status -s` shows unexpected uncommitted changes or if any check fails.

### 2. Bump Version Across All Packages
Preview first, then apply:
```bash
node .agents/skills/release/scripts/bump-version.mjs <X.Y.Z> --dry-run
node .agents/skills/release/scripts/bump-version.mjs <X.Y.Z>
```

### 3. Commit Version Bump & Create Annotated Tag
```bash
git add package.json packages/core/package.json packages/server/package.json packages/web/package.json packages/desktop/package.json
git commit -m "chore(release): v<X.Y.Z>"
git tag -a v<X.Y.Z> -m "Release v<X.Y.Z>"
```
*(If cutting the initial release where version is already `X.Y.Z` in the initial commit, skip the bump commit and only create the annotated tag `v<X.Y.Z>`.)*

### 4. Clean & Build Installer for Current OS
Run the build command matching the current machine OS:
- **Linux**:
  ```bash
  rm -rf packages/desktop/release && pnpm desktop:build:linux
  ```
- **Windows (PowerShell / Bash)**:
  ```bash
  rm -rf packages/desktop/release && pnpm desktop:build:win
  ```
- **macOS**:
  ```bash
  rm -rf packages/desktop/release && pnpm desktop:build:mac
  ```

Verify the bundled `mcp-stdio.cjs` responds to MCP `initialize` + `tools/list` (13 tools) before uploading:
```bash
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"release-check","version":"1.0"}}}\n{"jsonrpc":"2.0","method":"notifications/initialized","params":{}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}\n' | node packages/desktop/dist/mcp-stdio.cjs
```

### 5. Push Branch & Tag + Create GitHub Release
```bash
git push origin main --follow-tags
```
Collect built installer artifacts in `packages/desktop/release/` (`.AppImage`, `.deb` on Linux; `.exe` on Windows; `.dmg`, `.zip` on macOS — skip `.blockmap` and unpacked `*-unpacked/` folders) and create the release:
```bash
gh release create v<X.Y.Z> <artifact-files...> --title "SpriteForge v<X.Y.Z>" --generate-notes
```

### 6. Verify Release Assets
```bash
gh release view v<X.Y.Z> --json tagName,url,assets
git status -s
```

---

## Mode B — Attach Another OS Build to an Existing Release

Run this on a Windows, macOS, or Linux machine after Mode A already created `v<X.Y.Z>`:

1. Ensure a clean working tree and check out the exact release tag:
   ```bash
   git fetch --tags
   git checkout v<X.Y.Z>
   pnpm install --frozen-lockfile
   ```
2. Clean & build for the current OS:
   - Windows: `rm -rf packages/desktop/release && pnpm desktop:build:win`
   - macOS: `rm -rf packages/desktop/release && pnpm desktop:build:mac`
   - Linux: `rm -rf packages/desktop/release && pnpm desktop:build:linux`
3. Upload installers onto the existing release:
   ```bash
   gh release upload v<X.Y.Z> <artifact-files...> --clobber
   ```
4. Verify all OS assets appear on the release:
   ```bash
   gh release view v<X.Y.Z> --json tagName,url,assets
   ```
5. Switch back to `main` when done: `git checkout main`.
