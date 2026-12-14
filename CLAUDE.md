# CLAUDE.md — SpriteForge Guide for Claude Code

## Project Overview
SpriteForge v2 is a **Pure Go (`CGO_ENABLED=0`) single-binary** 2D pixel art, multi-frame animation, composite scene, and ultra-low-token AI MCP studio (`~11 MB` standalone binary embedding the React Studio UI):
- `cmd/spriteforge` — Single executable for both GUI/HTTP server and zero-port `--mcp` stdio mode.
- `internal/pixel` — PixelBuffer, PackBits RLE (`rle1:`), 21 drawing ops (`paint_ascii`, `draw_batch`), CIELAB background removal, Median Cut quantization + dithering, composite artboard compositor with cycle protection, procedural animations, PNG/JPEG/WebP/GIF89a/Sprite Sheet codecs.
- `internal/store` — Disk-persisted `ProjectStore`, undo/redo history, `.runtime.json` live discovery, persistent workspace settings.
- `internal/mcp` — All 13 low-token MCP tools + JSON-RPC 2.0 over stdio (`--mcp`) and Streamable HTTP (`/mcp`) + `HybridStdioExecutor`.
- `internal/server` — Go 1.23 REST API + Gorilla WebSocket `/ws` live sync + embedded SPA UI (`internal/webui`).
- `internal/launcher` — Native OS chromeless browser window launcher & folder picker.
- `packages/web` & `packages/core` — React 19 + Vite + Zustand + Tailwind v4 UI compiled cleanly into `internal/webui/dist/` (~440 KB).

## Critical Rules
- **100% Pure Go (`CGO_ENABLED=0`)**: Never add cgo dependencies so `bash scripts/build-all.sh` cross-compiles all 5 targets (`windows/amd64`, `darwin/arm64`, `darwin/amd64`, `linux/amd64`, `linux/arm64`) from a single machine.
- **No `stdout` writes outside `--mcp` JSON-RPC / `--version`**: Always use `log.SetOutput(os.Stderr)` so stdio MCP streams stay clean.
- **Stdio-first zero-port MCP**: App binds `127.0.0.1:0` (ephemeral random port) and writes `<workspace>/.runtime.json`. `spriteforge --mcp` opens 0 ports and bridges live when the GUI is running or falls back directly to disk when closed.
- **Never commit `dist/` or binaries** to Git (`dist/`, `*.exe`, `internal/webui/dist/*` stay gitignored).

## Commands
- `pnpm dev` — Run Go backend (`:3456`) and Vite UI (`:5173`) concurrently
- `pnpm -r typecheck` — Typecheck TypeScript packages (`core` + `web`)
- `pnpm web:build` — Build React UI bundle into `internal/webui/dist/`
- `pnpm test` — Run Vitest (`@sprite-maker/core`) + `go test -v ./...`
- `bash scripts/build-all.sh` — Cross-compile all 5 OS/arch binaries + `dist/SHA256SUMS.txt`

## Release Procedure (`/release`)
Use the `/release` skill (`.claude/skills/release/SKILL.md`; keep identical to `.agents/skills/release/SKILL.md` and `.gemini/skills/release/SKILL.md`).

Summary:
1. Run `pnpm -r typecheck && pnpm web:build && pnpm test`.
2. Bump `VERSION` and JS packages: `node .agents/skills/release/scripts/bump-version.mjs <X.Y.Z>`.
3. Commit + tag: `git commit -m "chore(release): v<X.Y.Z>" && git tag -a v<X.Y.Z> -m "Release v<X.Y.Z>"`.
4. Cross-compile all 5 OS binaries in one step: `bash scripts/build-all.sh`.
5. Push & publish: `git push origin main --follow-tags && gh release create v<X.Y.Z> dist/spriteforge-* dist/SHA256SUMS.txt --title "SpriteForge v<X.Y.Z>" --generate-notes`, then verify via `gh release view v<X.Y.Z>`.
