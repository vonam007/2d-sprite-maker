import { describe, expect, it } from 'vitest';
import {
  bufferToAscii,
  compositeArtboardFrame,
  encodeAnimatedGif,
  executeDrawBatch,
  generateAnimationFrames,
  packSpriteSheet,
  PixelBuffer,
  pixelateAndQuantize,
  removeBackgroundRGBA,
  wouldCreateCycle,
  type Artboard,
  type Frame,
} from '../index.js';

describe('@sprite-maker/core', () => {
  it('round-trips PixelBuffer through RLE encoding (empty, solid, noisy)', () => {
    const empty = PixelBuffer.create(16, 16);
    expect(empty.toEncoded()).toBe('');
    expect(PixelBuffer.fromEncoded(16, 16, '').isEmpty()).toBe(true);

    const solid = PixelBuffer.create(12, 10);
    solid.clear([255, 100, 40, 255]);
    const encSolid = solid.toEncoded();
    expect(encSolid.startsWith('rle1:')).toBe(true);
    const decSolid = PixelBuffer.fromEncoded(12, 10, encSolid);
    expect(decSolid.getPixel(5, 5)).toEqual([255, 100, 40, 255]);

    const noisy = PixelBuffer.create(17, 13);
    for (let y = 0; y < 13; y++) {
      for (let x = 0; x < 17; x++) {
        if ((x + y) % 3 !== 0) {
          noisy.setPixel(x, y, [(x * 15) % 255, (y * 19) % 255, (x * y * 7) % 255, 255]);
        }
      }
    }
    const decNoisy = PixelBuffer.fromEncoded(17, 13, noisy.toEncoded());
    expect(Array.from(decNoisy.data)).toEqual(Array.from(noisy.data));
  });

  it('executes draw_batch with ASCII, RLE, mirrorX, outline, shade, and bitmap text', () => {
    const buf = PixelBuffer.create(16, 16);
    const baseRes = executeDrawBatch(buf, [
      {
        op: 'ascii',
        x: 2,
        y: 3,
        rle: true,
        mirrorX: true,
        mirrorCenter: 'even',
        legend: { g: '#00e436', w: '#fff1e8', k: '#000000' },
        rows: [
          '4.2g',
          '2.4g',
          '1.gwk2g',
          '1.5g',
          '1.5g',
          '2.4g',
        ],
      },
      { op: 'outline', color: '#000000', connectivity: 4 },
    ]);

    expect(baseRes.opsExecuted).toBe(2);
    expect(baseRes.changedPixels).toBeGreaterThan(20);
    // Symmetric check across x=7 / x=8 (origin x=2, width 12 -> center between 7 and 8)
    expect(buf.getPixel(4, 5)).toEqual([255, 241, 232, 255]); // left eye white
    expect(buf.getPixel(11, 5)).toEqual([255, 241, 232, 255]); // mirrored eye white
    expect(buf.getPixel(7, 2)).toEqual([0, 0, 0, 255]); // top outline

    const shadeRes = executeDrawBatch(buf, [
      { op: 'shade', light: 'top-left', strength: 0.3 },
    ]);
    expect(shadeRes.changedPixels).toBeGreaterThan(5);
    // Top-left green rim is lighter than bottom-right green rim
    expect(buf.getPixel(6, 3)[1]).toBeGreaterThan(buf.getPixel(9, 8)[1]);

    const ascii = bufferToAscii(buf, { rle: true });
    expect(ascii.width).toBe(12);
    expect(ascii.rows.length).toBe(8);

    // Text rendering
    const txt = PixelBuffer.create(32, 16);
    executeDrawBatch(txt, [{ op: 'text', x: 1, y: 1, text: 'HI!', color: '#ff004d', font: '3x5' }]);
    expect(txt.getBoundingBox()).not.toBeNull();
  });

  it('supports gradient, dither_fill, polygon, and flood fill', () => {
    const buf = PixelBuffer.create(16, 16);
    executeDrawBatch(buf, [
      { op: 'polygon', points: [[2, 2], [13, 2], [8, 13]], color: '#ff0000', fill: true },
      { op: 'gradient', x: 0, y: 0, w: 16, h: 16, from: '#ffec27', to: '#008751', dither: 'bayer4', maskToNonTransparent: true },
      { op: 'rect', x: 0, y: 0, w: 4, h: 4, color: '#1d2b53', fill: false },
      { op: 'fill', x: 1, y: 1, color: '#29adff' },
    ]);
    expect(buf.getPixel(1, 1)).toEqual([41, 173, 255, 255]);
    expect(buf.getPixel(8, 5)[3]).toBe(255);
  });

  it('removes solid/noisy borders, checkerboard, and foreground saliency cutouts', () => {
    // 1. Noisy JPEG-like background around green square
    const noisyBg = PixelBuffer.create(24, 24);
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 24; x++) {
        const jitter = ((x * 7 + y * 13) % 9) - 4;
        noisyBg.setPixel(x, y, [245 + jitter, 245 + jitter, 248 + jitter, 255]);
      }
    }
    for (let y = 6; y < 18; y++) {
      for (let x = 6; x < 18; x++) {
        noisyBg.setPixel(x, y, [30, 200, 70, 255]);
      }
    }
    const autoRes = removeBackgroundRGBA(noisyBg, { mode: 'auto', tolerance: 24 });
    expect(autoRes.buffer.getPixel(0, 0)[3]).toBe(0);
    expect(autoRes.buffer.getPixel(12, 12)).toEqual([30, 200, 70, 255]);

    // 2. Fake checkerboard stripper
    const checker = PixelBuffer.create(20, 20);
    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 20; x++) {
        const c = ((x >> 1) + (y >> 1)) % 2 === 0 ? 255 : 204;
        checker.setPixel(x, y, [c, c, c, 255]);
      }
    }
    for (let y = 6; y < 14; y++) {
      for (let x = 6; x < 14; x++) {
        checker.setPixel(x, y, [220, 40, 60, 255]);
      }
    }
    const chkRes = removeBackgroundRGBA(checker, { mode: 'checkerboard', tolerance: 20 });
    expect(chkRes.buffer.getPixel(1, 1)[3]).toBe(0);
    expect(chkRes.buffer.getPixel(10, 10)).toEqual([220, 40, 60, 255]);

    // 3. Saliency cutout on distinct center object over textured border
    const photo = PixelBuffer.create(24, 24);
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 24; x++) {
        photo.setPixel(x, y, [40 + (x % 4) * 5, 90 + (y % 4) * 5, 160, 255]);
      }
    }
    for (let y = 6; y < 18; y++) {
      for (let x = 7; x < 17; x++) {
        photo.setPixel(x, y, [235, 110, 35, 255]);
      }
    }
    const salRes = removeBackgroundRGBA(photo, { mode: 'saliency', tolerance: 24 });
    expect(salRes.buffer.getPixel(0, 0)[3]).toBe(0);
    expect(salRes.buffer.getPixel(12, 12)[3]).toBe(255);
  });

  it('downscales and quantizes imported images with median cut and palette snap', () => {
    const src = PixelBuffer.create(64, 64);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        src.setPixel(x, y, [Math.floor((x / 63) * 255), Math.floor((y / 63) * 255), 120, 255]);
      }
    }
    const quantRes = pixelateAndQuantize(src, {
      targetWidth: 16,
      targetHeight: 16,
      downscaleMode: 'area',
      maxColors: 6,
      dither: 'bayer',
    });
    expect(quantRes.buffer.width).toBe(16);
    expect(quantRes.buffer.height).toBe(16);
    expect(quantRes.extractedPalette.length).toBeLessThanOrEqual(6);
  });

  it('composites multi-artboard scenes with transforms, animation sync, and cycle detection', () => {
    const spriteBuf1 = PixelBuffer.create(4, 4);
    spriteBuf1.setPixel(0, 0, [255, 0, 0, 255]);
    const spriteBuf2 = PixelBuffer.create(4, 4);
    spriteBuf2.setPixel(0, 0, [0, 255, 0, 255]);

    const sprite: Artboard = {
      id: 'spr',
      projectId: 'p1',
      name: 'spr',
      kind: 'sprite',
      width: 4,
      height: 4,
      frames: [
        {
          id: 'f0',
          durationMs: 100,
          layers: [{ id: 'l0', name: 'base', visible: true, locked: false, opacity: 1, pixels: spriteBuf1.toEncoded() }],
        },
        {
          id: 'f1',
          durationMs: 100,
          layers: [{ id: 'l1', name: 'base', visible: true, locked: false, opacity: 1, pixels: spriteBuf2.toEncoded() }],
        },
      ],
      tags: [],
      instances: [],
      createdAt: 0,
      updatedAt: 0,
    };

    const fgBuf = PixelBuffer.create(16, 16);
    fgBuf.setPixel(2, 2, [0, 0, 255, 255]);

    const scene: Artboard = {
      id: 'scene',
      projectId: 'p1',
      name: 'scene',
      kind: 'composite',
      width: 16,
      height: 16,
      frames: [
        {
          id: 'sf0',
          durationMs: 100,
          layers: [
            { id: 'fg', name: 'fg', visible: true, locked: false, opacity: 1, aboveInstances: true, pixels: fgBuf.toEncoded() },
          ],
        },
      ],
      tags: [],
      instances: [
        {
          id: 'i1',
          sourceArtboardId: 'spr',
          x: 2,
          y: 2,
          scale: 2,
          flipX: false,
          flipY: false,
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          zIndex: 0,
          frameMode: 'animate',
          frameIndex: 0,
        },
      ],
      createdAt: 0,
      updatedAt: 0,
    };

    const map = new Map<string, Artboard>([
      ['spr', sprite],
      ['scene', scene],
    ]);
    const resolver = (id: string) => map.get(id);

    expect(wouldCreateCycle('spr', 'scene', resolver)).toBe(true);
    expect(wouldCreateCycle('scene', 'scene', resolver)).toBe(true);

    // At timeMs=120 child resolves to frame 1 (green), scaled 2x at (2,2), covered at (2,2) by foreground blue pixel
    const comp = compositeArtboardFrame(scene, 0, resolver, { timeMs: 120 });
    expect(comp.getPixel(2, 2)).toEqual([0, 0, 255, 255]); // foreground wins
    expect(comp.getPixel(3, 3)).toEqual([0, 255, 0, 255]); // scaled green child pixel
  });

  it('generates procedural animation frames, animated GIF89a, and sprite sheet', () => {
    const base = PixelBuffer.create(8, 8);
    executeDrawBatch(base, [{ op: 'rect', x: 2, y: 2, w: 4, h: 4, color: '#00e436', fill: true }]);
    const baseFrame: Frame = {
      id: 'f0',
      durationMs: 100,
      layers: [{ id: 'l0', name: 'body', visible: true, locked: false, opacity: 1, pixels: base.toEncoded() }],
    };

    let seq = 0;
    const frames = generateAnimationFrames(baseFrame, 8, 8, { effect: 'bob', frameCount: 4 }, () => `id-${++seq}`);
    expect(frames.length).toBe(4);

    const buffers = frames.map((f) => ({
      name: f.name ?? 'f',
      durationMs: f.durationMs,
      buffer: PixelBuffer.fromEncoded(8, 8, f.layers[0].pixels),
    }));

    const gif = encodeAnimatedGif(buffers, { scale: 2 });
    const header = String.fromCharCode(...gif.slice(0, 6));
    expect(header).toBe('GIF89a');
    expect(gif.length).toBeGreaterThan(40);

    const sheet = packSpriteSheet(buffers, { columns: 2, padding: 1, scale: 2 });
    expect(sheet.buffer.width).toBe(2 * 16 + 1);
    expect(sheet.buffer.height).toBe(2 * 16 + 1);
    expect(sheet.metadata.frames.length).toBe(4);
  });
});
