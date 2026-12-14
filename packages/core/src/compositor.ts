import { PixelBuffer } from './buffer.js';
import { parseColor } from './palettes.js';
import type { Artboard } from './types.js';

export type ArtboardResolver = (artboardId: string) => Artboard | undefined | null;

/**
 * Checks if placing `sourceArtboardId` inside `targetArtboardId` would create a cycle.
 */
export function wouldCreateCycle(
  targetArtboardId: string,
  sourceArtboardId: string,
  getArtboard: ArtboardResolver,
): boolean {
  if (targetArtboardId === sourceArtboardId) return true;
  const visited = new Set<string>();
  const stack = [sourceArtboardId];

  while (stack.length > 0) {
    const currId = stack.pop()!;
    if (currId === targetArtboardId) return true;
    if (visited.has(currId)) continue;
    visited.add(currId);
    const ab = getArtboard(currId);
    if (!ab) continue;
    for (const inst of ab.instances) {
      stack.push(inst.sourceArtboardId);
    }
  }
  return false;
}

export function resolveAnimatedFrameIndex(artboard: Artboard, timeMs: number): number {
  const count = artboard.frames.length;
  if (count <= 1) return 0;
  const totalMs = artboard.frames.reduce(
    (sum, f) => sum + Math.max(10, f.durationMs || 100),
    0,
  );
  if (totalMs <= 0) return 0;
  let rem = ((timeMs % totalMs) + totalMs) % totalMs;
  for (let i = 0; i < count; i++) {
    const dur = Math.max(10, artboard.frames[i].durationMs || 100);
    if (rem < dur) return i;
    rem -= dur;
  }
  return count - 1;
}

/**
 * Composites all visible layers (and placed child artboard instances on composite artboards)
 * into a single flattened RGBA PixelBuffer.
 */
export function compositeArtboardFrame(
  artboard: Artboard,
  frameIndex = 0,
  getArtboard?: ArtboardResolver,
  opts: {
    timeMs?: number;
    visited?: Set<string>;
    backgroundColor?: string;
    includeBackgroundColor?: boolean;
  } = {},
): PixelBuffer {
  const out = PixelBuffer.create(artboard.width, artboard.height);

  const bgHex =
    opts.backgroundColor ??
    (opts.includeBackgroundColor ? artboard.backgroundColor : undefined);
  if (bgHex) {
    const bgRgba = parseColor(bgHex);
    if (bgRgba && bgRgba[3] > 0) {
      out.clear(bgRgba);
    }
  }

  const visited = new Set(opts.visited ?? []);
  visited.add(artboard.id);

  const frames = artboard.frames;
  const clampedIdx =
    frames.length > 0
      ? Math.max(0, Math.min(frames.length - 1, frameIndex))
      : -1;
  const frame = clampedIdx >= 0 ? frames[clampedIdx] : undefined;

  let elapsedMs = opts.timeMs;
  if (elapsedMs === undefined && frames.length > 0) {
    let t = 0;
    for (let i = 0; i < clampedIdx; i++) {
      t += Math.max(10, frames[i].durationMs || 100);
    }
    elapsedMs = t;
  }

  const blendLayer = (layer: Artboard['frames'][number]['layers'][number]) => {
    if (!layer.visible || layer.opacity <= 0 || !layer.pixels) return;
    const layerBuf = PixelBuffer.fromEncoded(
      artboard.width,
      artboard.height,
      layer.pixels,
    );
    out.blit(layerBuf, 0, 0, { opacity: layer.opacity, blend: true });
  };

  // 1. Background layers (`aboveInstances` falsy)
  if (frame) {
    for (const layer of frame.layers) {
      if (!layer.aboveInstances) blendLayer(layer);
    }
  }

  // 2. Placed artboard instances (sorted by zIndex)
  if (artboard.instances.length > 0 && getArtboard) {
    const sorted = [...artboard.instances]
      .filter((inst) => inst.visible && inst.opacity > 0)
      .sort((a, b) => a.zIndex - b.zIndex);

    for (const inst of sorted) {
      if (visited.has(inst.sourceArtboardId)) continue;
      const child = getArtboard(inst.sourceArtboardId);
      if (!child) continue;

      const childFrameIdx =
        inst.frameMode === 'animate'
          ? resolveAnimatedFrameIndex(child, elapsedMs ?? 0)
          : Math.max(
              0,
              Math.min(child.frames.length - 1, inst.frameIndex ?? 0),
            );

      const childBuf = compositeArtboardFrame(child, childFrameIdx, getArtboard, {
        timeMs: elapsedMs,
        visited,
      });

      out.blit(childBuf, inst.x, inst.y, {
        scale: inst.scale,
        flipX: inst.flipX,
        flipY: inst.flipY,
        rotation: inst.rotation,
        opacity: inst.opacity,
        blend: true,
      });
    }
  }

  // 3. Foreground layers (`aboveInstances === true`)
  if (frame) {
    for (const layer of frame.layers) {
      if (layer.aboveInstances) blendLayer(layer);
    }
  }

  return out;
}

/**
 * Computes frame sequence timestamps for exporting an animated composite artboard
 * (combining its own frame durations and animated child instance durations).
 */
export function computeCompositeTimeline(
  artboard: Artboard,
  getArtboard?: ArtboardResolver,
  maxFrames = 60,
): Array<{ frameIndex: number; timeMs: number; durationMs: number }> {
  const animatedChildren: Artboard[] = [];
  if (getArtboard) {
    for (const inst of artboard.instances) {
      if (!inst.visible || inst.frameMode !== 'animate') continue;
      const child = getArtboard(inst.sourceArtboardId);
      if (child && child.frames.length > 1) {
        animatedChildren.push(child);
      }
    }
  }

  if (artboard.frames.length > 1 && animatedChildren.length === 0) {
    let t = 0;
    return artboard.frames.map((f, idx) => {
      const durationMs = Math.max(20, f.durationMs || 100);
      const entry = { frameIndex: idx, timeMs: t, durationMs };
      t += durationMs;
      return entry;
    });
  }

  if (animatedChildren.length === 0) {
    const dur = Math.max(20, artboard.frames[0]?.durationMs || 100);
    return [{ frameIndex: 0, timeMs: 0, durationMs: dur }];
  }

  // Step through a clean tick aligned with minimum child frame duration
  const allDurs = [
    ...artboard.frames.map((f) => Math.max(20, f.durationMs || 100)),
    ...animatedChildren.flatMap((c) =>
      c.frames.map((f) => Math.max(20, f.durationMs || 100)),
    ),
  ];
  const stepMs = Math.max(30, Math.min(...allDurs));
  const maxCycle = Math.max(
    ...animatedChildren.map((c) =>
      c.frames.reduce((s, f) => s + Math.max(20, f.durationMs || 100), 0),
    ),
    artboard.frames.reduce((s, f) => s + Math.max(20, f.durationMs || 100), 0),
  );

  const count = Math.max(1, Math.min(maxFrames, Math.round(maxCycle / stepMs)));
  const out: Array<{ frameIndex: number; timeMs: number; durationMs: number }> = [];
  for (let i = 0; i < count; i++) {
    const timeMs = i * stepMs;
    const frameIndex =
      artboard.frames.length > 1
        ? resolveAnimatedFrameIndex(artboard, timeMs)
        : 0;
    out.push({ frameIndex, timeMs, durationMs: stepMs });
  }
  return out;
}
