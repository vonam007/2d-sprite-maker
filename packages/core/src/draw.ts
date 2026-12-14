import { expandAsciiRle } from './ascii.js';
import { removeBackgroundRGBA } from './bg-removal.js';
import { PixelBuffer } from './buffer.js';
import { drawBitmapText } from './font.js';
import {
  clampByte,
  deltaE,
  hueShiftColor,
  parseColor,
  relativeLuminance,
  rgbToLab,
} from './palettes.js';
import type { DitherPattern, DrawOp, RGBA, ShadeDirection } from './types.js';

export interface DrawContext {
  legend?: Record<string, string>;
  resolveBuffer?: (
    artboardId?: string,
    frameIndex?: number,
    layerId?: string,
  ) => PixelBuffer | null;
}

const BAYER_2X2 = [
  [0 / 4, 2 / 4],
  [3 / 4, 1 / 4],
];

const BAYER_4X4 = [
  [0 / 16, 8 / 16, 2 / 16, 10 / 16],
  [12 / 16, 4 / 16, 14 / 16, 6 / 16],
  [3 / 16, 11 / 16, 1 / 16, 9 / 16],
  [15 / 16, 7 / 16, 13 / 16, 5 / 16],
];

function stampBrush(
  buf: PixelBuffer,
  cx: number,
  cy: number,
  thickness: number,
  color: RGBA,
): number {
  let changed = 0;
  const t = Math.max(1, Math.round(thickness));
  if (t === 1) {
    return buf.setPixel(cx, cy, color) ? 1 : 0;
  }
  const r = Math.floor(t / 2);
  const start = -r;
  const end = start + t - 1;
  for (let dy = start; dy <= end; dy++) {
    for (let dx = start; dx <= end; dx++) {
      if (t >= 3 && dx * dx + dy * dy > (t * 0.5) * (t * 0.5) + 0.5) continue;
      if (buf.setPixel(cx + dx, cy + dy, color)) changed++;
    }
  }
  return changed;
}

function drawBresenhamLine(
  buf: PixelBuffer,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: RGBA,
  thickness = 1,
): number {
  let ix1 = Math.round(x1);
  let iy1 = Math.round(y1);
  const ix2 = Math.round(x2);
  const iy2 = Math.round(y2);
  const dx = Math.abs(ix2 - ix1);
  const dy = Math.abs(iy2 - iy1);
  const sx = ix1 < ix2 ? 1 : -1;
  const sy = iy1 < iy2 ? 1 : -1;
  let err = dx - dy;
  let changed = 0;

  while (true) {
    changed += stampBrush(buf, ix1, iy1, thickness, color);
    if (ix1 === ix2 && iy1 === iy2) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      ix1 += sx;
    }
    if (e2 < dx) {
      err += dx;
      iy1 += sy;
    }
  }
  return changed;
}

function drawRect(
  buf: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  color: RGBA,
  fill: boolean,
  radius = 0,
): number {
  const x0 = Math.round(x);
  const y0 = Math.round(y);
  const rw = Math.round(w);
  const rh = Math.round(h);
  if (rw <= 0 || rh <= 0) return 0;

  const r = Math.max(0, Math.min(Math.floor(Math.min(rw, rh) / 2), Math.round(radius)));
  let changed = 0;

  const isInsideRounded = (px: number, py: number): boolean => {
    const lx = px - x0;
    const ly = py - y0;
    if (lx < 0 || ly < 0 || lx >= rw || ly >= rh) return false;
    if (r === 0) return true;
    const cx =
      lx < r ? r - 0.5 : lx >= rw - r ? rw - r - 0.5 : lx;
    const cy =
      ly < r ? r - 0.5 : ly >= rh - r ? rh - r - 0.5 : ly;
    if (cx === lx && cy === ly) return true;
    const dx = lx - cx;
    const dy = ly - cy;
    return dx * dx + dy * dy <= r * r + 0.25;
  };

  for (let py = y0; py < y0 + rh; py++) {
    for (let px = x0; px < x0 + rw; px++) {
      if (!isInsideRounded(px, py)) continue;
      if (fill) {
        if (buf.setPixel(px, py, color)) changed++;
      } else {
        const edge =
          !isInsideRounded(px - 1, py) ||
          !isInsideRounded(px + 1, py) ||
          !isInsideRounded(px, py - 1) ||
          !isInsideRounded(px, py + 1);
        if (edge && buf.setPixel(px, py, color)) changed++;
      }
    }
  }
  return changed;
}

