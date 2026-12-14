# SpriteForge — Pure Go Single-Binary 2D Pixel Art, Animation & Low-Token AI MCP Studio

A tiny (`~11 MB`), self-contained **Windows / macOS / Linux** single-executable pixel art, multi-frame animation, composite scene, and **Stdio MCP** workstation — **zero Electron, zero Node.js runtime, zero runtime dependencies**.

- **Pure Go Single Binary (`CGO_ENABLED=0`)**: Embeds the full React Pixel Studio UI (`internal/webui/dist/`) and pure-Go pixel/image codecs (`png`, `jpeg`, `webp`, `gif`, Sprite Sheets) into one executable per OS (`Windows x64`, `macOS Apple Silicon & Intel`, `Linux x64 & ARM64`).
- **Zero-Port-Conflict Stdio MCP**: When launched normally, SpriteForge opens in a crisp chromeless browser window bound to an **ephemeral loopback port (`127.0.0.1:0`)** and publishes `<workspace>/.runtime.json`. Running `spriteforge --mcp` opens **0 network ports** and automatically bridges live via WebSocket when the Studio window is open, or falls back directly to disk when closed.
- **Pixel Art Editor**: Layers (visibility, lock, opacity, merge-down, reorder), Pencil/Eraser/Line/Rect/Ellipse/Fill/Eyedropper/Marquee/Magic Wand BG Remove, horizontal & vertical mirror symmetry, onion skinning, preset palettes (`PICO-8`, `Sweetie 16`, `Endesga 32`, `Dawnbringer 16`, `GameBoy`, `NES`, `Apollo`, `Pastel 16`), and per-artboard undo/redo.
- **Multi-Frame Animation Timeline**: Live miniature preview, per-frame millisecond durations, ping-pong/loop playback, animation tags, and procedural animation generators (`bob`, `shake`, `blink`, `scroll`, `palette_cycle`, `fade`, `rotate_90`).
- **Composite / Scene Artboards**: Place and drag-and-drop live-linked instances of other artboards with pixel-snapped `x/y`, integer `scale`, `flipX/Y`, `90°` rotation, `zIndex`, foreground/background layers (`aboveInstances`), live animated child playback, cycle protection, double-click source editing, and flatten.
- **Cross-OS Workspace Sync**: Choose any workspace folder inside the UI (Google Drive, OneDrive, iCloud, Dropbox, or a Git repo) to share projects across Windows, macOS, and Linux.
- **PNG / JPEG / WebP / GIF Import + Background Removal**:
  - **Auto Smart** (CIELAB border k-means clustering + edge-aware flood fill + interior hole removal + edge defringing), **Color Key**, **Magic Wand**, **Checkerboard Stripper**, and **Center Saliency**.
  - Pixel-art downscaling (`area`, `nearest`, `mode`), Median Cut color quantization, palette snapping, and `Bayer 4×4` / `Floyd-Steinberg` dithering.

---

## Quick Start (Prebuilt Release Binaries)

