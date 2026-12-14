import * as gifencNs from 'gifenc';
import { PixelBuffer } from './buffer.js';
import { parseColor } from './palettes.js';
import type { AnimationTag, SpriteSheetFrameMeta, SpriteSheetMetadata } from './types.js';

const gifencMod = ((gifencNs as any).GIFEncoder
  ? gifencNs
  : (gifencNs as any).default) as {
  GIFEncoder: typeof gifencNs.GIFEncoder;
  quantize: typeof gifencNs.quantize;
  applyPalette: typeof gifencNs.applyPalette;
};
const { applyPalette, GIFEncoder, quantize } = gifencMod;

export function upscaleNearest(buffer: PixelBuffer, scale = 1): PixelBuffer {
  const s = Math.max(1, Math.round(scale));
  if (s === 1) return buffer.clone();
  const out = PixelBuffer.create(buffer.width * s, buffer.height * s);
  out.blit(buffer, 0, 0, { scale: s, blend: false });
  return out;
}

function collectExactPalette(
  frames: PixelBuffer[],
  maxColors = 255,
): number[][] | null {
  const seen = new Map<number, [number, number, number]>();
  for (const frame of frames) {
    const d = frame.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
      if (!seen.has(key)) {
        seen.set(key, [d[i], d[i + 1], d[i + 2]]);
        if (seen.size > maxColors) return null;
      }
    }
  }
  return Array.from(seen.values());
}

/**
 * Encodes one or more PixelBuffers into an animated GIF (`GIF89a`).
 * Preserves crisp transparency with `dispose: 2` when any frame has transparent pixels.
 */
export function encodeAnimatedGif(
  frames: Array<{ buffer: PixelBuffer; durationMs: number }>,
  opts: {
    scale?: number;
    backgroundColor?: string;
    repeat?: number;
  } = {},
): Uint8Array {
  if (frames.length === 0) {
    throw new Error('Cannot encode GIF with zero frames');
  }

  const scale = Math.max(1, Math.round(opts.scale ?? 1));
  const bgRgba = opts.backgroundColor ? parseColor(opts.backgroundColor) : null;

  const prepared: PixelBuffer[] = frames.map(({ buffer }) => {
    const scaled = upscaleNearest(buffer, scale);
    if (bgRgba && bgRgba[3] > 0) {
      const bg = PixelBuffer.create(scaled.width, scaled.height);
      bg.clear(bgRgba);
      bg.blit(scaled, 0, 0, { blend: true });
      return bg;
    }
    return scaled;
  });

  const width = prepared[0].width;
  const height = prepared[0].height;
  const hasTransparency = prepared.some((buf) => {
    for (let i = 3; i < buf.data.length; i += 4) {
      if (buf.data[i] < 128) return true;
    }
    return false;
  });

  const exactGlobal = collectExactPalette(
    prepared,
    hasTransparency ? 254 : 255,
  );
  const encoder = GIFEncoder();

  if (exactGlobal) {
    const palette: number[][] = hasTransparency
      ? [[0, 0, 0], ...exactGlobal]
      : exactGlobal.length > 0
        ? exactGlobal
        : [[0, 0, 0]];
    if (palette.length < 2) palette.push([0, 0, 0]);

    const colorToIndex = new Map<number, number>();
    const startIdx = hasTransparency ? 1 : 0;
    for (let i = startIdx; i < palette.length; i++) {
      const c = palette[i];
      colorToIndex.set((c[0] << 16) | (c[1] << 8) | c[2], i);
    }

    for (let fIdx = 0; fIdx < prepared.length; fIdx++) {
      const buf = prepared[fIdx];
      const indices = new Uint8Array(width * height);
      for (let p = 0; p < width * height; p++) {
        const o = p * 4;
        if (buf.data[o + 3] < 128) {
          indices[p] = 0;
        } else {
          const key =
            (buf.data[o] << 16) | (buf.data[o + 1] << 8) | buf.data[o + 2];
          indices[p] = colorToIndex.get(key) ?? startIdx;
        }
      }

      encoder.writeFrame(indices, width, height, {
        palette: fIdx === 0 ? palette : undefined,
        delay: Math.max(20, frames[fIdx].durationMs || 100),
        repeat: opts.repeat ?? 0,
        transparent: hasTransparency,
        transparentIndex: 0,
        dispose: hasTransparency ? 2 : 0,
      });
    }
  } else {
    for (let fIdx = 0; fIdx < prepared.length; fIdx++) {
      const buf = prepared[fIdx];
      const rawPalette = quantize(buf.data, hasTransparency ? 255 : 256, {
        format: 'rgba4444',
        oneBitAlpha: true,
      });

      const palette: number[][] = hasTransparency
        ? [[0, 0, 0], ...rawPalette.slice(0, 255)]
        : rawPalette;
      if (palette.length < 2) palette.push([0, 0, 0]);

      const mapped = applyPalette(buf.data, rawPalette, 'rgba4444');
      const indices = new Uint8Array(width * height);
      for (let p = 0; p < width * height; p++) {
        if (hasTransparency && buf.data[p * 4 + 3] < 128) {
          indices[p] = 0;
        } else {
          indices[p] = hasTransparency
            ? Math.min(255, mapped[p] + 1)
            : mapped[p];
        }
      }

      encoder.writeFrame(indices, width, height, {
        palette,
        delay: Math.max(20, frames[fIdx].durationMs || 100),
        repeat: opts.repeat ?? 0,
        transparent: hasTransparency,
        transparentIndex: 0,
        dispose: hasTransparency ? 2 : 0,
      });
    }
  }

  encoder.finish();
  return encoder.bytes();
}

export function packSpriteSheet(
  frames: Array<{ buffer: PixelBuffer; name: string; durationMs: number }>,
  opts: {
    artboardId?: string;
    artboardName?: string;
    columns?: number;
    padding?: number;
    scale?: number;
    tags?: AnimationTag[];
  } = {},
): { buffer: PixelBuffer; metadata: SpriteSheetMetadata } {
  if (frames.length === 0) {
    throw new Error('Cannot pack sprite sheet with zero frames');
  }
  const scale = Math.max(1, Math.round(opts.scale ?? 1));
  const padding = Math.max(0, Math.round(opts.padding ?? 0));
  const columns = Math.max(
    1,
    Math.min(frames.length, Math.round(opts.columns ?? frames.length)),
  );
  const rows = Math.ceil(frames.length / columns);

  const frameW = frames[0].buffer.width * scale;
  const frameH = frames[0].buffer.height * scale;

  const sheetW = columns * frameW + Math.max(0, columns - 1) * padding;
  const sheetH = rows * frameH + Math.max(0, rows - 1) * padding;
  const out = PixelBuffer.create(sheetW, sheetH);

  const metaFrames: SpriteSheetFrameMeta[] = [];
  for (let i = 0; i < frames.length; i++) {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const x = col * (frameW + padding);
    const y = row * (frameH + padding);
    out.blit(frames[i].buffer, x, y, { scale, blend: false });
    metaFrames.push({
      index: i,
      name: frames[i].name || `frame_${i}`,
      x,
      y,
      w: frameW,
      h: frameH,
      durationMs: frames[i].durationMs,
    });
  }

  return {
    buffer: out,
    metadata: {
      artboardId: opts.artboardId ?? '',
      name: opts.artboardName ?? 'spritesheet',
      width: sheetW,
      height: sheetH,
      frameWidth: frameW,
      frameHeight: frameH,
      scale,
      columns,
      padding,
      frames: metaFrames,
      tags: opts.tags ?? [],
    },
  };
}