function drawEllipse(
  buf: PixelBuffer,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: RGBA,
  fill: boolean,
): number {
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  const irx = Math.max(0, Math.round(rx));
  const iry = Math.max(0, Math.round(ry));
  let changed = 0;

  if (irx === 0 && iry === 0) {
    return buf.setPixel(icx, icy, color) ? 1 : 0;
  }
  if (irx === 0) {
    return drawBresenhamLine(buf, icx, icy - iry, icx, icy + iry, color);
  }
  if (iry === 0) {
    return drawBresenhamLine(buf, icx - irx, icy, icx + irx, icy, color);
  }

  if (fill) {
    const rx2 = irx * irx;
    const ry2 = iry * iry;
    for (let dy = -iry; dy <= iry; dy++) {
      for (let dx = -irx; dx <= irx; dx++) {
        if ((dx * dx) / rx2 + (dy * dy) / ry2 <= 1.0001) {
          if (buf.setPixel(icx + dx, icy + dy, color)) changed++;
        }
      }
    }
    return changed;
  }

  // Midpoint ellipse algorithm
  const plot4 = (x: number, y: number) => {
    if (buf.setPixel(icx + x, icy + y, color)) changed++;
    if (x !== 0 && buf.setPixel(icx - x, icy + y, color)) changed++;
    if (y !== 0 && buf.setPixel(icx + x, icy - y, color)) changed++;
    if (x !== 0 && y !== 0 && buf.setPixel(icx - x, icy - y, color)) changed++;
  };

  let x = 0;
  let y = iry;
  const rx2 = irx * irx;
  const ry2 = iry * iry;
  const twoRx2 = 2 * rx2;
  const twoRy2 = 2 * ry2;
  let px = 0;
  let py = twoRx2 * y;

  // Region 1
  let p = Math.round(ry2 - rx2 * iry + 0.25 * rx2);
  while (px < py) {
    plot4(x, y);
    x++;
    px += twoRy2;
    if (p < 0) {
      p += ry2 + px;
    } else {
      y--;
      py -= twoRx2;
      p += ry2 + px - py;
    }
  }

  // Region 2
  p = Math.round(
    ry2 * (x + 0.5) * (x + 0.5) + rx2 * (y - 1) * (y - 1) - rx2 * ry2,
  );
  while (y >= 0) {
    plot4(x, y);
    y--;
    py -= twoRx2;
    if (p > 0) {
      p += rx2 - py;
    } else {
      x++;
      px += twoRy2;
      p += rx2 - py + px;
    }
  }

  return changed;
}

function drawPolygon(
  buf: PixelBuffer,
  points: Array<[number, number]>,
  color: RGBA,
  fill: boolean,
): number {
  if (points.length < 2) return 0;
  let changed = 0;

  if (fill && points.length >= 3) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, py] of points) {
      const iy = Math.round(py);
      if (iy < minY) minY = iy;
      if (iy > maxY) maxY = iy;
    }
    minY = Math.max(0, minY);
    maxY = Math.min(buf.height - 1, maxY);

    for (let y = minY; y <= maxY; y++) {
      const scanY = y + 0.5;
      const intersections: number[] = [];
      for (let i = 0; i < points.length; i++) {
        const [x1, y1] = points[i];
        const [x2, y2] = points[(i + 1) % points.length];
        if ((y1 <= scanY && y2 > scanY) || (y2 <= scanY && y1 > scanY)) {
          const t = (scanY - y1) / (y2 - y1);
          intersections.push(x1 + t * (x2 - x1));
        }
      }
      intersections.sort((a, b) => a - b);
      for (let k = 0; k + 1 < intersections.length; k += 2) {
        const startX = Math.max(0, Math.ceil(intersections[k] - 0.5));
        const endX = Math.min(buf.width - 1, Math.floor(intersections[k + 1] - 0.5));
        for (let x = startX; x <= endX; x++) {
          if (buf.setPixel(x, y, color)) changed++;
        }
      }
    }
  }

  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    changed += drawBresenhamLine(buf, x1, y1, x2, y2, color);
  }
  return changed;
}

