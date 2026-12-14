import { removeBackgroundRGBA } from './bg-removal.js';
import { PixelBuffer } from './buffer.js';
import { clampByte, rgbaToHex } from './palettes.js';
import type { DownscaleMode, ImportPixelOptions, RGBA } from './types.js';

const BAYER_4X4 = [
  [0 / 16 - 0.5, 8 / 16 - 0.5, 2 / 16 - 0.5, 10 / 16 - 0.5],
  [12 / 16 - 0.5, 4 / 16 - 0.5, 14 / 16 - 0.5, 6 / 16 - 0.5],
  [3 / 16 - 0.5, 11 / 16 - 0.5, 1 / 16 - 0.5, 9 / 16 - 0.5],
  [15 / 16 - 0.5, 7 / 16 - 0.5, 13 / 16 - 0.5, 5 / 16 - 0.5],
];

function cropBufferToContent(buf: PixelBuffer, padding = 0): PixelBuffer {
  const bbox = buf.getBoundingBox();
  if (!bbox) return buf.clone();
  const pad = Math.max(0, Math.round(padding));
  const outW = bbox.w + pad * 2;
  const outH = bbox.h + pad * 2;
  const out = PixelBuffer.create(outW, outH);
  for (let y = 0; y < bbox.h; y++) {
    for (let x = 0; x < bbox.w; x++) {
      out.setPixel(x + pad, y + pad, buf.getPixel(bbox.x + x, bbox.y + y));
    }
  }
  return out;
}

function resizePixelArt(
  src: PixelBuffer,
  targetW: number,
  targetH: number,
  fit: 'contain' | 'cover' | 'stretch',
  mode: DownscaleMode,
  preserveAlpha: boolean,
): PixelBuffer {
  const dst = PixelBuffer.create(targetW, targetH);

  let drawW = targetW;
  let drawH = targetH;
  let offX = 0;
  let offY = 0;

  if (fit !== 'stretch') {
    const scale =
      fit === 'contain'
        ? Math.min(targetW / src.width, targetH / src.height)
        : Math.max(targetW / src.width, targetH / src.height);
    drawW = Math.max(1, Math.round(src.width * scale));
    drawH = Math.max(1, Math.round(src.height * scale));
    offX = Math.floor((targetW - drawW) / 2);
    offY = Math.floor((targetH - drawH) / 2);
  }

  for (let dy = 0; dy < targetH; dy++) {
    for (let dx = 0; dx < targetW; dx++) {
      const lx = dx - offX;
      const ly = dy - offY;
      if (lx < 0 || ly < 0 || lx >= drawW || ly >= drawH) continue;

      const x0 = Math.max(0, Math.floor((lx / drawW) * src.width));
      const x1 = Math.min(src.width, Math.max(x0 + 1, Math.floor(((lx + 1) / drawW) * src.width)));
      const y0 = Math.max(0, Math.floor((ly / drawH) * src.height));
      const y1 = Math.min(src.height, Math.max(y0 + 1, Math.floor(((ly + 1) / drawH) * src.height)));

      if (mode === 'nearest' || (x1 - x0 === 1 && y1 - y0 === 1)) {
        const sx = Math.min(src.width - 1, Math.floor(((lx + 0.5) / drawW) * src.width));
        const sy = Math.min(src.height - 1, Math.floor(((ly + 0.5) / drawH) * src.height));
        const p = src.getPixel(sx, sy);
        if (!preserveAlpha) {
          dst.setPixel(dx, dy, p[3] >= 128 ? [p[0], p[1], p[2], 255] : [0, 0, 0, 0]);
        } else {
          dst.setPixel(dx, dy, p);
        }
        continue;
      }

      if (mode === 'mode') {
        const counts = new Map<string, { count: number; rgba: RGBA }>();
        let totalCount = 0;
        let transCount = 0;
        for (let sy = y0; sy < y1; sy++) {
          for (let sx = x0; sx < x1; sx++) {
            const p = src.getPixel(sx, sy);
            totalCount++;
            if (p[3] < 128) {
              transCount++;
              continue;
            }
            const key = `${p[0] >> 2},${p[1] >> 2},${p[2] >> 2}`;
            const cur = counts.get(key);
            if (cur) cur.count++;
            else counts.set(key, { count: 1, rgba: [p[0], p[1], p[2], 255] });
          }
        }
        if (transCount > totalCount / 2 || counts.size === 0) continue;
        let best: { count: number; rgba: RGBA } | null = null;
        for (const entry of counts.values()) {
          if (!best || entry.count > best.count) best = entry;
        }
        if (best) dst.setPixel(dx, dy, best.rgba);
        continue;
      }

      // Alpha-aware area averaging: transparent pixels contribute alpha 0 without darkening RGB
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let opaqueWeight = 0;
      let totalSamples = 0;

      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const p = src.getPixel(sx, sy);
          totalSamples++;
          sumA += p[3];
          if (p[3] > 0) {
            const w = p[3] / 255;
            sumR += p[0] * w;
            sumG += p[1] * w;
            sumB += p[2] * w;
            opaqueWeight += w;
          }
        }
      }

      if (totalSamples === 0 || opaqueWeight === 0) continue;
      const avgA = sumA / totalSamples;
      if (!preserveAlpha && avgA < 128) continue;

      const r = clampByte(sumR / opaqueWeight);
      const g = clampByte(sumG / opaqueWeight);
      const b = clampByte(sumB / opaqueWeight);
      const a = preserveAlpha ? clampByte(avgA) : 255;
      dst.setPixel(dx, dy, [r, g, b, a]);
    }
  }

  return dst;
}

