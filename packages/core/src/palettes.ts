import type { PaletteColor, RGBA } from './types.js';

const KEY_CHARS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ@#$%*+=?';

export function keyForIndex(idx: number): string {
  return KEY_CHARS[idx % KEY_CHARS.length];
}

export function clampByte(n: number): number {
  if (n <= 0) return 0;
  if (n >= 255) return 255;
  return Math.round(n);
}

/**
 * Parses a hex color, rgb/rgba string, 'transparent'/'!', or single-char legend/palette key.
 */
export function parseColor(
  input: string | undefined | null,
  legend?: Record<string, string>,
): RGBA | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (trimmed.length === 1 && legend && legend[trimmed] !== undefined) {
    return parseColor(legend[trimmed]);
  }

  const lower = trimmed.toLowerCase();
  if (lower === 'transparent' || lower === 'none' || lower === '!' || lower === 'erase') {
    return [0, 0, 0, 0];
  }

  if (lower.startsWith('#')) {
    const hex = lower.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) : 255;
      if ([r, g, b, a].some(Number.isNaN)) return null;
      return [r, g, b, a];
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) : 255;
      if ([r, g, b, a].some(Number.isNaN)) return null;
      return [r, g, b, a];
    }
    return null;
  }

  const rgbMatch = lower.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+))?\s*\)$/,
  );
  if (rgbMatch) {
    const r = clampByte(Number(rgbMatch[1]));
    const g = clampByte(Number(rgbMatch[2]));
    const b = clampByte(Number(rgbMatch[3]));
    const aRaw = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
    const a = aRaw <= 1 ? clampByte(aRaw * 255) : clampByte(aRaw);
    return [r, g, b, a];
  }

  return null;
}