function drawBezier(
  buf: PixelBuffer,
  points: Array<[number, number]>,
  color: RGBA,
  thickness = 1,
): number {
  if (points.length < 2) return 0;
  if (points.length === 2) {
    return drawBresenhamLine(
      buf,
      points[0][0],
      points[0][1],
      points[1][0],
      points[1][1],
      color,
      thickness,
    );
  }
  let estLen = 0;
  for (let i = 1; i < points.length; i++) {
    estLen += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  const steps = Math.max(12, Math.ceil(estLen * 2));
  const evalCasteljau = (t: number): [number, number] => {
    let cur = points.map(([x, y]) => [x, y] as [number, number]);
    while (cur.length > 1) {
      const next: Array<[number, number]> = [];
      for (let i = 0; i < cur.length - 1; i++) {
        next.push([
          cur[i][0] + (cur[i + 1][0] - cur[i][0]) * t,
          cur[i][1] + (cur[i + 1][1] - cur[i][1]) * t,
        ]);
      }
      cur = next;
    }
    return cur[0];
  };

  let changed = 0;
  let prev = evalCasteljau(0);
  for (let s = 1; s <= steps; s++) {
    const next = evalCasteljau(s / steps);
    changed += drawBresenhamLine(buf, prev[0], prev[1], next[0], next[1], color, thickness);
    prev = next;
  }
  return changed;
}

function floodFill(
  buf: PixelBuffer,
  sx: number,
  sy: number,
  color: RGBA,
  tolerance = 0,
): number {
  const x0 = Math.round(sx);
  const y0 = Math.round(sy);
  if (!buf.inBounds(x0, y0)) return 0;

  const target = buf.getPixel(x0, y0);
  if (
    target[0] === color[0] &&
    target[1] === color[1] &&
    target[2] === color[2] &&
    target[3] === color[3]
  ) {
    return 0;
  }

  const targetLab = target[3] > 0 ? rgbToLab(target[0], target[1], target[2]) : null;
  const matches = (rgba: RGBA): boolean => {
    if (target[3] === 0 && rgba[3] === 0) return true;
    if (target[3] === 0 || rgba[3] === 0) return false;
    if (tolerance <= 0) {
      return (
        rgba[0] === target[0] &&
        rgba[1] === target[1] &&
        rgba[2] === target[2] &&
        rgba[3] === target[3]
      );
    }
    if (!targetLab) return false;
    return deltaE(rgbToLab(rgba[0], rgba[1], rgba[2]), targetLab) <= tolerance;
  };

  const w = buf.width;
  const h = buf.height;
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const startIdx = y0 * w + x0;
  queue[tail++] = startIdx;
  visited[startIdx] = 1;
  let changed = 0;

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (buf.setPixel(x, y, color)) changed++;

    const ns = [
      x > 0 ? idx - 1 : -1,
      x < w - 1 ? idx + 1 : -1,
      y > 0 ? idx - w : -1,
      y < h - 1 ? idx + w : -1,
    ];
    for (const n of ns) {
      if (n < 0 || visited[n]) continue;
      const nx = n % w;
      const ny = (n - nx) / w;
      if (matches(buf.getPixel(nx, ny))) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
  }
  return changed;
}

function applyAscii(
  buf: PixelBuffer,
  op: Extract<DrawOp, { op: 'ascii' }>,
  sharedLegend?: Record<string, string>,
): number {
  const mergedLegend = { ...sharedLegend, ...op.legend };
  const ox = Math.round(op.x ?? 0);
  const oy = Math.round(op.y ?? 0);
  let changed = 0;

  for (let rowIdx = 0; rowIdx < op.rows.length; rowIdx++) {
    let row = op.rle ? expandAsciiRle(op.rows[rowIdx]) : op.rows[rowIdx];
    if (op.mirrorX && row.length > 0) {
      const tail =
        op.mirrorCenter === 'odd'
          ? row.slice(0, -1).split('').reverse().join('')
          : row.split('').reverse().join('');
      row = row + tail;
    }
    for (let colIdx = 0; colIdx < row.length; colIdx++) {
      const ch = row[colIdx];
      if (ch === '.' || ch === ' ') continue;
      if (ch === '!') {
        if (buf.setPixel(ox + colIdx, oy + rowIdx, [0, 0, 0, 0])) changed++;
        continue;
      }
      const color = parseColor(ch, mergedLegend);
      if (color && buf.setPixel(ox + colIdx, oy + rowIdx, color)) {
        changed++;
      }
    }
  }
  return changed;
}

function applyGradient(
  buf: PixelBuffer,
  op: Extract<DrawOp, { op: 'gradient' }>,
  legend?: Record<string, string>,
): number {
  const fromC = parseColor(op.from, legend);
  const toC = parseColor(op.to, legend);
  if (!fromC || !toC) return 0;

  const rx = Math.round(op.x ?? 0);
  const ry = Math.round(op.y ?? 0);
  const rw = Math.round(op.w ?? buf.width);
  const rh = Math.round(op.h ?? buf.height);
  const dir = op.direction ?? 'vertical';
  const dither = op.dither ?? 'none';
  const maskOpaque = op.maskToNonTransparent ?? false;
  let changed = 0;

  for (let py = ry; py < ry + rh; py++) {
    for (let px = rx; px < rx + rw; px++) {
      if (!buf.inBounds(px, py)) continue;
      if (maskOpaque && buf.getPixel(px, py)[3] === 0) continue;

      const nx = rw > 1 ? (px - rx) / (rw - 1) : 0;
      const ny = rh > 1 ? (py - ry) / (rh - 1) : 0;
      let t = ny;
      if (dir === 'horizontal') t = nx;
      else if (dir === 'diagonal') t = (nx + ny) / 2;
      else if (dir === 'radial') {
        const dx = nx * 2 - 1;
        const dy = ny * 2 - 1;
        t = Math.min(1, Math.hypot(dx, dy));
      }

      let rgba: RGBA;
      if (dither === 'bayer2') {
        const threshold = BAYER_2X2[((py % 2) + 2) % 2][((px % 2) + 2) % 2];
        rgba = t > threshold ? toC : fromC;
      } else if (dither === 'bayer4') {
        const threshold = BAYER_4X4[((py % 4) + 4) % 4][((px % 4) + 4) % 4];
        rgba = t > threshold ? toC : fromC;
      } else {
        rgba = [
          clampByte(fromC[0] + (toC[0] - fromC[0]) * t),
          clampByte(fromC[1] + (toC[1] - fromC[1]) * t),
          clampByte(fromC[2] + (toC[2] - fromC[2]) * t),
          clampByte(fromC[3] + (toC[3] - fromC[3]) * t),
        ];
      }
      if (buf.setPixel(px, py, rgba)) changed++;
    }
  }
  return changed;
}

function matchDitherPattern(x: number, y: number, pattern: DitherPattern): boolean {
  const mx = ((x % 4) + 4) % 4;
  const my = ((y % 4) + 4) % 4;
  switch (pattern) {
    case 'checker':
      return ((x + y) & 1) === 0;
    case 'bayer25':
      return BAYER_4X4[my][mx] < 0.25;
    case 'bayer75':
      return BAYER_4X4[my][mx] < 0.75;
    case 'hstripe':
      return (y & 1) === 0;
    case 'vstripe':
      return (x & 1) === 0;
    case 'brick':
      return my === 0 || (my < 2 ? mx === 0 : mx === 2);
  }
}

function applyDitherFill(
  buf: PixelBuffer,
  op: Extract<DrawOp, { op: 'dither_fill' }>,
  legend?: Record<string, string>,
): number {
  const colorA = parseColor(op.colorA, legend);
  if (!colorA) return 0;
  const colorB = op.colorB ? parseColor(op.colorB, legend) : null;
  const rx = Math.round(op.x ?? 0);
  const ry = Math.round(op.y ?? 0);
  const rw = Math.round(op.w ?? buf.width);
  const rh = Math.round(op.h ?? buf.height);
  const pattern = op.pattern ?? 'checker';
  const maskOpaque = op.maskToNonTransparent ?? false;
  let changed = 0;

  for (let py = ry; py < ry + rh; py++) {
    for (let px = rx; px < rx + rw; px++) {
      if (!buf.inBounds(px, py)) continue;
      if (maskOpaque && buf.getPixel(px, py)[3] === 0) continue;
      const hitA = matchDitherPattern(px, py, pattern);
      if (hitA) {
        if (buf.setPixel(px, py, colorA)) changed++;
      } else if (colorB) {
        if (buf.setPixel(px, py, colorB)) changed++;
      }
    }
  }
  return changed;
}

function applyOutline(
  buf: PixelBuffer,
  color: RGBA,
  connectivity: 4 | 8 = 4,
  inside = false,
): number {
  const snap = buf.clone();
  const w = buf.width;
  const h = buf.height;
  const dirs =
    connectivity === 8
      ? [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ]
      : [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ];
  let changed = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const centerAlpha = snap.getPixel(x, y)[3];
      if (!inside) {
        if (centerAlpha > 0) continue;
        let hasOpaqueNeighbor = false;
        for (const [dx, dy] of dirs) {
          if (snap.getPixel(x + dx, y + dy)[3] > 0) {
            hasOpaqueNeighbor = true;
            break;
          }
        }
        if (hasOpaqueNeighbor && buf.setPixel(x, y, color)) {
          changed++;
        }
      } else {
        if (centerAlpha === 0) continue;
        let touchesEdge = false;
        for (const [dx, dy] of dirs) {
          const nx = x + dx;
          const ny = y + dy;
          if (!snap.inBounds(nx, ny) || snap.getPixel(nx, ny)[3] === 0) {
            touchesEdge = true;
            break;
          }
        }
        if (touchesEdge && buf.setPixel(x, y, color)) {
          changed++;
        }
      }
    }
  }
  return changed;
}

