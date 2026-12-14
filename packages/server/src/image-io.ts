import fs from 'node:fs/promises';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { GifReader } from 'omggif';
import { PNG } from 'pngjs';
import {
  drawBitmapText,
  executeDrawOp,
  parseColor,
  PixelBuffer,
  upscaleNearest,
  type RGBA,
} from '@sprite-maker/core';

const MAX_REMOTE_IMAGE_BYTES = 20 * 1024 * 1024;

function pngFromPixelBuffer(buf: PixelBuffer): Buffer {
  const png = new PNG({ width: buf.width, height: buf.height });
  png.data.set(buf.data);
  return PNG.sync.write(png);
}

function isPng(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  );
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

function isGif(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  );
}

export async function decodeImageToBuffer(source: {
  filePath?: string;
  url?: string;
  base64?: string;
}): Promise<PixelBuffer> {
  let rawBytes: Buffer;

  if (source.base64) {
    const cleaned = source.base64.includes(',')
      ? source.base64.split(',', 2)[1]
      : source.base64;
    rawBytes = Buffer.from(cleaned, 'base64');
  } else if (source.filePath) {
    rawBytes = await fs.readFile(path.resolve(source.filePath));
  } else if (source.url) {
    const parsedUrl = new URL(source.url);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('Only http:// and https:// URLs are supported');
    }
    const resp = await fetch(source.url, {
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) {
      throw new Error(`Failed fetching image (${resp.status} ${resp.statusText})`);
    }
    const lenHeader = resp.headers.get('content-length');
    if (lenHeader && Number(lenHeader) > MAX_REMOTE_IMAGE_BYTES) {
      throw new Error('Remote image exceeds 20MB limit');
    }
    const arr = new Uint8Array(await resp.arrayBuffer());
    if (arr.byteLength > MAX_REMOTE_IMAGE_BYTES) {
      throw new Error('Remote image exceeds 20MB limit');
    }
    rawBytes = Buffer.from(arr);
  } else {
    throw new Error('Provide one of filePath, url, or base64');
  }

  if (isPng(rawBytes)) {
    const decoded = PNG.sync.read(rawBytes);
    return new PixelBuffer(
      decoded.width,
      decoded.height,
      new Uint8ClampedArray(decoded.data),
    );
  }

  if (isJpeg(rawBytes)) {
    const decoded = jpeg.decode(rawBytes, {
      useTArray: true,
      formatAsRGBA: true,
    });
    return new PixelBuffer(
      decoded.width,
      decoded.height,
      new Uint8ClampedArray(decoded.data),
    );
  }

  if (isGif(rawBytes)) {
    const reader = new GifReader(rawBytes);
    const out = new Uint8ClampedArray(reader.width * reader.height * 4);
    reader.decodeAndBlitFrameRGBA(0, out);
    return new PixelBuffer(reader.width, reader.height, out);
  }

  throw new Error(
    'Unsupported image format. Supported server codecs: PNG, JPEG, GIF. For WebP/AVIF, import through the Studio UI.',
  );
}

function drawCheckerRect(
  canvas: PixelBuffer,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  cellSize: number,
): void {
  const light: RGBA = [43, 48, 60, 255]; // #2b303c
  const dark: RGBA = [33, 37, 47, 255]; // #21252f
  const cell = Math.max(2, cellSize);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const parity = (Math.floor(x / cell) + Math.floor(y / cell)) & 1;
      canvas.setPixel(rx + x, ry + y, parity === 0 ? light : dark);
    }
  }
}

