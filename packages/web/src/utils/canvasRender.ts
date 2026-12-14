import {
  compositeArtboardFrame,
  type Artboard,
  type PixelBuffer,
} from '@sprite-maker/core';

export function drawBufferToCanvas(
  canvas: HTMLCanvasElement,
  buf: PixelBuffer,
): void {
  if (canvas.width !== buf.width || canvas.height !== buf.height) {
    canvas.width = buf.width;
    canvas.height = buf.height;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imgData = ctx.createImageData(buf.width, buf.height);
  imgData.data.set(buf.data);
  ctx.putImageData(imgData, 0, 0);
}

export function renderArtboardThumbnail(
  canvas: HTMLCanvasElement,
  ab: Artboard,
  allArtboards: Artboard[],
  frameIndex = 0,
  timeMs?: number,
): void {
  const map = new Map(allArtboards.map((a) => [a.id, a]));
  const buf = compositeArtboardFrame(ab, frameIndex, (id) => map.get(id), {
    timeMs,
    includeBackgroundColor: true,
  });
  drawBufferToCanvas(canvas, buf);
}