function applyShade(
  buf: PixelBuffer,
  light: ShadeDirection = 'top-left',
  strength = 0.25,
  highlightStrength?: number,
  shadowStrength?: number,
  skipDarkOutlines = true,
): number {
  const snap = buf.clone();
  const w = buf.width;
  const h = buf.height;

  const lightVecs: Record<ShadeDirection, [number, number][]> = {
    'top-left': [
      [0, -1],
      [-1, 0],
    ],
    top: [[0, -1]],
    'top-right': [
      [0, -1],
      [1, 0],
    ],
    left: [[-1, 0]],
    right: [[1, 0]],
  };
  const lDirs = lightVecs[light];
  const sDirs: [number, number][] = lDirs.map(([dx, dy]) => [-dx, -dy]);

  const isBoundary = (x: number, y: number): boolean => {
    if (!snap.inBounds(x, y)) return true;
    const p = snap.getPixel(x, y);
    if (p[3] === 0) return true;
    if (skipDarkOutlines && relativeLuminance(p[0], p[1], p[2]) < 0.14) {
      return true;
    }
    return false;
  };

  let changed = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = snap.getPixel(x, y);
      if (p[3] === 0) continue;
      if (skipDarkOutlines && relativeLuminance(p[0], p[1], p[2]) < 0.14) {
        continue;
      }

      const litEdge = lDirs.some(([dx, dy]) => isBoundary(x + dx, y + dy));
      const shadowEdge = sDirs.some(([dx, dy]) => isBoundary(x + dx, y + dy));

      if (litEdge && !shadowEdge) {
        const next = hueShiftColor(p, 'highlight', highlightStrength ?? strength);
        if (buf.setPixel(x, y, next)) changed++;
      } else if (shadowEdge && !litEdge) {
        const next = hueShiftColor(p, 'shadow', shadowStrength ?? strength);
        if (buf.setPixel(x, y, next)) changed++;
      }
    }
  }
  return changed;
}