Download the binary for your OS from [GitHub Releases](https://github.com/vonam007/2d-sprite-maker/releases):

- **Windows**: `spriteforge-windows-amd64.exe` (double-click to open Studio UI, no installation required!)
- **macOS (Apple Silicon / Intel)**: `spriteforge-darwin-arm64` / `spriteforge-darwin-amd64` (`chmod +x` and run)
- **Linux (`x86_64` / `arm64`)**: `spriteforge-linux-amd64` / `spriteforge-linux-arm64` (`chmod +x` and run)

### CLI Flags
```bash
spriteforge                       # Launch Studio Server (127.0.0.1:0) + open chromeless app window
spriteforge --mcp                 # Run zero-port MCP stdio bridge (for Claude/Cursor/Codex/Gemini)
spriteforge --data-dir ./my-art   # Use custom workspace directory
spriteforge --port 3456 --no-open # Headless server mode on fixed port
spriteforge --version             # Print version
```

---

## Building from Source & Cross-Compiling All 5 Platforms

Prerequisites (to build from source): **Go 1.23+** and **Node.js 20+ / pnpm 9+** (only to compile the embedded Web UI bundle).

```bash
pnpm install
pnpm web:build                    # Build embedded React UI -> internal/webui/dist/
pnpm test                         # Run @sprite-maker/core Vitest + go test -v ./...

# Build native binary for your machine
pnpm build                        # -> dist/spriteforge

# Cross-compile Windows, macOS (arm64/amd64), and Linux (amd64/arm64) in one shot!
bash scripts/build-all.sh         # -> dist/spriteforge-* + dist/SHA256SUMS.txt
```

Development hot-reload mode (`go run` on `:3456` + Vite HMR on `:5173`):
```bash
pnpm dev
```

---

## Stdio MCP Configuration (Zero Port Conflict)

Open **MCP** in the top-right corner of SpriteForge to copy the ready-to-paste config for your OS and workspace:

```json
{
  "mcpServers": {
    "sprite-maker": {
      "command": "/path/to/spriteforge",
      "args": ["--mcp", "--data-dir", "/path/to/your-workspace"]
    }
  }
}
```
*(Or point to HTTP `/mcp` shown in the UI modal when running headless.)*

### 13 Low-Token High-Leverage MCP Tools
1. `project_manage` — list/create/get/update/delete projects, palettes, and preset palettes.
2. `artboard_manage` — create/get/update/resize/duplicate/delete sprite & composite artboards.
3. `layer_manage` — add/update/delete/reorder/duplicate/merge_down/flatten layers.
4. `frame_manage` — add/duplicate/delete/reorder/update frames, tags, and procedural `generate_animation`.
5. `draw_batch` — atomic multi-op batch (`clear`, `pixels`, `line`, `rect`, `ellipse`, `polygon`, `bezier`, `fill`, `ascii`, `gradient`, `dither_fill`, `outline`, `shade`, `replace_color`, `mirror`, `shift`, `flip`, `rotate90`, `copy_region`, `text`, `remove_bg`).
6. `paint_ascii` — ultra-compact ASCII grid painter supporting RLE (`"4.3g"`), horizontal symmetry (`mirrorX: true`), `autoOutlineColor`, and `autoShade`.
7. `batch_frames_draw` — draw/clone/patch multiple animation frames in one call.
8. `composite_manage` — `place`, `batch_place`, `update`, `remove`, `layout` (`grid`/`row`/`column`/`tile`), and `flatten` child artboards inside composite scenes.
9. `inspect_artboard` — cropped RLE ASCII grid, upscaled PNG with coordinate ruler grid (`showGrid: true`), summary, or multi-frame `contact_sheet`.
10. `import_image` — import PNG/JPEG/WebP/GIF (`filePath`, `url`, `base64`) with background removal, pixel-art downscaling, quantization, and dithering; `frameWidth`+`frameHeight` (sprite sheet) or `allFrames` (GIF) import a whole animation in one call.
11. `remove_background` — remove background from existing layers/frames (`auto`, `color-key`, `magic-wand`, `checkerboard`, `saliency`).
12. `export_artboard` — export `png`, animated `gif`, or `spritesheet` (`PNG + JSON`).
13. `history_manage` — `undo` / `redo` per artboard.

---

## Keyboard Shortcuts

- `B` Pencil • `E` Eraser • `L` Line • `R` Rectangle • `O` Ellipse • `G` Fill • `I` Eyedropper • `M` Marquee • `W` Magic Wand BG Remove • `V` Move/Transform Instance • `H` Pan
- `X` Swap primary/secondary colors • `[` / `]` Brush size • `,` / `.` Previous/Next frame • `Shift+Space` Play/Pause • `0` Reset zoom & pan
- `Ctrl+Z` Undo • `Ctrl+Shift+Z` / `Ctrl+Y` Redo • `Ctrl+C` / `Ctrl+V` Copy/Paste selection • `Delete` Clear selection / remove selected instance

---

## License

MIT — see [LICENSE](./LICENSE).
