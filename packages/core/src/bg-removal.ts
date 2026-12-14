import { PixelBuffer } from './buffer.js';
import { deltaE, parseColor, rgbaToHex, rgbToLab } from './palettes.js';
import type { BgRemovalOptions, RGBA } from './types.js';

interface LabCluster {
  lab: [number, number, number];
  rgb: [number, number, number];
  count: number;
  touchesCorner: boolean;
  sidesMask: number; // bitmask: 1=top, 2=bottom, 4=left, 8=right
}

function buildLabField(buf: PixelBuffer): Float32Array {
  const count = buf.width * buf.height;
  const field = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    if (buf.data[o + 3] === 0) continue;
    const [L, a, b] = rgbToLab(buf.data[o], buf.data[o + 1], buf.data[o + 2]);
    field[i * 3] = L;
    field[i * 3 + 1] = a;
    field[i * 3 + 2] = b;
  }
  return field;
}

function labAt(field: Float32Array, idx: number): [number, number, number] {
  const o = idx * 3;
  return [field[o], field[o + 1], field[o + 2]];
}

function isCornerPixel(x: number, y: number, w: number, h: number): boolean {
  const nearLeft = x <= 1;
  const nearRight = x >= w - 2;
  const nearTop = y <= 1;
  const nearBottom = y >= h - 2;
  return (nearLeft || nearRight) && (nearTop || nearBottom);
}

function sideBits(x: number, y: number, w: number, h: number): number {
  let mask = 0;
  if (y <= 1) mask |= 1;
  if (y >= h - 2) mask |= 2;
  if (x <= 1) mask |= 4;
  if (x >= w - 2) mask |= 8;
  return mask;
}

function countBits(n: number): number {
  let c = 0;
  let v = n;
  while (v) {
    c += v & 1;
    v >>= 1;
  }
  return c;
}

function kMeansBorderClusters(
  buf: PixelBuffer,
  labField: Float32Array,
  maxClusters = 4,
): LabCluster[] {
  const w = buf.width;
  const h = buf.height;
  const samples: Array<{
    idx: number;
    x: number;
    y: number;
    lab: [number, number, number];
    rgb: [number, number, number];
    corner: boolean;
    sides: number;
  }> = [];

  const band = Math.min(2, Math.floor(Math.min(w, h) / 4));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const onBorder =
        x <= band || x >= w - 1 - band || y <= band || y >= h - 1 - band;
      if (!onBorder) continue;
      const idx = y * w + x;
      if (buf.data[idx * 4 + 3] < 128) continue;
      samples.push({
        idx,
        x,
        y,
        lab: labAt(labField, idx),
        rgb: [buf.data[idx * 4], buf.data[idx * 4 + 1], buf.data[idx * 4 + 2]],
        corner: isCornerPixel(x, y, w, h),
        sides: sideBits(x, y, w, h),
      });
    }
  }

  if (samples.length === 0) return [];

  // Farthest-point initialization
  const centroids: Array<[number, number, number]> = [samples[0].lab];
  const k = Math.min(maxClusters, samples.length);
  while (centroids.length < k) {
    let bestDist = -1;
    let bestLab: [number, number, number] | null = null;
    for (const s of samples) {
      let minD = Infinity;
      for (const c of centroids) {
        const d = deltaE(s.lab, c);
        if (d < minD) minD = d;
      }
      if (minD > bestDist) {
        bestDist = minD;
        bestLab = s.lab;
      }
    }
    if (!bestLab || bestDist < 12) break;
    centroids.push(bestLab);
  }

  const assignments = new Int32Array(samples.length);
  for (let iter = 0; iter < 8; iter++) {
    for (let i = 0; i < samples.length; i++) {
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const d = deltaE(samples[i].lab, centroids[c]);
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      assignments[i] = bestC;
    }

    const sums = centroids.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < samples.length; i++) {
      const c = assignments[i];
      sums[c][0] += samples[i].lab[0];
      sums[c][1] += samples[i].lab[1];
      sums[c][2] += samples[i].lab[2];
      sums[c][3] += 1;
    }
    for (let c = 0; c < centroids.length; c++) {
      if (sums[c][3] > 0) {
        centroids[c] = [
          sums[c][0] / sums[c][3],
          sums[c][1] / sums[c][3],
          sums[c][2] / sums[c][3],
        ];
      }
    }
  }

  const clusters: LabCluster[] = centroids.map((lab) => ({
    lab,
    rgb: [0, 0, 0],
    count: 0,
    touchesCorner: false,
    sidesMask: 0,
  }));
  const rgbSums = centroids.map(() => [0, 0, 0]);

  for (let i = 0; i < samples.length; i++) {
    const c = assignments[i];
    const cl = clusters[c];
    cl.count++;
    if (samples[i].corner) cl.touchesCorner = true;
    cl.sidesMask |= samples[i].sides;
    rgbSums[c][0] += samples[i].rgb[0];
    rgbSums[c][1] += samples[i].rgb[1];
    rgbSums[c][2] += samples[i].rgb[2];
  }

  for (let c = 0; c < clusters.length; c++) {
    if (clusters[c].count > 0) {
      clusters[c].rgb = [
        Math.round(rgbSums[c][0] / clusters[c].count),
        Math.round(rgbSums[c][1] / clusters[c].count),
        Math.round(rgbSums[c][2] / clusters[c].count),
      ];
    }
  }

  return clusters
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count);
}