function applyReplaceColor(
  buf: PixelBuffer,
  op: Extract<DrawOp, { op: 'replace_color' }>,
  legend?: Record<string, string>,
): number {
  const pairs: Array<{ from: RGBA; fromLab: [number, number, number]; to: RGBA }> = [];
  if (op.map) {
    for (const [k, v] of Object.entries(op.map)) {
      const fc = parseColor(k, legend);
      const tc = parseColor(v, legend);
      if (fc && tc) {
        pairs.push({ from: fc, fromLab: rgbToLab(fc[0], fc[1], fc[2]), to: tc });
      }
    }
  }
  if (op.from && op.to) {
    const fc = parseColor(op.from, legend);
    const tc = parseColor(op.to, legend);
    if (fc && tc) {
      pairs.push({ from: fc, fromLab: rgbToLab(fc[0], fc[1], fc[2]), to: tc });
    }
  }
  if (pairs.length === 0) return 0;

  const tol = op.tolerance ?? 0;
  let changed = 0;
  for (let y = 0; y < buf.height; y++) {
    for (let x = 0; x < buf.width; x++) {
      const p = buf.getPixel(x, y);
      for (const pair of pairs) {
        if (p[3] === 0 && pair.from[3] === 0) {
          if (buf.setPixel(x, y, pair.to)) changed++;
          break;
        }
        if (p[3] === 0 || pair.from[3] === 0) continue;
        const match =
          tol <= 0
            ? p[0] === pair.from[0] &&
              p[1] === pair.from[1] &&
              p[2] === pair.from[2] &&
              p[3] === pair.from[3]
            : deltaE(rgbToLab(p[0], p[1], p[2]), pair.fromLab) <= tol;
        if (match) {
          if (buf.setPixel(x, y, pair.to)) changed++;
          break;
        }
      }
    }
  }
  return changed;
}

