declare module 'omggif' {
  export class GifReader {
    readonly width: number;
    readonly height: number;
    constructor(buf: Uint8Array | Buffer);
    numFrames(): number;
    decodeAndBlitFrameRGBA(frameNum: number, pixels: Uint8Array | Uint8ClampedArray): void;
  }
}
