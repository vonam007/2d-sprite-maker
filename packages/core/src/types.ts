export type RGBA = [number, number, number, number];

export interface PaletteColor {
  id: string;
  name?: string;
  hex: string;
  key?: string;
}

export interface Layer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  /** For composite artboards: render above placed child artboard instances when true. */
  aboveInstances?: boolean;
  /** RLE-encoded RGBA buffer (`rle1:<base64>`) or `""` when completely transparent. */
  pixels: string;
}

export interface Frame {
  id: string;
  name?: string;
  durationMs: number;
  layers: Layer[];
}

export interface AnimationTag {
  id: string;
  name: string;
  fromFrame: number;
  toFrame: number;
  direction: 'forward' | 'reverse' | 'pingpong';
  color?: string;
}

export type Rotation90 = 0 | 90 | 180 | 270;

export interface ArtboardInstance {
  id: string;
  sourceArtboardId: string;
  name?: string;
  x: number;
  y: number;
  scale: number;
  flipX: boolean;
  flipY: boolean;
  rotation: Rotation90;
  opacity: number;
  visible: boolean;
  locked: boolean;
  zIndex: number;
  frameMode: 'fixed' | 'animate';
  frameIndex: number;
}

export type ArtboardKind = 'sprite' | 'composite';

export interface Artboard {
  id: string;
  projectId: string;
  name: string;
  kind: ArtboardKind;
  width: number;
  height: number;
  folder?: string;
  backgroundColor?: string;
  frames: Frame[];
  tags: AnimationTag[];
  instances: ArtboardInstance[];
  createdAt: number;
  updatedAt: number;
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  palette: PaletteColor[];
  defaultWidth: number;
  defaultHeight: number;
  gridSize: number;
  artboardOrder: string[];
  createdAt: number;
  updatedAt: number;
}

export interface ProjectBundle {
  version: 1;
  project: Project;
  artboards: Artboard[];
}

export type AnchorPosition =
  | 'top-left'
  | 'top'
  | 'top-right'
  | 'left'
  | 'center'
  | 'right'
  | 'bottom-left'
  | 'bottom'
  | 'bottom-right';

export type BgRemovalMode =
  | 'none'
  | 'auto'
  | 'color-key'
  | 'magic-wand'
  | 'checkerboard'
  | 'saliency'
  | 'ai';

export interface BgRemovalOptions {
  mode: Exclude<BgRemovalMode, 'none' | 'ai'>;
  tolerance?: number;
  keyColor?: string;
  seedPoints?: [number, number][];
  contiguous?: boolean;
  removeInteriorHoles?: boolean;
  defringe?: boolean;
  erodeEdges?: number;
}

export type DownscaleMode = 'nearest' | 'area' | 'mode';
export type DitherMode = 'none' | 'bayer' | 'floyd-steinberg';

export interface ImportPixelOptions {
  targetWidth?: number;
  targetHeight?: number;
  keepAspect?: boolean;
  fit?: 'contain' | 'cover' | 'stretch';
  downscaleMode?: DownscaleMode;
  maxColors?: number;
  snapPalette?: RGBA[];
  dither?: DitherMode;
  autoCrop?: boolean;
  cropPadding?: number;
  preserveAlpha?: boolean;
  removeBg?: BgRemovalOptions;
}

export type DitherPattern =
  | 'checker'
  | 'bayer25'
  | 'bayer75'
  | 'hstripe'
  | 'vstripe'
  | 'brick';

export type ShadeDirection = 'top-left' | 'top' | 'top-right' | 'left' | 'right';

