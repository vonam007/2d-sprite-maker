# AGENTS.md — SpriteForge Agent Guidelines

Project instructions for AI coding agents (Antigravity, Gemini CLI, Codex, and compatible tools).

## Architecture Overview (Pure Go Single Binary + Embedded Web Studio UI)
- `cmd/spriteforge` — Single executable entrypoint supporting both the GUI/HTTP Studio server (`--port 0`, `--host 127.0.0.1`, `--data-dir`, `--no-open`) and zero-port stdio MCP bridge (`--mcp`).
- `internal/pixel` — Pure Go pixel-art engine: `PixelBuffer` + PackBits RLE (`rle1:`), 21 `DrawOp` primitives, ASCII RLE + `mirrorX`, CIELAB background removal (`auto`, `color-key`, `magic-wand`, `checkerboard`, `saliency`), Median Cut quantization + Bayer/Floyd-Steinberg dithering, composite artboard rendering with cycle protection, procedural animation effects, PNG/WebP/JPEG/GIF/Sprite Sheet codecs (`CGO_ENABLED=0`).
- `internal/store` — Disk-persisted `ProjectStore`, undo/redo history, starter project seeding, `.runtime.json` discovery, and persistent user workspace settings.
- `internal/mcp` — All 13 low-token MCP tools + JSON-RPC 2.0 server (`ServeStdio` and Streamable HTTP `/mcp`) + `HybridStdioExecutor` (auto-routes to live UI server via `.runtime.json` or falls back to disk).
- `internal/server` — Go 1.23 `http.ServeMux` REST API, Gorilla WebSocket `/ws` live sync hub, and embedded React Web UI (`internal/webui`).
- `internal/launcher` — Native OS chromeless browser app window launcher and OS folder picker/opener (`powershell` / `osascript` / `zenity` / `xdg-open`).
- `packages/web` & `packages/core` — React 19 + Vite + Zustand + Tailwind v4 Studio UI compiled into `internal/webui/dist/` (~440 KB) and embedded directly into the Go binary via `//go:embed`.

## Critical Invariants
1. **Pure Go (`CGO_ENABLED=0`)**: Do NOT introduce cgo dependencies so `bash scripts/build-all.sh` cross-compiles cleanly from Linux/macOS/Windows for all 5 targets (`windows/amd64`, `darwin/arm64`, `darwin/amd64`, `linux/amd64`, `linux/arm64`) with zero native toolchains.
2. **Stdio-First Zero-Port-Conflict MCP**:
   - Server binds `127.0.0.1` on an **ephemeral port (`port: 0`)** by default and writes `<workspace>/.runtime.json`.
   - `spriteforge --mcp` opens **0 ports**; it checks `<dataDir>/.runtime.json` dynamically and forwards calls to the live server when open or falls back directly to `store.NewProjectStore(dataDir, true)`.
   - Never write logs to `stdout` (`fmt.Println`, `fmt.Printf`) anywhere in `cmd/spriteforge` (except `--version` and `ServeStdio` JSON-RPC) or `internal/*`. Always configure `log.SetOutput(os.Stderr)`.
3. **Never Commit Build Artifacts or Binaries**: `dist/`, `*.exe`, `data/`, `projects/`, `internal/webui/dist/*` (except `.gitkeep`) must stay gitignored. Attach release binaries only to GitHub Releases.
4. **Keep `/release` Skill Synced**: The `/release` skill lives in three identical copies:
   - `.agents/skills/release/SKILL.md`
   - `.claude/skills/release/SKILL.md`
   - `.gemini/skills/release/SKILL.md`
   Whenever you update one, copy it identically to the other two (no symlinks so Windows checkouts work cleanly).

## Verification Commands
```bash
pnpm -r typecheck   # Typecheck TypeScript packages (core + web)
pnpm web:build      # Build web UI bundle and sync into internal/webui/dist/
pnpm test           # Run @sprite-maker/core Vitest + go test -v ./...
pnpm build          # Build native binary into dist/spriteforge
bash scripts/build-all.sh   # Cross-compile all 5 OS/arch binaries + SHA256SUMS.txt
```

## Single-Command Multi-OS Release Workflow (`/release`)
All 5 OS/arch binaries can be cross-compiled locally from one machine (`CGO_ENABLED=0`) and uploaded to GitHub Releases (`gh release`), never committed to Git:
1. **Pre-flight**: Confirm clean git tree (`git status -s`), `gh auth status`, `pnpm -r typecheck && pnpm web:build && pnpm test`.
2. **Bump version** (when cutting a new version):
   ```bash
   node .agents/skills/release/scripts/bump-version.mjs <X.Y.Z>
   git add VERSION package.json packages/core/package.json packages/web/package.json
   git commit -m "chore(release): v<X.Y.Z>"
   git tag -a v<X.Y.Z> -m "Release v<X.Y.Z>"
   ```
3. **Cross-compile all 5 OS binaries**:
   ```bash
   bash scripts/build-all.sh
   ```
4. **Push & publish**:
   ```bash
   git push origin main --follow-tags
   gh release create v<X.Y.Z> dist/spriteforge-* dist/SHA256SUMS.txt --title "SpriteForge v<X.Y.Z> (Pure Go Single Binary)" --generate-notes
   ```
5. **Verify**: `gh release view v<X.Y.Z> --json tagName,url,assets`.