function applyMirror(
  buf: PixelBuffer,
  axis: 'x' | 'y' = 'x',
  sourceHalf: 'left' | 'right' | 'top' | 'bottom' = axis === 'x' ? 'left' : 'top',
): number {
  const w = buf.width;
  const h = buf.height;
  let changed = 0;
  if (axis === 'x') {
    const half = Math.floor(w / 2);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < half; x++) {
        const mx = w - 1 - x;
        if (sourceHalf === 'right') {
          if (buf.setPixel(x, y, buf.getPixel(mx, y))) changed++;
        } else {
          if (buf.setPixel(mx, y, buf.getPixel(x, y))) changed++;
        }
      }
    }
  } else {
    const half = Math.floor(h / 2);
    for (let y = 0; y < half; y++) {
      const my = h - 1 - y;
      for (let x = 0; x < w; x++) {
        if (sourceHalf === 'bottom') {
          if (buf.setPixel(x, y, buf.getPixel(x, my))) changed++;
        } else {
          if (buf.setPixel(x, my, buf.getPixel(x, y))) changed++;
        }
      }
    }
  }
  return changed;
}

function applyShift(
  buf: PixelBuffer,
  dx: number,
  dy: number,
  wrap = false,
): number {
  const snap = buf.clone();
  const w = buf.width;
  const h = buf.height;
  const idx = Math.round(dx);
  const idy = Math.round(dy);
  buf.clear();
  let changed = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = snap.getPixel(x, y);
      if (px[3] === 0) continue;
      let tx = x + idx;
      let ty = y + idy;
      if (wrap) {
        tx = ((tx % w) + w) % w;
        ty = ((ty % h) + h) % h;
      }
      if (buf.setPixel(tx, ty, px)) changed++;
    }
  }
  return changed;
}

function applyFlip(buf: PixelBuffer, axis: 'x' | 'y'): number {
  const snap = buf.clone();
  const w = buf.width;
  const h = buf.height;
  let changed = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = axis === 'x' ? w - 1 - x : x;
      const sy = axis === 'y' ? h - 1 - y : y;
      if (buf.setPixel(x, y, snap.getPixel(sx, sy))) changed++;
    }
  }
  return changed;
}

function applyRotate90(buf: PixelBuffer, steps = 1): number {
  const norm = ((steps % 4) + 4) % 4;
  if (norm === 0) return 0;
  const snap = buf.clone();
  const w = buf.width;
  const h = buf.height;
  buf.clear();
  let changed = 0;

  // Map centered around canvas center when non-square, exact corner when square
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = snap.getPixel(x, y);
      if (p[3] === 0) continue;
      const lx = x - cx;
      const ly = y - cy;
      let rx = lx;
      let ry = ly;
      if (norm === 1) {
        rx = -ly;
        ry = lx;
      } else if (norm === 2) {
        rx = -lx;
        ry = -ly;
      } else if (norm === 3) {
        rx = ly;
        ry = -lx;
      }
      if (buf.setPixel(Math.round(cx + rx), Math.round(cy + ry), p)) changed++;
    }
  }
  return changed;
}

