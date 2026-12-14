import { PixelBuffer } from './buffer.js';
import { executeDrawOp } from './draw.js';
import { clampByte, parseColor } from './palettes.js';
import type { AnimationEffectOptions, Frame, Layer } from './types.js';

function cloneLayersForFrame(
  layers: Layer[],
  width: number,
  height: number,
  idFactory: () => string,
  transform?: (buf: PixelBuffer, layer: Layer) => void,
): Layer[] {
  return layers.map((layer) => {
    const buf = PixelBuffer.fromEncoded(width, height, layer.pixels);
    if (transform && !layer.locked) {
      transform(buf, layer);
    }
    return {
      ...layer,
      id: idFactory(),
      pixels: buf.toEncoded(),
    };
  });
}

/**
 * Generates multiple procedural animation frames from a base frame.
 */
export function generateAnimationFrames(
  baseFrame: Frame,
  width: number,
  height: number,
  options: AnimationEffectOptions,
  idFactory: () => string,
): Frame[] {
  const durationMs = Math.max(20, options.durationMs ?? baseFrame.durationMs ?? 120);
  const out: Frame[] = [];

  switch (options.effect) {
    case 'bob': {
      const offsets =
        options.offsets && options.offsets.length > 0
          ? options.offsets
          : (() => {
              const count = Math.max(2, options.frameCount ?? 4);
              const list: number[] = [];
              for (let i = 0; i < count; i++) {
                list.push(i > 0 && i < count - 1 ? -1 : 0);
              }
              return list;
            })();

      offsets.forEach((dy, idx) => {
        out.push({
          id: idFactory(),
          name: `Bob ${idx + 1}`,
          durationMs,
          layers: cloneLayersForFrame(baseFrame.layers, width, height, idFactory, (buf) => {
            if (dy !== 0) {
              executeDrawOp(buf, { op: 'shift', dx: 0, dy, wrap: false });
            }
          }),
        });
      });
      return out;
    }

    case 'shake': {
      const count = Math.max(2, options.frameCount ?? 4);
      const amp = Math.max(1, Math.round(options.amplitude ?? 1));
      const pattern = [0, -amp, amp, -amp, amp, 0];
      for (let i = 0; i < count; i++) {
        const dx = pattern[i % pattern.length];
        const dy = i % 2 === 1 ? Math.max(-1, Math.min(1, dx)) : 0;
        out.push({
          id: idFactory(),
          name: `Shake ${i + 1}`,
          durationMs,
          layers: cloneLayersForFrame(baseFrame.layers, width, height, idFactory, (buf) => {
            if (dx !== 0 || dy !== 0) {
              executeDrawOp(buf, { op: 'shift', dx, dy, wrap: false });
            }
          }),
        });
      }
      return out;
    }

    case 'blink': {
      const count = Math.max(2, options.frameCount ?? 4);
      const flashColor = parseColor(options.flashColor ?? '#ffffff') ?? [255, 255, 255, 255];
      for (let i = 0; i < count; i++) {
        const isFlash = i % 2 === 1;
        out.push({
          id: idFactory(),
          name: `Blink ${i + 1}`,
          durationMs,
          layers: cloneLayersForFrame(baseFrame.layers, width, height, idFactory, (buf) => {
            if (!isFlash) return;
            for (let p = 0; p < buf.data.length; p += 4) {
              if (buf.data[p + 3] === 0) continue;
              buf.data[p] = clampByte((buf.data[p] + flashColor[0] * 2) / 3);
              buf.data[p + 1] = clampByte((buf.data[p + 1] + flashColor[1] * 2) / 3);
              buf.data[p + 2] = clampByte((buf.data[p + 2] + flashColor[2] * 2) / 3);
            }
          }),
        });
      }
      return out;
    }

    case 'scroll': {
      const count = Math.max(2, options.frameCount ?? 4);
      const dxStep = options.dxPerFrame ?? 1;
      const dyStep = options.dyPerFrame ?? 0;
      for (let i = 0; i < count; i++) {
        const dx = dxStep * i;
        const dy = dyStep * i;
        out.push({
          id: idFactory(),
          name: `Scroll ${i + 1}`,
          durationMs,
          layers: cloneLayersForFrame(baseFrame.layers, width, height, idFactory, (buf) => {
            if (dx !== 0 || dy !== 0) {
              executeDrawOp(buf, { op: 'shift', dx, dy, wrap: true });
            }
          }),
        });
      }
      return out;
    }

    case 'palette_cycle': {
      const colors = options.colors;
      if (colors.length < 2) {
        return [
          {
            id: idFactory(),
            name: 'Cycle 1',
            durationMs,
            layers: cloneLayersForFrame(baseFrame.layers, width, height, idFactory),
          },
        ];
      }
      for (let shift = 0; shift < colors.length; shift++) {
        const map: Record<string, string> = {};
        for (let k = 0; k < colors.length; k++) {
          map[colors[k]] = colors[(k + shift) % colors.length];
        }
        out.push({
          id: idFactory(),
          name: `Cycle ${shift + 1}`,
          durationMs,
          layers: cloneLayersForFrame(baseFrame.layers, width, height, idFactory, (buf) => {
            if (shift > 0) {
              executeDrawOp(buf, { op: 'replace_color', map, tolerance: 2 });
            }
          }),
        });
      }
      return out;
    }

    case 'fade': {
      const count = Math.max(2, options.frameCount ?? 4);
      const fromOp = options.fromOpacity ?? 1;
      const toOp = options.toOpacity ?? 0.2;
      for (let i = 0; i < count; i++) {
        const t = count > 1 ? i / (count - 1) : 0;
        const mult = fromOp + (toOp - fromOp) * t;
        out.push({
          id: idFactory(),
          name: `Fade ${i + 1}`,
          durationMs,
          layers: baseFrame.layers.map((layer) => ({
            ...layer,
            id: idFactory(),
            opacity: Math.max(0, Math.min(1, layer.opacity * mult)),
          })),
        });
      }
      return out;
    }

    case 'rotate_90': {
      for (let step = 0; step < 4; step++) {
        out.push({
          id: idFactory(),
          name: `Rot ${step * 90}°`,
          durationMs,
          layers: cloneLayersForFrame(baseFrame.layers, width, height, idFactory, (buf) => {
            if (step > 0) {
              executeDrawOp(buf, { op: 'rotate90', steps: step as 1 | 2 | 3 });
            }
          }),
        });
      }
      return out;
    }
  }
}
