# AGENTS.md — SpriteForge Agent Guidelines

Project instructions for AI coding agents (Antigravity, Gemini CLI, Codex, and compatible tools).

## Monorepo Layout
- `packages/core` (`@sprite-maker/core`) — Pure TypeScript pixel-art engine: `PixelBuffer` + PackBits RLE (`rle1:`), 21 `DrawOp` primitives, ASCII RLE + `mirrorX`, CIELAB background removal (`auto`, `color-key`, `magic-wand`, `checkerboard`, `saliency`), Median Cut quantization + Bayer/Floyd-Steinberg dithering, composite artboard rendering with cycle protection, procedural animation effects, `gifenc` GIF89a + sprite sheet export.
- `packages/server` (`@sprite-maker/server`) — Disk-persisted `ProjectStore`, pure-JS image codecs (`pngjs`, `jpeg-js`, `omggif`), Express REST API + WebSocket live sync + 13 low-token MCP tools (`mcp-tools.ts`), Streamable HTTP `/mcp`, and stdio MCP bridge (`mcp-stdio.ts`).
- `packages/web` (`@sprite-maker/web`) — React 19 + Vite + Zustand + Tailwind v4 Pixel Studio UI (optional browser `@imgly/background-removal` AI segmentation).
- `packages/desktop` (`@sprite-maker/desktop`) — Cross-platform Electron app (`Windows`, `macOS`, `Linux`) bundling `main.cjs`, `preload.cjs`, `dist/web`, and `resources/mcp-stdio.cjs` via `esbuild` + `electron-builder`.

## Architecture & Safety Invariants
1. **Zero Native Binaries**: Do NOT add `sharp` or other native C++/node-gyp packages to `packages/server` or `packages/core`. Keep image codecs 100% pure JS so Windows/macOS/Linux builds work without ABI mismatches.
2. **Stdio-First Zero-Port-Conflict MCP**:
   - Desktop app binds its internal Express server to `127.0.0.1` on an **ephemeral port (`port: 0`)** and writes `<workspace>/.runtime.json`.
   - `mcp-stdio` opens **0 ports**; it dynamically checks `<dataDir>/.runtime.json` and forwards to the live server when running or falls back directly to disk `ProjectStore(dataDir)`.
   - Never write to `stdout` (`console.log`) in `packages/core` or `packages/server` — use `console.error` only so stdio JSON-RPC stays clean.
3. **Never Commit Build Artifacts or Installers**: `dist/`, `release/`, `packages/desktop/release/`, `*.exe`, `*.dmg`, `*.AppImage`, `*.deb`, `data/projects/` must stay gitignored.
4. **Keep `/release` Skill Synced**: The `/release` skill lives in three copies for cross-agent compatibility:
   - `.agents/skills/release/SKILL.md`
   - `.claude/skills/release/SKILL.md`
   - `.gemini/skills/release/SKILL.md`
   If you modify one, update all three identically (and avoid symlinks so Windows checkouts work cleanly).

## Verification Commands
```bash
pnpm -r typecheck   # Typecheck core, server, web, desktop
pnpm build          # Compile core, server, and web
pnpm test           # Run Vitest unit & integration suites
pnpm desktop:bundle # Bundle Electron main.cjs, preload.cjs, mcp-stdio.cjs, web/dist
```

## Manual 3-OS Release Workflow (`/release`)
Installers are built locally on each target OS (Linux, Windows, macOS) and uploaded to GitHub Releases (`gh release`), never committed to Git. Use the `/release` skill (`.agents/skills/release/SKILL.md`) for full step-by-step instructions:

1. **Pre-flight**: Confirm clean git tree (`git status -s`), `gh auth status`, and passing `pnpm -r typecheck && pnpm build && pnpm test`.
2. **Bump version** (when starting a new version):
   ```bash
   node .agents/skills/release/scripts/bump-version.mjs <X.Y.Z>
   git add package.json packages/*/package.json
   git commit -m "chore(release): v<X.Y.Z>"
   git tag -a v<X.Y.Z> -m "Release v<X.Y.Z>"
   ```
3. **Build for current OS** (clean `packages/desktop/release/` first):
   - Linux: `rm -rf packages/desktop/release && pnpm desktop:build:linux`
   - Windows: `rm -rf packages/desktop/release && pnpm desktop:build:win`
   - macOS: `rm -rf packages/desktop/release && pnpm desktop:build:mac`
4. **Publish or attach to GitHub Release**:
   - First OS: `git push origin main --follow-tags` then `gh release create v<X.Y.Z> <artifacts...> --title "SpriteForge v<X.Y.Z>" --generate-notes`
   - Additional OS on another machine: `git fetch --tags && git checkout v<X.Y.Z>`, build that OS, then `gh release upload v<X.Y.Z> <artifacts...> --clobber`
5. **Verify**: `gh release view v<X.Y.Z> --json tagName,url,assets`.