export async function encodeBufferToPng(
  buffer: PixelBuffer,
  opts: {
    scale?: number;
    backgroundColor?: string;
    showGrid?: boolean;
  } = {},
): Promise<Buffer> {
  const scale = Math.max(1, Math.min(32, Math.round(opts.scale ?? 1)));

  let working = buffer;
  if (opts.backgroundColor) {
    const bgRgba = parseColor(opts.backgroundColor);
    if (bgRgba && bgRgba[3] > 0) {
      const bg = PixelBuffer.create(buffer.width, buffer.height);
      bg.clear(bgRgba);
      bg.blit(buffer, 0, 0, { blend: true });
      working = bg;
    }
  }

  if (!opts.showGrid) {
    const scaled = upscaleNearest(working, scale);
    return pngFromPixelBuffer(scaled);
  }

  const effectiveScale = Math.max(scale, working.width <= 32 ? 12 : 6);
  const scaledSprite = upscaleNearest(working, effectiveScale);
  const margin = 20;
  const totalW = scaledSprite.width + margin;
  const totalH = scaledSprite.height + margin;

  const canvas = PixelBuffer.create(totalW, totalH);
  canvas.clear([20, 23, 31, 255]); // #14171f

  drawCheckerRect(
    canvas,
    margin,
    margin,
    scaledSprite.width,
    scaledSprite.height,
    Math.max(4, Math.floor(effectiveScale / 2)),
  );
  canvas.blit(scaledSprite, margin, margin, { blend: true });

  const step = working.width <= 24 && working.height <= 24 ? 2 : working.width <= 64 ? 4 : 8;
  const minorColor: RGBA = [255, 255, 255, 36];
  const majorColor: RGBA = [255, 255, 255, 108];

  for (let x = 0; x <= working.width; x++) {
    const px = Math.min(totalW - 1, margin + x * effectiveScale);
    const col = x % step === 0 ? majorColor : minorColor;
    for (let py = margin; py < totalH; py++) {
      canvas.blendPixel(px, py, col);
    }
  }
  for (let y = 0; y <= working.height; y++) {
    const py = Math.min(totalH - 1, margin + y * effectiveScale);
    const col = y % step === 0 ? majorColor : minorColor;
    for (let px = margin; px < totalW; px++) {
      canvas.blendPixel(px, py, col);
    }
  }

  const labelColor: RGBA = [226, 232, 240, 255];
  for (let x = 0; x < working.width; x += step) {
    drawBitmapText(
      canvas,
      margin + x * effectiveScale + 2,
      7,
      String(x),
      labelColor,
      '3x5',
      1,
    );
  }
  for (let y = 0; y < working.height; y += step) {
    drawBitmapText(
      canvas,
      2,
      margin + y * effectiveScale + 2,
      String(y),
      labelColor,
      '3x5',
      1,
    );
  }

  return pngFromPixelBuffer(canvas);
}

export async function renderContactSheetPng(
  frames: Array<{ buffer: PixelBuffer; index: number; durationMs: number }>,
  opts: { scale?: number; columns?: number } = {},
): Promise<Buffer> {
  if (frames.length === 0) {
    throw new Error('No frames to render');
  }
  const fw = frames[0].buffer.width;
  const fh = frames[0].buffer.height;
  const scale = Math.max(
    1,
    Math.min(16, Math.round(opts.scale ?? (fw <= 24 ? 6 : fw <= 64 ? 3 : 2))),
  );
  const cols = Math.max(
    1,
    Math.min(frames.length, opts.columns ?? Math.min(8, frames.length)),
  );
  const rows = Math.ceil(frames.length / cols);
  const pad = 10;
  const headerH = 16;
  const cellW = fw * scale + pad;
  const cellH = fh * scale + headerH + pad;
  const totalW = cols * cellW + pad;
  const totalH = rows * cellH + pad;

  const canvas = PixelBuffer.create(totalW, totalH);
  canvas.clear([19, 22, 30, 255]); // #13161e

  for (let i = 0; i < frames.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * cellW;
    const y = pad + row * cellH;
    const cardW = fw * scale;
    const cardH = fh * scale + headerH;

    executeDrawOp(canvas, {
      op: 'rect',
      x,
      y,
      w: cardW,
      h: cardH,
      color: '#1e2330',
      fill: true,
    });
    drawCheckerRect(canvas, x, y + headerH, fw * scale, fh * scale, Math.max(4, scale));
    const scaledFrame = upscaleNearest(frames[i].buffer, scale);
    canvas.blit(scaledFrame, x, y + headerH, { blend: true });
    executeDrawOp(canvas, {
      op: 'rect',
      x,
      y,
      w: cardW,
      h: cardH,
      color: '#334155',
      fill: false,
    });
    drawBitmapText(
      canvas,
      x + 3,
      y + 5,
      `#${frames[i].index} ${frames[i].durationMs}MS`,
      [203, 213, 225, 255],
      '3x5',
      1,
    );
  }

  return pngFromPixelBuffer(canvas);
}

export async function saveExportFile(
  exportsDir: string,
  filename: string,
  data: Buffer | Uint8Array,
  extraOutputPath?: string,
): Promise<{ exportFile: string; extraPath?: string }> {
  await fs.mkdir(exportsDir, { recursive: true });
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const exportFile = path.join(exportsDir, safeName);
  await fs.writeFile(exportFile, data);

  if (extraOutputPath) {
    const resolved = path.resolve(extraOutputPath);
    await fs.mkdir(path.dirname(resolved), { recursive: true });
    await fs.writeFile(resolved, data);
    return { exportFile, extraPath: resolved };
  }
  return { exportFile };
}