export function executeDrawOp(
  buf: PixelBuffer,
  op: DrawOp,
  ctx: DrawContext = {},
): number {
  const legend = ctx.legend;
  switch (op.op) {
    case 'clear': {
      const c = op.color ? parseColor(op.color, legend) : undefined;
      buf.clear(c ?? undefined);
      return buf.width * buf.height;
    }
    case 'pixels': {
      let changed = 0;
      for (const [x, y, colorStr] of op.points) {
        const c = parseColor(colorStr, legend);
        if (c && buf.setPixel(x, y, c)) changed++;
      }
      return changed;
    }
    case 'line': {
      const c = parseColor(op.color, legend);
      if (!c) return 0;
      return drawBresenhamLine(buf, op.x1, op.y1, op.x2, op.y2, c, op.thickness ?? 1);
    }
    case 'rect': {
      const c = parseColor(op.color, legend);
      if (!c) return 0;
      return drawRect(buf, op.x, op.y, op.w, op.h, c, op.fill ?? true, op.radius ?? 0);
    }
    case 'ellipse': {
      const c = parseColor(op.color, legend);
      if (!c) return 0;
      return drawEllipse(buf, op.cx, op.cy, op.rx, op.ry, c, op.fill ?? true);
    }
    case 'polygon': {
      const c = parseColor(op.color, legend);
      if (!c) return 0;
      return drawPolygon(buf, op.points, c, op.fill ?? true);
    }
    case 'bezier': {
      const c = parseColor(op.color, legend);
      if (!c) return 0;
      return drawBezier(buf, op.points, c, op.thickness ?? 1);
    }
    case 'fill': {
      const c = parseColor(op.color, legend);
      if (!c) return 0;
      return floodFill(buf, op.x, op.y, c, op.tolerance ?? 0);
    }
    case 'ascii':
      return applyAscii(buf, op, legend);
    case 'gradient':
      return applyGradient(buf, op, legend);
    case 'dither_fill':
      return applyDitherFill(buf, op, legend);
    case 'outline': {
      const c = parseColor(op.color, legend);
      if (!c) return 0;
      return applyOutline(buf, c, op.connectivity ?? 4, op.inside ?? false);
    }
    case 'shade':
      return applyShade(
        buf,
        op.light ?? 'top-left',
        op.strength ?? 0.25,
        op.highlightStrength,
        op.shadowStrength,
        op.skipDarkOutlines ?? true,
      );
    case 'replace_color':
      return applyReplaceColor(buf, op, legend);
    case 'mirror':
      return applyMirror(buf, op.axis ?? 'x', op.sourceHalf);
    case 'shift':
      return applyShift(buf, op.dx, op.dy, op.wrap ?? false);
    case 'flip':
      return applyFlip(buf, op.axis);
    case 'rotate90':
      return applyRotate90(buf, op.steps ?? 1);
    case 'copy_region': {
      const src =
        ctx.resolveBuffer?.(
          op.sourceArtboardId,
          op.sourceFrameIndex,
          op.sourceLayerId,
        ) ?? buf.clone();
      let changed = 0;
      const sw = Math.round(op.sw);
      const sh = Math.round(op.sh);
      const sx0 = Math.round(op.sx);
      const sy0 = Math.round(op.sy);
      const dx0 = Math.round(op.dx);
      const dy0 = Math.round(op.dy);
      for (let py = 0; py < sh; py++) {
        for (let px = 0; px < sw; px++) {
          const p = src.getPixel(sx0 + px, sy0 + py);
          if (op.blend !== false) {
            if (p[3] > 0) {
              buf.blendPixel(dx0 + px, dy0 + py, p, 1);
              changed++;
            }
          } else {
            if (buf.setPixel(dx0 + px, dy0 + py, p)) changed++;
          }
        }
      }
      return changed;
    }
    case 'text': {
      const c = parseColor(op.color, legend);
      if (!c) return 0;
      return drawBitmapText(
        buf,
        op.x,
        op.y,
        op.text,
        c,
        op.font ?? '3x5',
        op.scale ?? 1,
      );
    }
    case 'remove_bg': {
      const res = removeBackgroundRGBA(buf, {
        mode: op.mode ?? 'auto',
        tolerance: op.tolerance,
        keyColor: op.keyColor,
        seedPoints: op.seedPoints,
        contiguous: op.contiguous,
        removeInteriorHoles: op.removeInteriorHoles,
        defringe: op.defringe,
        erodeEdges: op.erodeEdges,
      });
      buf.data.set(res.buffer.data);
      return res.removedPixels;
    }
  }
}

export function executeDrawBatch(
  buf: PixelBuffer,
  ops: DrawOp[],
  ctx: DrawContext = {},
): {
  opsExecuted: number;
  changedPixels: number;
  bbox: { x: number; y: number; w: number; h: number } | null;
} {
  let changedPixels = 0;
  for (const op of ops) {
    changedPixels += executeDrawOp(buf, op, ctx);
  }
  return {
    opsExecuted: ops.length,
    changedPixels,
    bbox: buf.getBoundingBox(),
  };
}