function medianCutPalette(buf: PixelBuffer, maxColors: number): RGBA[] {
  const colorMap = new Map<number, { r: number; g: number; b: number; count: number }>();
  for (let i = 0; i < buf.data.length; i += 4) {
    if (buf.data[i + 3] < 128) continue;
    const r = buf.data[i];
    const g = buf.data[i + 1];
    const b = buf.data[i + 2];
    const key = (r << 16) | (g << 8) | b;
    const entry = colorMap.get(key);
    if (entry) entry.count++;
    else colorMap.set(key, { r, g, b, count: 1 });
  }

  const unique = Array.from(colorMap.values());
  if (unique.length === 0) return [];
  if (unique.length <= maxColors) {
    return unique.map((u) => [u.r, u.g, u.b, 255]);
  }

  type Bucket = typeof unique;
  const buckets: Bucket[] = [unique];

  const rangeOf = (bucket: Bucket) => {
    let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
    for (const c of bucket) {
      if (c.r < minR) minR = c.r;
      if (c.r > maxR) maxR = c.r;
      if (c.g < minG) minG = c.g;
      if (c.g > maxG) maxG = c.g;
      if (c.b < minB) minB = c.b;
      if (c.b > maxB) maxB = c.b;
    }
    const rR = maxR - minR;
    const gR = maxG - minG;
    const bR = maxB - minB;
    const span = Math.max(rR, gR, bR);
    const channel: 'r' | 'g' | 'b' =
      rR >= gR && rR >= bR ? 'r' : gR >= bR ? 'g' : 'b';
    return { span, channel };
  };

  while (buckets.length < maxColors) {
    let splitIdx = -1;
    let bestSpan = 0;
    let bestChannel: 'r' | 'g' | 'b' = 'r';
    for (let i = 0; i < buckets.length; i++) {
      if (buckets[i].length < 2) continue;
      const { span, channel } = rangeOf(buckets[i]);
      if (span > bestSpan) {
        bestSpan = span;
        bestChannel = channel;
        splitIdx = i;
      }
    }
    if (splitIdx < 0) break;

    const target = buckets.splice(splitIdx, 1)[0];
    target.sort((a, b) => a[bestChannel] - b[bestChannel]);
    const totalCount = target.reduce((s, c) => s + c.count, 0);
    let acc = 0;
    let mid = 1;
    for (let i = 0; i < target.length - 1; i++) {
      acc += target[i].count;
      if (acc >= totalCount / 2) {
        mid = Math.max(1, i + 1);
        break;
      }
    }
    buckets.push(target.slice(0, mid), target.slice(mid));
  }

  return buckets.map((bucket) => {
    let sr = 0, sg = 0, sb = 0, w = 0;
    for (const c of bucket) {
      sr += c.r * c.count;
      sg += c.g * c.count;
      sb += c.b * c.count;
      w += c.count;
    }
    if (w === 0) return [0, 0, 0, 255] as RGBA;
    return [clampByte(sr / w), clampByte(sg / w), clampByte(sb / w), 255] as RGBA;
  });
}