function minClusterDeltaE(
  lab: readonly [number, number, number],
  clusters: LabCluster[],
): number {
  let best = Infinity;
  for (const c of clusters) {
    const d = deltaE(lab, c.lab);
    if (d < best) best = d;
  }
  return best;
}

function floodRemoveFromSeeds(
  buf: PixelBuffer,
  labField: Float32Array,
  seedIndices: number[],
  bgMask: Uint8Array,
  isTarget: (idx: number, prevIdx: number | null) => boolean,
): void {
  const w = buf.width;
  const h = buf.height;
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  for (const idx of seedIndices) {
    if (bgMask[idx]) continue;
    if (buf.data[idx * 4 + 3] === 0) {
      bgMask[idx] = 1;
      queue[tail++] = idx;
      continue;
    }
    if (isTarget(idx, null)) {
      bgMask[idx] = 1;
      queue[tail++] = idx;
    }
  }

  const dirs = [-1, 1, -w, w];
  while (head < tail) {
    const curr = queue[head++];
    const cx = curr % w;
    const cy = (curr - cx) / w;

    for (let d = 0; d < 4; d++) {
      if (d === 0 && cx === 0) continue;
      if (d === 1 && cx === w - 1) continue;
      if (d === 2 && cy === 0) continue;
      if (d === 3 && cy === h - 1) continue;
      const next = curr + dirs[d];
      if (bgMask[next]) continue;
      if (buf.data[next * 4 + 3] === 0) {
        bgMask[next] = 1;
        queue[tail++] = next;
        continue;
      }
      if (isTarget(next, curr)) {
        bgMask[next] = 1;
        queue[tail++] = next;
      }
    }
  }
  void labField;
}

function removeInteriorMatchingHoles(
  buf: PixelBuffer,
  labField: Float32Array,
  bgMask: Uint8Array,
  clusters: LabCluster[],
  tolerance: number,
): void {
  if (clusters.length === 0) return;
  const total = buf.width * buf.height;
  const holeTol = tolerance * 0.9;
  for (let i = 0; i < total; i++) {
    if (bgMask[i] || buf.data[i * 4 + 3] === 0) continue;
    if (minClusterDeltaE(labAt(labField, i), clusters) <= holeTol) {
      bgMask[i] = 1;
    }
  }
}

