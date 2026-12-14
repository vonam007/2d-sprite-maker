import type { PixelBuffer } from './buffer.js';
import { rgbaToHex } from './palettes.js';
import type { PaletteColor } from './types.js';

const ASCII_KEY_POOL =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ@#$%*+=?0123456789';

/**
 * Expands compact ASCII RLE notation such as `4.6a` or `3*0` into flat row characters.
 */
export function expandAsciiRle(row: string): string {
  let out = '';
  let i = 0;
  while (i < row.length) {
    const ch = row[i];
    if (ch >= '0' && ch <= '9') {
      let j = i;
      while (j < row.length && row[j] >= '0' && row[j] <= '9') {
        j++;
      }
      if (j < row.length) {
        let charIdx = j;
        if (row[j] === '*' && j + 1 < row.length) {
          charIdx = j + 1;
        }
        const count = parseInt(row.slice(i, j), 10);
        const token = row[charIdx];
        if (count > 0 && count <= 4096) {
          out += token.repeat(count);
          i = charIdx + 1;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return out;
}

export function compressAsciiRle(row: string): string {
  if (!row) return '';
  let out = '';
  let i = 0;
  while (i < row.length) {
    const ch = row[i];
    let run = 1;
    while (i + run < row.length && row[i + run] === ch) {
      run++;
    }
    const isDigit = ch >= '0' && ch <= '9';
    if (run >= 3 || (isDigit && run >= 2)) {
      out += isDigit ? `${run}*${ch}` : `${run}${ch}`;
    } else {
      out += isDigit && run === 1 ? ch : ch.repeat(run);
    }
    i += run;
  }
  return out;
}

export interface AsciiInspectResult {
  x: number;
  y: number;
  width: number;
  height: number;
  legend: Record<string, string>;
  rows: string[];
  nonEmptyPixels: number;
}

/**
 * Converts a PixelBuffer (or cropped non-empty bounding box) into a compact ASCII grid + legend.
 */
export function bufferToAscii(
  buffer: PixelBuffer,
  options: {
    palette?: PaletteColor[];
    crop?: boolean;
    region?: { x: number; y: number; w: number; h: number };
    rle?: boolean;
  } = {},
): AsciiInspectResult {
  let rx = 0;
  let ry = 0;
  let rw = buffer.width;
  let rh = buffer.height;

  if (options.region) {
    rx = Math.max(0, Math.min(buffer.width - 1, Math.floor(options.region.x)));
    ry = Math.max(0, Math.min(buffer.height - 1, Math.floor(options.region.y)));
    rw = Math.max(1, Math.min(buffer.width - rx, Math.floor(options.region.w)));
    rh = Math.max(1, Math.min(buffer.height - ry, Math.floor(options.region.h)));
  } else if (options.crop !== false) {
    const bbox = buffer.getBoundingBox();
    if (!bbox) {
      return {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        legend: {},
        rows: [],
        nonEmptyPixels: 0,
      };
    }
    rx = bbox.x;
    ry = bbox.y;
    rw = bbox.w;
    rh = bbox.h;
  }

  const hexToKey = new Map<string, string>();
  const usedKeys = new Set<string>(['.', '!', ' ', '*']);
  const legend: Record<string, string> = {};

  if (options.palette) {
    for (const p of options.palette) {
      const k = p.key;
      if (k && k.length === 1 && !usedKeys.has(k) && !(k >= '0' && k <= '9' && options.rle)) {
        const normalized = p.hex.toLowerCase();
        hexToKey.set(normalized, k);
        usedKeys.add(k);
      }
    }
  }

  let poolIdx = 0;
  const allocKey = (hex: string): string => {
    const existing = hexToKey.get(hex);
    if (existing) {
      legend[existing] = hex;
      return existing;
    }
    while (
      poolIdx < ASCII_KEY_POOL.length &&
      usedKeys.has(ASCII_KEY_POOL[poolIdx])
    ) {
      poolIdx++;
    }
    const key =
      poolIdx < ASCII_KEY_POOL.length
        ? ASCII_KEY_POOL[poolIdx++]
        : '?';
    usedKeys.add(key);
    hexToKey.set(hex, key);
    legend[key] = hex;
    return key;
  };

  const rows: string[] = [];
  let nonEmptyPixels = 0;

  for (let y = ry; y < ry + rh; y++) {
    let row = '';
    for (let x = rx; x < rx + rw; x++) {
      const rgba = buffer.getPixel(x, y);
      if (rgba[3] === 0) {
        row += '.';
      } else {
        nonEmptyPixels++;
        const hex = rgbaToHex(rgba);
        row += allocKey(hex);
      }
    }
    rows.push(options.rle ? compressAsciiRle(row) : row);
  }

  return {
    x: rx,
    y: ry,
    width: rw,
    height: rh,
    legend,
    rows,
    nonEmptyPixels,
  };
}