export type DrawOp =
  | { op: 'clear'; color?: string }
  | { op: 'pixels'; points: Array<[number, number, string]> }
  | {
      op: 'line';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
      thickness?: number;
    }
  | {
      op: 'rect';
      x: number;
      y: number;
      w: number;
      h: number;
      color: string;
      fill?: boolean;
      radius?: number;
    }
  | {
      op: 'ellipse';
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      color: string;
      fill?: boolean;
    }
  | {
      op: 'polygon';
      points: Array<[number, number]>;
      color: string;
      fill?: boolean;
    }
  | {
      op: 'bezier';
      points: Array<[number, number]>;
      color: string;
      thickness?: number;
    }
  | {
      op: 'fill';
      x: number;
      y: number;
      color: string;
      tolerance?: number;
    }
  | {
      op: 'ascii';
      x?: number;
      y?: number;
      legend?: Record<string, string>;
      rows: string[];
      rle?: boolean;
      mirrorX?: boolean;
      mirrorCenter?: 'even' | 'odd';
    }
  | {
      op: 'gradient';
      x?: number;
      y?: number;
      w?: number;
      h?: number;
      from: string;
      to: string;
      direction?: 'vertical' | 'horizontal' | 'diagonal' | 'radial';
      dither?: 'none' | 'bayer2' | 'bayer4';
      maskToNonTransparent?: boolean;
    }
  | {
      op: 'dither_fill';
      x?: number;
      y?: number;
      w?: number;
      h?: number;
      colorA: string;
      colorB?: string;
      pattern?: DitherPattern;
      maskToNonTransparent?: boolean;
    }
  | {
      op: 'outline';
      color: string;
      connectivity?: 4 | 8;
      inside?: boolean;
    }
  | {
      op: 'shade';
      light?: ShadeDirection;
      strength?: number;
      highlightStrength?: number;
      shadowStrength?: number;
      skipDarkOutlines?: boolean;
    }
  | {
      op: 'replace_color';
      from?: string;
      to?: string;
      map?: Record<string, string>;
      tolerance?: number;
    }
  | {
      op: 'mirror';
      axis?: 'x' | 'y';
      sourceHalf?: 'left' | 'right' | 'top' | 'bottom';
    }
  | { op: 'shift'; dx: number; dy: number; wrap?: boolean }
  | { op: 'flip'; axis: 'x' | 'y' }
  | { op: 'rotate90'; steps?: 1 | 2 | 3 | -1 }
  | {
      op: 'copy_region';
      sourceArtboardId?: string;
      sourceFrameIndex?: number;
      sourceLayerId?: string;
      sx: number;
      sy: number;
      sw: number;
      sh: number;
      dx: number;
      dy: number;
      blend?: boolean;
    }
  | {
      op: 'text';
      x: number;
      y: number;
      text: string;
      color: string;
      font?: '3x5' | '5x7';
      scale?: number;
    }
  | {
      op: 'remove_bg';
      mode?: Exclude<BgRemovalMode, 'none' | 'ai'>;
      tolerance?: number;
      keyColor?: string;
      seedPoints?: [number, number][];
      contiguous?: boolean;
      removeInteriorHoles?: boolean;
      defringe?: boolean;
      erodeEdges?: number;
    };

export type AnimationEffectOptions =
  | {
      effect: 'bob';
      frameCount?: number;
      offsets?: number[];
      durationMs?: number;
    }
  | {
      effect: 'shake';
      frameCount?: number;
      amplitude?: number;
      durationMs?: number;
    }
  | {
      effect: 'blink';
      frameCount?: number;
      flashColor?: string;
      durationMs?: number;
    }
  | {
      effect: 'scroll';
      frameCount?: number;
      dxPerFrame?: number;
      dyPerFrame?: number;
      durationMs?: number;
    }
  | {
      effect: 'palette_cycle';
      colors: string[];
      durationMs?: number;
    }
  | {
      effect: 'fade';
      frameCount?: number;
      fromOpacity?: number;
      toOpacity?: number;
      durationMs?: number;
    }
  | {
      effect: 'rotate_90';
      durationMs?: number;
    };

export interface SpriteSheetFrameMeta {
  index: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  durationMs: number;
}

export interface SpriteSheetMetadata {
  artboardId: string;
  name: string;
  width: number;
  height: number;
  frameWidth: number;
  frameHeight: number;
  scale: number;
  columns: number;
  padding: number;
  frames: SpriteSheetFrameMeta[];
  tags: AnimationTag[];
}