function nearestPaletteColor(r: number, g: number, b: number, palette: RGBA[]): RGBA {
  let best = palette[0];
  let bestDist = Infinity;
  for (const c of palette) {
    const dr = r - c[0];
    const dg = g - c[1];
    const db = b - c[2];
    const d = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

function quantizeWithPalette(
  buf: PixelBuffer,
  palette: RGBA[],
  dither: 'none' | 'bayer' | 'floyd-steinberg',
): PixelBuffer {
  if (palette.length === 0) return buf.clone();
  const out = buf.clone();
  const w = out.width;
  const h = out.height;

  if (dither === 'floyd-steinberg') {
    const work = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      work[i * 3] = out.data[i * 4];
      work[i * 3 + 1] = out.data[i * 4 + 1];
      work[i * 3 + 2] = out.data[i * 4 + 2];
    }

    const addErr = (x: number, y: number, er: number, eg: number, eb: number, weight: number) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      const idx = y * w + x;
      if (out.data[idx * 4 + 3] < 128) return;
      work[idx * 3] += er * weight;
      work[idx * 3 + 1] += eg * weight;
      work[idx * 3 + 2] += eb * weight;
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const a = out.data[idx * 4 + 3];
        if (a === 0) continue;
        const or = clampByte(work[idx * 3]);
        const og = clampByte(work[idx * 3 + 1]);
        const ob = clampByte(work[idx * 3 + 2]);
        const q = nearestPaletteColor(or, og, ob, palette);
        out.setPixel(x, y, [q[0], q[1], q[2], a]);

        const er = or - q[0];
        const eg = og - q[1];
        const eb = ob - q[2];
        addErr(x + 1, y, er, eg, eb, 7 / 16);
        addErr(x - 1, y + 1, er, eg, eb, 3 / 16);
        addErr(x, y + 1, er, eg, eb, 5 / 16);
        addErr(x + 1, y + 1, er, eg, eb, 1 / 16);
      }
    }
    return out;
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = out.getPixel(x, y);
      if (p[3] === 0) continue;
      let r = p[0];
      let g = p[1];
      let b = p[2];
      if (dither === 'bayer') {
        const bias = BAYER_4X4[y % 4][x % 4] * 48;
        r = clampByte(r + bias);
        g = clampByte(g + bias);
        b = clampByte(b + bias);
      }
      const q = nearestPaletteColor(r, g, b, palette);
      out.setPixel(x, y, [q[0], q[1], q[2], p[3]]);
    }
  }
  return out;
}

/**
 * Full pixel-art import pipeline: optional BG removal -> auto-crop -> pixel-art resize -> quantization & dithering.
 */
export function pixelateAndQuantize(
  source: PixelBuffer,
  options: ImportPixelOptions = {},
): {
  buffer: PixelBuffer;
  extractedPalette: string[];
  bgRemovedPixels: number;
} {
  let working = source.clone();
  let bgRemovedPixels = 0;

  if (options.removeBg) {
    const res = removeBackgroundRGBA(working, options.removeBg);
    working = res.buffer;
    bgRemovedPixels = res.removedPixels;
  }

  if (options.autoCrop) {
    working = cropBufferToContent(working, options.cropPadding ?? 0);
  }

  let targetW = options.targetWidth ?? working.width;
  let targetH = options.targetHeight ?? working.height;
  if (options.targetWidth && !options.targetHeight) {
    targetH = Math.max(
      1,
      Math.round((working.height / working.width) * options.targetWidth),
    );
  } else if (!options.targetWidth && options.targetHeight) {
    targetW = Math.max(
      1,
      Math.round((working.width / working.height) * options.targetHeight),
    );
  }

  const fit =
    options.keepAspect === false ? 'stretch' : (options.fit ?? 'contain');
  const downscaleMode = options.downscaleMode ?? 'area';
  const preserveAlpha = options.preserveAlpha ?? false;

  if (targetW !== working.width || targetH !== working.height || !preserveAlpha) {
    working = resizePixelArt(
      working,
      Math.max(1, Math.round(targetW)),
      Math.max(1, Math.round(targetH)),
      fit,
      downscaleMode,
      preserveAlpha,
    );
  }

  let palette: RGBA[] = [];
  if (options.snapPalette && options.snapPalette.length > 0) {
    palette = options.snapPalette;
    working = quantizeWithPalette(
      working,
      palette,
      options.dither ?? 'none',
    );
  } else if (options.maxColors && options.maxColors > 0) {
    palette = medianCutPalette(working, options.maxColors);
    working = quantizeWithPalette(
      working,
      palette,
      options.dither ?? 'none',
    );
  }

  const extractedPalette =
    palette.length > 0
      ? palette.map((c) => rgbaToHex(c))
      : working.colorHistogram(32).map((h) => h.hex);

  return {
    buffer: working,
    extractedPalette,
    bgRemovedPixels,
  };
}