export function rgbaToHex(rgba: RGBA, includeAlpha = false): string {
  const [r, g, b, a] = rgba;
  const h = (n: number) => clampByte(n).toString(16).padStart(2, '0');
  if (includeAlpha || a < 255) {
    return `#${h(r)}${h(g)}${h(b)}${h(a)}`;
  }
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return [0, 0, l];
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  h /= 6;
  return [h * 360, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = (((h % 360) + 360) % 360) / 360;
  if (s === 0) {
    const v = clampByte(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    clampByte(hue2rgb(p, q, hn + 1 / 3) * 255),
    clampByte(hue2rgb(p, q, hn) * 255),
    clampByte(hue2rgb(p, q, hn - 1 / 3) * 255),
  ];
}

export function relativeLuminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * Converts sRGB [0..255] to CIELAB D65 for perceptually accurate color distance.
 */
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lin = (c: number) => {
    const n = c / 255;
    return n <= 0.04045 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
  };
  const rl = lin(r);
  const gl = lin(g);
  const bl = lin(b);

  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175) / 1.0;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function deltaE(
  lab1: readonly [number, number, number],
  lab2: readonly [number, number, number],
): number {
  const dl = lab1[0] - lab2[0];
  const da = lab1[1] - lab2[1];
  const db = lab1[2] - lab2[2];
  return Math.sqrt(dl * dl + da * da + db * db);
}

/**
 * Pixel-art hue shifting: highlights lean slightly warmer/yellow and lighter;
 * shadows lean slightly cooler/blue-violet and darker.
 */
export function hueShiftColor(
  rgba: RGBA,
  direction: 'highlight' | 'shadow',
  strength = 0.22,
): RGBA {
  const [r, g, b, a] = rgba;
  if (a === 0) return [0, 0, 0, 0];
  const [h, s, l] = rgbToHsl(r, g, b);

  const moveToward = (targetHue: number, amount: number) => {
    let diff = targetHue - h;
    if (diff > 180) diff -= 360;
    if (diff < -180) diff += 360;
    return h + diff * amount;
  };

  if (direction === 'highlight') {
    const nextH = s > 0.06 ? moveToward(52, strength * 0.65) : h;
    const nextS = Math.max(0, Math.min(1, s * (1 - strength * 0.18)));
    const nextL = Math.max(0, Math.min(0.96, l + (1 - l) * strength * 0.55));
    const [nr, ng, nb] = hslToRgb(nextH, nextS, nextL);
    return [nr, ng, nb, a];
  }

  const nextH = s > 0.06 ? moveToward(255, strength * 0.65) : h;
  const nextS = Math.max(0, Math.min(1, s + (1 - s) * strength * 0.22));
  const nextL = Math.max(0.05, Math.min(1, l * (1 - strength * 0.55)));
  const [nr, ng, nb] = hslToRgb(nextH, nextS, nextL);
  return [nr, ng, nb, a];
}

export function buildPaletteFromHexes(
  hexes: string[],
  prefix = 'pal',
): PaletteColor[] {
  return hexes.map((hex, idx) => ({
    id: `${prefix}-${idx}`,
    hex: hex.toLowerCase(),
    key: keyForIndex(idx),
  }));
}

export const PRESET_PALETTES: Record<string, string[]> = {
  pico8: [
    '#000000', '#1d2b53', '#7e2553', '#008751',
    '#ab5236', '#5f574f', '#c2c3c7', '#fff1e8',
    '#ff004d', '#ffa300', '#ffec27', '#00e436',
    '#29adff', '#83769c', '#ff77a8', '#ffccaa',
  ],
  sweetie16: [
    '#1a1c2c', '#5d275d', '#b13e53', '#ef7d57',
    '#ffcd75', '#a7f070', '#38b764', '#257179',
    '#29366f', '#3b5dc9', '#41a6f6', '#73eff7',
    '#f4f4f4', '#94b0c2', '#566c86', '#333c57',
  ],
  endesga32: [
    '#be4a2f', '#d77643', '#ead4aa', '#e4a672',
    '#b86f50', '#733e39', '#3e2731', '#a22633',
    '#e43b44', '#f77622', '#feae34', '#fee761',
    '#63c74d', '#3e8948', '#265c42', '#193c3e',
    '#124e89', '#0099db', '#2ce8f5', '#ffffff',
    '#c0cbdc', '#8b9bb4', '#5a6988', '#3a4466',
    '#262b44', '#181425', '#ff0044', '#68386c',
    '#b55088', '#f6757a', '#e8b796', '#c28569',
  ],
  dawnbringer16: [
    '#140c1c', '#442434', '#30346d', '#4e4a4e',
    '#854c30', '#346524', '#d04648', '#757161',
    '#597dce', '#d27d2c', '#8595a1', '#6daa2c',
    '#d2aa99', '#6dc2ca', '#dad45e', '#deeed6',
  ],
  gameboy: [
    '#0f380f', '#306230', '#8bac0f', '#9bbc0f',
  ],
  nes: [
    '#000000', '#fcfcfc', '#f8f8f8', '#bcbcbc',
    '#7c7c7c', '#a4e4fc', '#3cbcfc', '#0078f8',
    '#0000fc', '#b8b8f8', '#6888fc', '#0058f8',
    '#0000bc', '#d8b8f8', '#9878f8', '#6844fc',
    '#4428bc', '#f8b8f8', '#f878f8', '#d800cc',
    '#940084', '#f8a4c0', '#f85898', '#e40058',
    '#a80020', '#f0d0b0', '#f87858', '#f83800',
    '#a81000', '#fce0a8', '#fca044', '#e45c10',
    '#881400', '#f8d878', '#f8b800', '#ac7c00',
    '#503000', '#d8f878', '#b8f818', '#00b800',
    '#007800', '#b8f8b8', '#58d854', '#00a800',
    '#006800', '#b8f8d8', '#58f898', '#00a844',
    '#005800', '#00fcfc', '#00e8d8', '#008888',
    '#004058',
  ],
  apollo: [
    '#172038', '#253a5e', '#3c5e8b', '#4f8fba',
    '#73bed3', '#a4dddb', '#19332d', '#25562e',
    '#468232', '#75a743', '#a8ca58', '#d0da91',
    '#4d2b32', '#7a4841', '#ad7757', '#c09473',
    '#d7b594', '#e7d5b3', '#341c27', '#602c2c',
    '#884b2b', '#be772b', '#de9e41', '#e8c170',
    '#241527', '#411d31', '#752438', '#a53030',
    '#cf573c', '#da863e', '#1e1d39', '#402751',
    '#7a367b', '#a23e8c', '#c65197', '#df84a5',
    '#090a14', '#10141f', '#151d28', '#202e37',
    '#394a50', '#577277', '#819796', '#a8b5b2',
    '#c7cfcc', '#ebede9',
  ],
  pastel16: [
    '#2b2838', '#4d455d', '#7a6f9b', '#b8b2d8',
    '#f4f1ea', '#f9c5d1', '#f694c1', '#e47297',
    '#ffd8be', '#ffe9b8', '#cdeac0', '#8fd694',
    '#9be8e0', '#89c2d9', '#6c91bf', '#a389d4',
  ],
};

export function getPresetPalette(name: string): PaletteColor[] | null {
  const key = name.trim().toLowerCase();
  const hexes = PRESET_PALETTES[key];
  if (!hexes) return null;
  return buildPaletteFromHexes(hexes, key);
}