function applyDefringe(
  buf: PixelBuffer,
  labField: Float32Array,
  bgMask: Uint8Array,
  clusters: LabCluster[],
  tolerance: number,
): void {
  if (clusters.length === 0) return;
  const w = buf.width;
  const h = buf.height;
  const toClear: number[] = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (bgMask[idx] || buf.data[idx * 4 + 3] === 0) continue;

      let touchesBg = false;
      const neighbors = [
        x > 0 ? idx - 1 : -1,
        x < w - 1 ? idx + 1 : -1,
        y > 0 ? idx - w : -1,
        y < h - 1 ? idx + w : -1,
      ];
      let innerFgIdx = -1;
      for (const n of neighbors) {
        if (n < 0) continue;
        if (bgMask[n] || buf.data[n * 4 + 3] === 0) {
          touchesBg = true;
        } else if (innerFgIdx < 0) {
          innerFgIdx = n;
        }
      }
      if (!touchesBg) continue;

      const lab = labAt(labField, idx);
      const distBg = minClusterDeltaE(lab, clusters);
      if (distBg <= tolerance * 1.45) {
        if (innerFgIdx >= 0) {
          const distFg = deltaE(lab, labAt(labField, innerFgIdx));
          if (distBg < distFg) {
            toClear.push(idx);
          }
        } else {
          toClear.push(idx);
        }
      }
    }
  }

  for (const idx of toClear) {
    bgMask[idx] = 1;
  }
}

function erodeForegroundMask(
  w: number,
  h: number,
  bgMask: Uint8Array,
  passes: number,
): void {
  for (let p = 0; p < passes; p++) {
    const nextStrip: number[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (bgMask[idx]) continue;
        if (
          x === 0 ||
          x === w - 1 ||
          y === 0 ||
          y === h - 1 ||
          bgMask[idx - 1] ||
          bgMask[idx + 1] ||
          bgMask[idx - w] ||
          bgMask[idx + w]
        ) {
          nextStrip.push(idx);
        }
      }
    }
    for (const idx of nextStrip) bgMask[idx] = 1;
  }
}

