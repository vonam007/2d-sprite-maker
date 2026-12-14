import fs from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';

/**
 * Generates a crisp 512x512 pixel-art SpriteForge emblem icon (`build/icon.png`)
 * using a 16x16 logical pixel grid scaled cleanly 32x with nearest-neighbor blocks.
 */
export async function generateIcon(outPath) {
  const grid = [
    '................',
    '..bbbbbbbbbbbb..',
    '.bddddddddddddb.',
    '.bd..........db.',
    '.bd...cccc...db.',
    '.bd..cllllc..db.',
    '.bd.clwllwlc.db.',
    '.bd.cllllllc.db.',
    '.bd..cggggc..db.',
    '.bd...cggc...db.',
    '.bd.y..cc..c.db.',
    '.bd.yy....cc.db.',
    '.bd..y.......db.',
    '.bddddddddddddb.',
    '..bbbbbbbbbbbb..',
    '................',
  ];

  const colors = {
    '.': [0, 0, 0, 0],
    b: [17, 24, 39, 255],       // outer dark slate frame
    d: [30, 41, 59, 255],       // inner tile bevel
    c: [6, 182, 212, 255],      // cyan highlight edge
    l: [16, 185, 129, 255],     // emerald core
    g: [5, 150, 105, 255],      // emerald shadow
    w: [248, 250, 252, 255],    // specular pixel sparkle
    y: [250, 204, 21, 255],     // golden pixel spark
  };

  const size = 512;
  const scale = size / 16;
  const png = new PNG({ width: size, height: size });

  // Fill rounded background badge
  const bg = [13, 17, 26, 255];
  const radius = 96;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const cx = x < radius ? radius - x : x >= size - radius ? x - (size - radius - 1) : 0;
      const cy = y < radius ? radius - y : y >= size - radius ? y - (size - radius - 1) : 0;
      if (cx > 0 && cy > 0 && cx * cx + cy * cy > radius * radius) {
        png.data[idx] = 0;
        png.data[idx + 1] = 0;
        png.data[idx + 2] = 0;
        png.data[idx + 3] = 0;
      } else {
        png.data[idx] = bg[0];
        png.data[idx + 1] = bg[1];
        png.data[idx + 2] = bg[2];
        png.data[idx + 3] = bg[3];
      }
    }
  }

  for (let gy = 0; gy < 16; gy++) {
    const row = grid[gy];
    for (let gx = 0; gx < 16; gx++) {
      const ch = row[gx];
      const rgba = colors[ch];
      if (!rgba || rgba[3] === 0) continue;
      for (let py = 0; py < scale; py++) {
        for (let px = 0; px < scale; px++) {
          const x = gx * scale + px;
          const y = gy * scale + py;
          const idx = (y * size + x) * 4;
          png.data[idx] = rgba[0];
          png.data[idx + 1] = rgba[1];
          png.data[idx + 2] = rgba[2];
          png.data[idx + 3] = rgba[3];
        }
      }
    }
  }

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, PNG.sync.write(png));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = path.resolve(process.cwd(), 'build/icon.png');
  await generateIcon(out);
}
