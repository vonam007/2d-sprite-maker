import { clampByte, rgbaToHex } from './palettes.js';
import type { RGBA, Rotation90 } from './types.js';

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Compact PackBits-style RGBA RLE codec (`rle1:<base64>`).
 * Empty / completely transparent buffers return `""`.
 */
export function encodePixelsRle(data: Uint8ClampedArray): string {
  const pixelCount = data.length / 4;
  if (pixelCount === 0) return '';

  let hasAnyVisible = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 0) {
      hasAnyVisible = true;
      break;
    }
  }
  if (!hasAnyVisible) return '';

  const out: number[] = [];
  let i = 0;

  const pixelEq = (aIdx: number, bIdx: number) => {
    const o1 = aIdx * 4;
    const o2 = bIdx * 4;
    const a1 = data[o1 + 3];
    const a2 = data[o2 + 3];
    if (a1 === 0 && a2 === 0) return true;
    return (
      data[o1] === data[o2] &&
      data[o1 + 1] === data[o2 + 1] &&
      data[o1 + 2] === data[o2 + 2] &&
      a1 === a2
    );
  };

  while (i < pixelCount) {
    let runLen = 1;
    while (i + runLen < pixelCount && runLen < 128 && pixelEq(i, i + runLen)) {
      runLen++;
    }
    if (runLen >= 2) {
      const o = i * 4;
      const a = data[o + 3];
      out.push(0x80 | (runLen - 1));
      if (a === 0) {
        out.push(0, 0, 0, 0);
      } else {
        out.push(data[o], data[o + 1], data[o + 2], a);
      }
      i += runLen;
    } else {
      const litStart = i;
      let litLen = 0;
      while (i + litLen < pixelCount && litLen < 128) {
        if (i + litLen + 1 < pixelCount && pixelEq(i + litLen, i + litLen + 1)) {
          break;
        }
        litLen++;
      }
      if (litLen === 0) litLen = 1;
      out.push(litLen - 1);
      for (let k = 0; k < litLen; k++) {
        const o = (litStart + k) * 4;
        const a = data[o + 3];
        if (a === 0) {
          out.push(0, 0, 0, 0);
        } else {
          out.push(data[o], data[o + 1], data[o + 2], a);
        }
      }
      i += litLen;
    }
  }

  return 'rle1:' + bytesToBase64(new Uint8Array(out));
}

export function decodePixelsRle(encoded: string, width: number, height: number): Uint8ClampedArray {
  const totalBytes = width * height * 4;
  const out = new Uint8ClampedArray(totalBytes);
  if (!encoded) return out;

  if (encoded.startsWith('rle1:')) {
    const raw = base64ToBytes(encoded.slice(5));
    let src = 0;
    let dst = 0;
    while (src < raw.length && dst < totalBytes) {
      const header = raw[src++];
      if (header & 0x80) {
        const count = (header & 0x7f) + 1;
        const r = raw[src++] ?? 0;
        const g = raw[src++] ?? 0;
        const b = raw[src++] ?? 0;
        const a = raw[src++] ?? 0;
        for (let k = 0; k < count && dst + 3 < totalBytes; k++) {
          out[dst++] = r;
          out[dst++] = g;
          out[dst++] = b;
          out[dst++] = a;
        }
      } else {
        const count = header + 1;
        for (let k = 0; k < count && dst + 3 < totalBytes; k++) {
          out[dst++] = raw[src++] ?? 0;
          out[dst++] = raw[src++] ?? 0;
          out[dst++] = raw[src++] ?? 0;
          out[dst++] = raw[src++] ?? 0;
        }
      }
    }
    return out;
  }

  // Fallback raw base64 RGBA
  const raw = base64ToBytes(encoded);
  out.set(raw.subarray(0, totalBytes));
  return out;
}

export interface BlitOptions {
  scale?: number;
  flipX?: boolean;
  flipY?: boolean;
  rotation?: Rotation90;
  opacity?: number;
  blend?: boolean;
}