function runSaliencyCutout(
  buf: PixelBuffer,
  labField: Float32Array,
  bgMask: Uint8Array,
  tolerance: number,
): LabCluster[] {
  const w = buf.width;
  const h = buf.height;
  const total = w * h;
  const bins = 8;
  const histBg = new Float32Array(bins * bins * bins);
  const histFg = new Float32Array(bins * bins * bins);
  let bgSamples = 0;
  let fgSamples = 0;

  const binOf = (lab: readonly [number, number, number]) => {
    const bl = Math.max(0, Math.min(bins - 1, Math.floor((lab[0] / 100) * bins)));
    const ba = Math.max(0, Math.min(bins - 1, Math.floor(((lab[1] + 128) / 256) * bins)));
    const bb = Math.max(0, Math.min(bins - 1, Math.floor(((lab[2] + 128) / 256) * bins)));
    return (bl * bins + ba) * bins + bb;
  };

  const marginX = Math.max(2, Math.floor(w * 0.12));
  const marginY = Math.max(2, Math.floor(h * 0.12));
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (buf.data[idx * 4 + 3] < 128) continue;
      const b = binOf(labAt(labField, idx));
      const inBorder =
        x < marginX || x >= w - marginX || y < marginY || y >= h - marginY;
      if (inBorder) {
        histBg[b]++;
        bgSamples++;
      } else {
        const dx = (x - cx) / Math.max(1, w * 0.36);
        const dy = (y - cy) / Math.max(1, h * 0.36);
        if (dx * dx + dy * dy <= 1.0) {
          histFg[b]++;
          fgSamples++;
        }
      }
    }
  }

  if (bgSamples === 0 || fgSamples === 0) return [];

  let fgScore = new Float32Array(total);
  const tolBias = (tolerance - 24) * 0.04;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (buf.data[idx * 4 + 3] < 128) {
        fgScore[idx] = -10;
        continue;
      }
      const b = binOf(labAt(labField, idx));
      const pBg = (histBg[b] + 0.5) / (bgSamples + bins);
      const pFg = (histFg[b] + 0.5) / (fgSamples + bins);
      const nx = (x - cx) / Math.max(1, w * 0.5);
      const ny = (y - cy) / Math.max(1, h * 0.5);
      const radialPrior = 0.9 * (1 - (nx * nx + ny * ny));
      fgScore[idx] = Math.log(pFg / pBg) + radialPrior - tolBias;
    }
  }

  // Edge-aware spatial smoothing
  for (let iter = 0; iter < 3; iter++) {
    const next = new Float32Array(total);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const centerLab = labAt(labField, idx);
        let sum = fgScore[idx] * 2;
        let wSum = 2;
        const neighbors = [
          x > 0 ? idx - 1 : -1,
          x < w - 1 ? idx + 1 : -1,
          y > 0 ? idx - w : -1,
          y < h - 1 ? idx + w : -1,
        ];
        for (const n of neighbors) {
          if (n < 0) continue;
          const d = deltaE(centerLab, labAt(labField, n));
          const weight = Math.exp(-(d * d) / 360);
          sum += fgScore[n] * weight;
          wSum += weight;
        }
        next[idx] = sum / wSum;
      }
    }
    fgScore = next;
  }

  for (let i = 0; i < total; i++) {
    if (fgScore[i] <= 0 || buf.data[i * 4 + 3] < 128) {
      bgMask[i] = 1;
    }
  }

  // Keep only the dominant foreground component(s) (>= 2% of image area)
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const minKeep = Math.max(4, Math.floor(total * 0.015));
  for (let i = 0; i < total; i++) {
    if (bgMask[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    while (head < tail) {
      const curr = queue[head++];
      const cxp = curr % w;
      const cyp = (curr - cxp) / w;
      const ns = [
        cxp > 0 ? curr - 1 : -1,
        cxp < w - 1 ? curr + 1 : -1,
        cyp > 0 ? curr - w : -1,
        cyp < h - 1 ? curr + w : -1,
      ];
      for (const n of ns) {
        if (n >= 0 && !bgMask[n] && !visited[n]) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
    }
    if (tail < minKeep) {
      for (let k = 0; k < tail; k++) {
        bgMask[queue[k]] = 1;
      }
    }
  }

  return kMeansBorderClusters(buf, labField, 2);
}

/**
 * Multi-mode background removal operating purely in RGBA + CIELAB color space.
 */
export function removeBackgroundRGBA(
  source: PixelBuffer,
  options: BgRemovalOptions,
): { buffer: PixelBuffer; removedPixels: number; detectedColors: string[] } {
  const buf = source.clone();
  const w = buf.width;
  const h = buf.height;
  const total = w * h;
  const tolerance = options.tolerance ?? 24;
  const bgMask = new Uint8Array(total);
  const labField = buildLabField(buf);

  const borderSeeds: number[] = [];
  for (let x = 0; x < w; x++) {
    borderSeeds.push(x);
    if (h > 1) borderSeeds.push((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    borderSeeds.push(y * w);
    if (w > 1) borderSeeds.push(y * w + (w - 1));
  }

  let detectedClusters: LabCluster[] = [];

  if (options.mode === 'auto') {
    const allClusters = kMeansBorderClusters(buf, labField, 4);
    const totalBorder = allClusters.reduce((s, c) => s + c.count, 0);
    if (totalBorder > 0) {
      const primary = allClusters[0];
      detectedClusters = allClusters.filter((c, idx) => {
        if (idx === 0) return true;
        const share = c.count / totalBorder;
        if (c.touchesCorner && share >= 0.08) return true;
        if (deltaE(c.lab, primary.lab) <= tolerance * 1.35 && share >= 0.05) return true;
        if (share >= 0.22 && countBits(c.sidesMask) >= 2) return true;
        return false;
      });

      floodRemoveFromSeeds(buf, labField, borderSeeds, bgMask, (idx, prev) => {
        const lab = labAt(labField, idx);
        const dc = minClusterDeltaE(lab, detectedClusters);
        if (dc <= tolerance) return true;
        if (prev !== null && buf.data[prev * 4 + 3] > 0) {
          const stepD = deltaE(lab, labAt(labField, prev));
          if (stepD <= tolerance * 0.6 && dc <= tolerance * 1.4) return true;
        }
        return false;
      });
    }
  } else if (options.mode === 'color-key') {
    let keyRgba: RGBA | null = options.keyColor
      ? parseColor(options.keyColor)
      : null;
    if (!keyRgba) {
      keyRgba = buf.getPixel(0, 0);
      if (keyRgba[3] === 0) {
        const cl = kMeansBorderClusters(buf, labField, 1);
        if (cl[0]) keyRgba = [...cl[0].rgb, 255];
      }
    }
    if (keyRgba && keyRgba[3] > 0) {
      const keyLab = rgbToLab(keyRgba[0], keyRgba[1], keyRgba[2]);
      detectedClusters = [
        {
          lab: keyLab,
          rgb: [keyRgba[0], keyRgba[1], keyRgba[2]],
          count: 1,
          touchesCorner: true,
          sidesMask: 15,
        },
      ];
      if (options.contiguous === false) {
        for (let i = 0; i < total; i++) {
          if (buf.data[i * 4 + 3] === 0) continue;
          if (deltaE(labAt(labField, i), keyLab) <= tolerance) {
            bgMask[i] = 1;
          }
        }
      } else {
        floodRemoveFromSeeds(buf, labField, borderSeeds, bgMask, (idx) => {
          return deltaE(labAt(labField, idx), keyLab) <= tolerance;
        });
      }
    }
  } else if (options.mode === 'magic-wand') {
    const seeds =
      options.seedPoints && options.seedPoints.length > 0
        ? options.seedPoints
        : [[0, 0] as [number, number]];
    for (const [sxRaw, syRaw] of seeds) {
      const sx = Math.max(0, Math.min(w - 1, Math.round(sxRaw)));
      const sy = Math.max(0, Math.min(h - 1, Math.round(syRaw)));
      const seedIdx = sy * w + sx;
      if (buf.data[seedIdx * 4 + 3] === 0) continue;
      const seedLab = labAt(labField, seedIdx);
      detectedClusters.push({
        lab: seedLab,
        rgb: [
          buf.data[seedIdx * 4],
          buf.data[seedIdx * 4 + 1],
          buf.data[seedIdx * 4 + 2],
        ],
        count: 1,
        touchesCorner: false,
        sidesMask: 0,
      });
      floodRemoveFromSeeds(buf, labField, [seedIdx], bgMask, (idx, prev) => {
        const lab = labAt(labField, idx);
        if (deltaE(lab, seedLab) <= tolerance) return true;
        if (prev !== null && buf.data[prev * 4 + 3] > 0) {
          return (
            deltaE(lab, labAt(labField, prev)) <= tolerance * 0.5 &&
            deltaE(lab, seedLab) <= tolerance * 1.25
          );
        }
        return false;
      });
    }
  } else if (options.mode === 'checkerboard') {
    const clusters = kMeansBorderClusters(buf, labField, 4);
    const neutral = clusters.filter((c) => {
      const chroma = Math.hypot(c.lab[1], c.lab[2]);
      return chroma < 18 && c.lab[0] >= 38;
    });
    detectedClusters =
      neutral.length > 0 ? neutral.slice(0, 2) : clusters.slice(0, 2);

    if (detectedClusters.length > 0) {
      floodRemoveFromSeeds(buf, labField, borderSeeds, bgMask, (idx) => {
        const lab = labAt(labField, idx);
        const chroma = Math.hypot(lab[1], lab[2]);
        return (
          chroma < 22 && minClusterDeltaE(lab, detectedClusters) <= tolerance
        );
      });
    }
  } else if (options.mode === 'saliency') {
    detectedClusters = runSaliencyCutout(buf, labField, bgMask, tolerance);
  }

  if (options.removeInteriorHoles) {
    removeInteriorMatchingHoles(buf, labField, bgMask, detectedClusters, tolerance);
  }

  if (options.defringe !== false) {
    applyDefringe(buf, labField, bgMask, detectedClusters, tolerance);
  }

  if (options.erodeEdges && options.erodeEdges > 0) {
    erodeForegroundMask(w, h, bgMask, Math.min(3, Math.round(options.erodeEdges)));
  }

  let removedPixels = 0;
  for (let i = 0; i < total; i++) {
    if (bgMask[i] && buf.data[i * 4 + 3] > 0) {
      const o = i * 4;
      buf.data[o] = 0;
      buf.data[o + 1] = 0;
      buf.data[o + 2] = 0;
      buf.data[o + 3] = 0;
      removedPixels++;
    }
  }

  const detectedColors = detectedClusters.map((c) =>
    rgbaToHex([c.rgb[0], c.rgb[1], c.rgb[2], 255]),
  );

  return { buffer: buf, removedPixels, detectedColors };
}
