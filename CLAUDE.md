# CLAUDE.md — SpriteForge Guide for Claude Code

## Project Overview
SpriteForge is a cross-platform 2D pixel art, multi-frame animation, composite scene, and ultra-low-token AI MCP studio (`pnpm` monorepo):
- `packages/core` (`@sprite-maker/core`) — PixelBuffer, PackBits RLE (`rle1:`), 21 drawing ops (`paint_ascii`, `draw_batch`), CIELAB background removal, Median Cut quantization + dithering, composite compositor with cycle protection, procedural animation effects, GIF89a & sprite sheet export.
- `packages/server` (`@sprite-maker/server`) — Disk-persisted `ProjectStore`, pure-JS image codecs (`pngjs`, `jpeg-js`, `omggif`), Express + WS + 13 MCP tools + zero-port stdio bridge (`mcp-stdio.ts`).
- `packages/web` (`@sprite-maker/web`) — React 19 + Vite + Zustand + Tailwind v4 UI (`@imgly/background-removal` lazy-loaded in browser).
- `packages/desktop` (`@sprite-maker/desktop`) — Electron + `electron-builder` desktop wrapper (`Windows`, `macOS`, `Linux`) bundling `main.cjs`, `preload.cjs`, `dist/web`, and `resources/mcp-stdio.cjs` via `esbuild`.

## Critical Rules
- **No native binary dependencies** (`sharp` was replaced by pure-JS `pngjs`/`jpeg-js`/`omggif`). Keep `packages/core` and `packages/server` 100% pure JS/TS.
- **No `console.log` in `core` or `server`** — always use `console.error` so stdio MCP JSON-RPC is never corrupted.
- **Stdio-first MCP**: Desktop server binds `127.0.0.1:0` (ephemeral random port) and writes `<workspace>/.runtime.json`. `mcp-stdio` opens no ports and bridges dynamically when the app is open.
- **Never commit installers or `dist/`** to Git (`.exe`, `.dmg`, `.AppImage`, `.deb`, `packages/desktop/release/` stay gitignored).

## Commands
- `pnpm dev` — Run backend (`:3456`) and Vite UI (`:5173`)
- `pnpm desktop:dev` — Run Electron app locally
- `pnpm -r typecheck` — Typecheck all 4 packages
- `pnpm build` — Build `core`, `server`, and `web`
- `pnpm test` — Run all Vitest tests (`core` + `server`)
- `pnpm desktop:bundle` — Bundle Electron runtime (`main.cjs`, `preload.cjs`, `mcp-stdio.cjs`)

## Release Procedure (`/release`)
Use the `/release` skill (`.claude/skills/release/SKILL.md`; keep synchronized with `.agents/skills/release/SKILL.md` and `.gemini/skills/release/SKILL.md`).

Summary:
1. Run `pnpm -r typecheck && pnpm build && pnpm test`.
2. Bump all 5 `package.json` files in lockstep: `node .agents/skills/release/scripts/bump-version.mjs <X.Y.Z>`.
3. Commit (`chore(release): v<X.Y.Z>`) and tag (`git tag -a v<X.Y.Z> -m "Release v<X.Y.Z>"`), then `git push origin main --follow-tags`.
4. Clean `packages/desktop/release/` and build the current OS installer (`pnpm desktop:build:linux`, `pnpm desktop:build:win`, or `pnpm desktop:build:mac`).
5. Publish (`gh release create v<X.Y.Z> <artifacts...>`) or attach another OS's build (`gh release upload v<X.Y.Z> <artifacts...> --clobber`), then verify with `gh release view v<X.Y.Z>`.
