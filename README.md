# SpriteForge — Cross-Platform 2D Pixel Art, Animation & Low-Token AI MCP Studio

A full-stack **Windows / macOS / Linux** desktop app & web workstation for 2D pixel art, animations, composite scenes, and ultra-low-token AI drawing via **Stdio MCP**.

- **100% Pure-JS Server Codecs (`pngjs`, `jpeg-js`, `omggif`, `gifenc`)**: Zero native C++ binaries (`sharp`-free), so builds and `mcp-stdio` run cleanly across Windows, macOS (Intel & Apple Silicon), and Linux without ABI errors.
- **Zero-Port-Conflict Stdio MCP**: Desktop app embeds its local server on an **ephemeral OS-assigned port (`port: 0`)** and publishes `<workspace>/.runtime.json`. The `mcp-stdio` binary communicates over `stdin/stdout` (opening 0 ports) and automatically bridges live to the open Desktop UI when running, or falls back directly to disk when closed.
- **Pixel Art Editor**: Layers (visibility, lock, opacity, merge-down, reorder), Pencil/Eraser/Line/Rect/Ellipse/Fill/Eyedropper/Marquee/Magic Wand BG Remove, horizontal & vertical mirror symmetry, onion skinning, preset palettes (`PICO-8`, `Sweetie 16`, `Endesga 32`, `Dawnbringer 16`, `GameBoy`, `NES`, `Apollo`, `Pastel 16`), and per-artboard undo/redo.
- **Multi-Frame Animation Timeline**: Live miniature preview, per-frame millisecond durations, ping-pong/loop playback, animation tags, and procedural animation generators (`bob`, `shake`, `blink`, `scroll`, `palette_cycle`, `fade`, `rotate_90`).
- **Composite / Scene Artboards**: Place and drag-and-drop live-linked instances of other artboards with pixel-snapped `x/y`, integer `scale`, `flipX/Y`, `90°` rotation, `zIndex`, foreground/background layers (`aboveInstances`), live animated child playback, cycle protection, double-click source editing, and flatten.
- **Cross-OS Workspace Sync**: Choose any workspace folder inside the app (e.g. Google Drive, OneDrive, iCloud, Dropbox, or a Git folder) to share projects across Windows, macOS, and Linux.
- **PNG / JPEG / WebP Import + Background Removal**:
  - **Auto Smart**: CIELAB border k-means clustering + edge-aware flood fill + interior hole removal + edge halo defringing.
  - **Color Key**, **Magic Wand**, **Fake Checkerboard Stripper**, **Center Saliency** (offline cutout), and optional in-browser **AI Neural Segmentation** (`@imgly/background-removal`).
  - Pixel-art downscaling (`area`, `nearest`, `mode`), Median Cut color quantization, palette snapping, and `Bayer 4×4` / `Floyd-Steinberg` dithering.

---

## Running in Development

```bash
pnpm install

# Web UI + local server (http://localhost:5173)
pnpm dev

# Desktop Electron app
pnpm desktop:dev
```

---

## Building Desktop Installers (Windows / macOS / Linux)

Each OS target is built natively on its corresponding OS into `packages/desktop/release/`:

```bash
# Linux (.AppImage + .deb)
pnpm desktop:build:linux

# Windows (NSIS installer .exe + Portable .exe) — run on Windows
pnpm desktop:build:win

# macOS (.dmg + .zip for arm64 & x64) — run on macOS
pnpm desktop:build:mac
```

### Publishing to GitHub Releases (Recommended over committing binaries to Git)
Keep Git purely for source code (avoid bloating git history or hitting GitHub's 100 MB file limit), and attach installers from `packages/desktop/release/` to a GitHub Release:

```bash
git tag v1.0.0
git push origin v1.0.0
gh release create v1.0.0 packages/desktop/release/*.exe packages/desktop/release/*.dmg packages/desktop/release/*.AppImage packages/desktop/release/*.deb --title "SpriteForge v1.0.0" --notes "Cross-platform release"
```

---

## Stdio MCP Configuration (Zero Port Conflict)

### From Installed Desktop App (No external Node.js needed!)
Open **MCP** in the top-right corner of SpriteForge Desktop to copy the exact path for your OS:

```json
{
  "mcpServers": {
    "sprite-maker": {
      "command": "<path-to-SpriteForge-executable>",
      "args": ["<path-to-resources>/mcp-stdio.cjs"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1",
        "SPRITE_MAKER_DATA_DIR": "<your-workspace-folder>"
      }
    }
  }
}
```

### From Source Repo (CLI)
```json
{
  "mcpServers": {
    "sprite-maker": {
      "command": "node",
      "args": ["<path-to-2d-sprite-maker>/packages/server/dist/mcp-stdio.js"],
      "env": {
        "SPRITE_MAKER_DATA_DIR": "<path-to-2d-sprite-maker>/data"
      }
    }
  }
}
```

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
10. `import_image` — import PNG/JPEG/GIF (`filePath`, `url`, `base64`) with background removal, pixel-art downscaling, quantization, and dithering.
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