export class PixelBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;

  constructor(width: number, height: number, data?: Uint8ClampedArray) {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    const expected = this.width * this.height * 4;
    if (data) {
      if (data.length === expected) {
        this.data = data;
      } else {
        this.data = new Uint8ClampedArray(expected);
        this.data.set(data.subarray(0, expected));
      }
    } else {
      this.data = new Uint8ClampedArray(expected);
    }
  }

  static create(width: number, height: number): PixelBuffer {
    return new PixelBuffer(width, height);
  }

  static fromEncoded(width: number, height: number, encoded: string): PixelBuffer {
    return new PixelBuffer(width, height, decodePixelsRle(encoded, width, height));
  }

  toEncoded(): string {
    return encodePixelsRle(this.data);
  }

  clone(): PixelBuffer {
    return new PixelBuffer(this.width, this.height, new Uint8ClampedArray(this.data));
  }

  clear(rgba?: RGBA): void {
    if (!rgba || rgba[3] === 0) {
      this.data.fill(0);
      return;
    }
    const [r, g, b, a] = rgba;
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = r;
      this.data[i + 1] = g;
      this.data[i + 2] = b;
      this.data[i + 3] = a;
    }
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  getPixel(x: number, y: number): RGBA {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return [0, 0, 0, 0];
    const idx = (iy * this.width + ix) * 4;
    return [this.data[idx], this.data[idx + 1], this.data[idx + 2], this.data[idx + 3]];
  }

  setPixel(x: number, y: number, rgba: RGBA): boolean {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return false;
    const idx = (iy * this.width + ix) * 4;
    const a = clampByte(rgba[3]);
    if (a === 0) {
      const changed = this.data[idx + 3] !== 0;
      this.data[idx] = 0;
      this.data[idx + 1] = 0;
      this.data[idx + 2] = 0;
      this.data[idx + 3] = 0;
      return changed;
    }
    const r = clampByte(rgba[0]);
    const g = clampByte(rgba[1]);
    const b = clampByte(rgba[2]);
    const changed =
      this.data[idx] !== r ||
      this.data[idx + 1] !== g ||
      this.data[idx + 2] !== b ||
      this.data[idx + 3] !== a;
    this.data[idx] = r;
    this.data[idx + 1] = g;
    this.data[idx + 2] = b;
    this.data[idx + 3] = a;
    return changed;
  }

  /**
   * Porter-Duff source-over compositing of `rgba` onto `(x, y)` with optional layer opacity.
   */
  blendPixel(x: number, y: number, rgba: RGBA, opacity = 1): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return;

    const srcA = (rgba[3] / 255) * Math.max(0, Math.min(1, opacity));
    if (srcA <= 0) return;

    const idx = (iy * this.width + ix) * 4;
    if (srcA >= 0.999) {
      this.data[idx] = clampByte(rgba[0]);
      this.data[idx + 1] = clampByte(rgba[1]);
      this.data[idx + 2] = clampByte(rgba[2]);
      this.data[idx + 3] = 255;
      return;
    }

    const dstA = this.data[idx + 3] / 255;
    const outA = srcA + dstA * (1 - srcA);
    if (outA <= 0) return;

    const sr = rgba[0];
    const sg = rgba[1];
    const sb = rgba[2];
    const dr = this.data[idx];
    const dg = this.data[idx + 1];
    const db = this.data[idx + 2];

    this.data[idx] = clampByte((sr * srcA + dr * dstA * (1 - srcA)) / outA);
    this.data[idx + 1] = clampByte((sg * srcA + dg * dstA * (1 - srcA)) / outA);
    this.data[idx + 2] = clampByte((sb * srcA + db * dstA * (1 - srcA)) / outA);
    this.data[idx + 3] = clampByte(outA * 255);
  }

  blit(src: PixelBuffer, dx: number, dy: number, opts: BlitOptions = {}): void {
    const scale = Math.max(1, Math.round(opts.scale ?? 1));
    const flipX = Boolean(opts.flipX);
    const flipY = Boolean(opts.flipY);
    const rotation = opts.rotation ?? 0;
    const opacity = opts.opacity ?? 1;
    const blend = opts.blend !== false;
    if (opacity <= 0) return;

    const sw = src.width;
    const sh = src.height;
    const rotW = rotation === 90 || rotation === 270 ? sh : sw;
    const rotH = rotation === 90 || rotation === 270 ? sw : sh;
    const destX0 = Math.round(dx);
    const destY0 = Math.round(dy);

    for (let ry = 0; ry < rotH; ry++) {
      for (let rx = 0; rx < rotW; rx++) {
        let sx = rx;
        let sy = ry;
        if (rotation === 90) {
          sx = ry;
          sy = sh - 1 - rx;
        } else if (rotation === 180) {
          sx = sw - 1 - rx;
          sy = sh - 1 - ry;
        } else if (rotation === 270) {
          sx = sw - 1 - ry;
          sy = rx;
        }
        if (flipX) sx = sw - 1 - sx;
        if (flipY) sy = sh - 1 - sy;

        const rgba = src.getPixel(sx, sy);
        if (rgba[3] === 0 && blend) continue;

        for (let oy = 0; oy < scale; oy++) {
          const py = destY0 + ry * scale + oy;
          if (py < 0 || py >= this.height) continue;
          for (let ox = 0; ox < scale; ox++) {
            const px = destX0 + rx * scale + ox;
            if (px < 0 || px >= this.width) continue;
            if (blend) {
              this.blendPixel(px, py, rgba, opacity);
            } else {
              this.setPixel(px, py, rgba);
            }
          }
        }
      }
    }
  }

  isEmpty(): boolean {
    for (let i = 3; i < this.data.length; i += 4) {
      if (this.data[i] !== 0) return false;
    }
    return true;
  }

  getBoundingBox(): { x: number; y: number; w: number; h: number } | null {
    let minX = this.width;
    let minY = this.height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const a = this.data[(y * this.width + x) * 4 + 3];
        if (a > 0) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < minX || maxY < minY) return null;
    return {
      x: minX,
      y: minY,
      w: maxX - minX + 1,
      h: maxY - minY + 1,
    };
  }

  colorHistogram(maxEntries = 32): Array<{ hex: string; count: number }> {
    const counts = new Map<string, number>();
    for (let i = 0; i < this.data.length; i += 4) {
      const a = this.data[i + 3];
      if (a === 0) continue;
      const hex = rgbaToHex([this.data[i], this.data[i + 1], this.data[i + 2], a]);
      counts.set(hex, (counts.get(hex) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([hex, count]) => ({ hex, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, maxEntries);
  }
}
