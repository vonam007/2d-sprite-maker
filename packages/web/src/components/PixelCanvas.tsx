import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  compositeArtboardFrame,
  executeDrawOp,
  PixelBuffer,
  rgbaToHex,
  type Artboard,
  type ArtboardInstance,
} from '@sprite-maker/core';
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  FlipHorizontal2,
  FlipVertical2,
  Play,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import { getActiveArtboard, useStudioStore } from '../store/studio';
import { drawBufferToCanvas } from '../utils/canvasRender';

function instanceBounds(inst: ArtboardInstance, all: Artboard[]) {
  const src = all.find((a) => a.id === inst.sourceArtboardId);
  const sw = src?.width ?? 16;
  const sh = src?.height ?? 16;
  const rw = inst.rotation === 90 || inst.rotation === 270 ? sh : sw;
  const rh = inst.rotation === 90 || inst.rotation === 270 ? sw : sh;
  return {
    x: inst.x,
    y: inst.y,
    w: rw * inst.scale,
    h: rh * inst.scale,
  };
}

function buildCompositeWithLiveBuffer(
  ab: Artboard,
  frameIndex: number,
  activeLayerId: string | null,
  overrideBuf: PixelBuffer | null,
  allArtboards: Artboard[],
  timeMs?: number,
): PixelBuffer {
  if (!overrideBuf || !activeLayerId) {
    const map = new Map(allArtboards.map((a) => [a.id, a]));
    return compositeArtboardFrame(ab, frameIndex, (id) => map.get(id), {
      timeMs,
      includeBackgroundColor: true,
    });
  }
  const patchedAb: Artboard = {
    ...ab,
    frames: ab.frames.map((f, fi) =>
      fi !== frameIndex
        ? f
        : {
            ...f,
            layers: f.layers.map((l) =>
              l.id === activeLayerId ? { ...l, pixels: overrideBuf.toEncoded() } : l,
            ),
          },
    ),
  };
  const map = new Map(allArtboards.map((a) => [a.id, a]));
  return compositeArtboardFrame(patchedAb, frameIndex, (id) => map.get(id), {
    timeMs,
    includeBackgroundColor: true,
  });
}

export const PixelCanvas: React.FC = () => {
  const {
    currentProject,
    artboards,
    activeFrameIndex,
    activeLayerId,
    selectedInstanceId,
    tool,
    brushSize,
    primaryColor,
    secondaryColor,
    shapeFilled,
    mirrorX,
    mirrorY,
    fillTolerance,
    showGrid,
    showOnionSkin,
    zoom,
    panX,
    panY,
    selection,
    isPlaying,
    setZoom,
    setPan,
    setPrimaryColor,
    setSelection,
    setSelectedInstanceId,
    setIsStroking,
    commitLayerPixels,
    placeArtboardInstance,
    updateInstance,
    removeInstance,
    selectArtboard,
    applyLocalArtboard,
    addToast,
  } = useStudioStore();
  const activeAb = useStudioStore(getActiveArtboard);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [cursorPx, setCursorPx] = useState<{ x: number; y: number } | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [previewBuf, setPreviewBuf] = useState<PixelBuffer | null>(null);
  const [dragInstOffset, setDragInstOffset] = useState<{
    id: string;
    x: number;
    y: number;
    scale?: number;
  } | null>(null);
  const [playClockMs, setPlayClockMs] = useState(0);

  const strokeRef = useRef<{
    kind: 'draw' | 'pan' | 'marquee' | 'inst_move' | 'inst_scale';
    button: number;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
    startPx: number;
    startPy: number;
    lastPx: number;
    lastPy: number;
    baseBuf?: PixelBuffer;
    workBuf?: PixelBuffer;
    colorHex?: string;
    instId?: string;
    instStartX?: number;
    instStartY?: number;
    instStartScale?: number;
    instBaseW?: number;
  } | null>(null);

  // Track Spacebar for quick Pan
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isInputFocused(e)) {
        setSpaceDown(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // Playback timer for composite animated instances
  useEffect(() => {
    if (!isPlaying) {
      setPlayClockMs(0);
      return;
    }
    const start = performance.now();
    const timer = setInterval(() => {
      setPlayClockMs(performance.now() - start);
    }, 50);
    return () => clearInterval(timer);
  }, [isPlaying]);

  // Composite preview pixel buffer
  const renderedBuffer = useMemo(() => {
    if (!activeAb) return null;
    const abForRender =
      dragInstOffset && activeAb.instances.some((i) => i.id === dragInstOffset.id)
        ? {
            ...activeAb,
            instances: activeAb.instances.map((i) =>
              i.id === dragInstOffset.id
                ? {
                    ...i,
                    x: dragInstOffset.x,
                    y: dragInstOffset.y,
                    scale: dragInstOffset.scale ?? i.scale,
                  }
                : i,
            ),
          }
        : activeAb;

    return buildCompositeWithLiveBuffer(
      abForRender,
      activeFrameIndex,
      activeLayerId,
      previewBuf,
      artboards,
      isPlaying ? playClockMs : undefined,
    );
  }, [
    activeAb,
    activeFrameIndex,
    activeLayerId,
    previewBuf,
    artboards,
    dragInstOffset,
    isPlaying,
    playClockMs,
  ]);

  useEffect(() => {
    if (!canvasRef.current || !renderedBuffer) return;
    drawBufferToCanvas(canvasRef.current, renderedBuffer);
  }, [renderedBuffer]);

  // Onion skin buffers
  const onionPrev = useMemo(() => {
    if (!showOnionSkin || !activeAb || activeAb.frames.length <= 1) return null;
    const prevIdx =
      (activeFrameIndex - 1 + activeAb.frames.length) % activeAb.frames.length;
    if (prevIdx === activeFrameIndex) return null;
    const map = new Map(artboards.map((a) => [a.id, a]));
    return compositeArtboardFrame(activeAb, prevIdx, (id) => map.get(id));
  }, [showOnionSkin, activeAb, activeFrameIndex, artboards]);

  const onionPrevCanvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!onionPrevCanvasRef.current || !onionPrev) return;
    const tinted = onionPrev.clone();
    for (let i = 0; i < tinted.data.length; i += 4) {
      if (tinted.data[i + 3] === 0) continue;
      tinted.data[i] = Math.min(255, Math.round(tinted.data[i] * 0.5 + 180 * 0.5));
      tinted.data[i + 1] = Math.round(tinted.data[i + 1] * 0.35);
      tinted.data[i + 2] = Math.round(tinted.data[i + 2] * 0.35);
      tinted.data[i + 3] = Math.round(tinted.data[i + 3] * 0.35);
    }
    drawBufferToCanvas(onionPrevCanvasRef.current, tinted);
  }, [onionPrev]);

  const getPixelCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !activeAb) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const px = Math.floor(((clientX - rect.left) / rect.width) * activeAb.width);
    const py = Math.floor(((clientY - rect.top) / rect.height) * activeAb.height);
    return { x: px, y: py };
  };

  const getActiveLayerBuffer = (): PixelBuffer | null => {
    if (!activeAb) return null;
    const frame = activeAb.frames[activeFrameIndex];
    const layer = frame?.layers.find((l) => l.id === activeLayerId);
    if (!layer) return null;
    return PixelBuffer.fromEncoded(activeAb.width, activeAb.height, layer.pixels);
  };

  const stampBrushSym = (
    buf: PixelBuffer,
    x: number,
    y: number,
    colorHex: string,
  ) => {
    const pts: Array<[number, number]> = [[x, y]];
    if (mirrorX) pts.push([buf.width - 1 - x, y]);
    if (mirrorY) pts.push([x, buf.height - 1 - y]);
    if (mirrorX && mirrorY) pts.push([buf.width - 1 - x, buf.height - 1 - y]);
    for (const [px, py] of pts) {
      executeDrawOp(buf, {
        op: 'line',
        x1: px,
        y1: py,
        x2: px,
        y2: py,
        color: colorHex,
        thickness: brushSize,
      });
    }
  };

  const drawLineSym = (
    buf: PixelBuffer,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    colorHex: string,
  ) => {
    const ops: Array<[number, number, number, number]> = [[x1, y1, x2, y2]];
    if (mirrorX) {
      ops.push([buf.width - 1 - x1, y1, buf.width - 1 - x2, y2]);
    }
    if (mirrorY) {
      ops.push([x1, buf.height - 1 - y1, x2, buf.height - 1 - y2]);
    }
    if (mirrorX && mirrorY) {
      ops.push([
        buf.width - 1 - x1,
        buf.height - 1 - y1,
        buf.width - 1 - x2,
        buf.height - 1 - y2,
      ]);
    }
    for (const [ax, ay, bx, by] of ops) {
      executeDrawOp(buf, {
        op: 'line',
        x1: ax,
        y1: ay,
        x2: bx,
        y2: by,
        color: colorHex,
        thickness: brushSize,
      });
    }
  };

  const handlePointerDown = async (e: React.PointerEvent) => {
    if (!activeAb) return;
    e.currentTarget.setPointerCapture(e.pointerId);

    // Pan with Middle Mouse, Space+Drag, or Pan tool
    if (e.button === 1 || spaceDown || tool === 'pan') {
      strokeRef.current = {
        kind: 'pan',
        button: e.button,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: panX,
        startPanY: panY,
        startPx: 0,
        startPy: 0,
        lastPx: 0,
        lastPy: 0,
      };
      return;
    }

    const { x, y } = getPixelCoords(e.clientX, e.clientY);

    // Composite instance selection/move
    if (tool === 'select_instance') {
      const sorted = [...activeAb.instances]
        .filter((i) => i.visible)
        .sort((a, b) => b.zIndex - a.zIndex);

      const hit = sorted.find((inst) => {
        const b = instanceBounds(inst, artboards);
        return x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h;
      });

      if (hit) {
        setSelectedInstanceId(hit.id);
        strokeRef.current = {
          kind: 'inst_move',
          button: e.button,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: panX,
          startPanY: panY,
          startPx: x,
          startPy: y,
          lastPx: x,
          lastPy: y,
          instId: hit.id,
          instStartX: hit.x,
          instStartY: hit.y,
        };
      } else {
        setSelectedInstanceId(null);
      }
      return;
    }

    // Eyedropper or Alt+Click
    if (tool === 'eyedropper' || e.altKey) {
      if (renderedBuffer && renderedBuffer.inBounds(x, y)) {
        const rgba = renderedBuffer.getPixel(x, y);
        if (rgba[3] > 0) {
          setPrimaryColor(rgbaToHex(rgba));
        }
      }
      return;
    }

    // Magic Wand BG Remove
    if (tool === 'magic_wand') {
      if (!currentProject) return;
      try {
        const res = await api.removeBackground(currentProject.id, activeAb.id, {
          frameIndex: activeFrameIndex,
          layerId: activeLayerId ?? undefined,
          mode: 'magic-wand',
          seedPoints: [[x, y]],
          tolerance: Math.max(8, fillTolerance),
          defringe: true,
        });
        applyLocalArtboard(res.artboard);
        addToast(`Removed ${res.removedPixels} pixels`, 'success');
      } catch (err) {
        addToast((err as Error).message, 'error');
      }
      return;
    }

    // Marquee Selection
    if (tool === 'marquee') {
      setSelection({ x, y, w: 1, h: 1 });
      strokeRef.current = {
        kind: 'marquee',
        button: e.button,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: panX,
        startPanY: panY,
        startPx: x,
        startPy: y,
        lastPx: x,
        lastPy: y,
      };
      return;
    }

    // Pixel Drawing Tools
    const frame = activeAb.frames[activeFrameIndex];
    const activeLayer = frame?.layers.find((l) => l.id === activeLayerId);
    if (!activeLayer) return;
    if (activeLayer.locked) {
      addToast(`Layer "${activeLayer.name}" is locked`, 'error');
      return;
    }

    const baseBuf = getActiveLayerBuffer();
    if (!baseBuf) return;

    const colorHex =
      tool === 'eraser'
        ? 'transparent'
        : e.button === 2
          ? secondaryColor
          : primaryColor;

    // Instant Flood Fill
    if (tool === 'fill') {
      executeDrawOp(baseBuf, {
        op: 'fill',
        x,
        y,
        color: colorHex,
        tolerance: fillTolerance,
      });
      await commitLayerPixels(
        activeAb.id,
        activeFrameIndex,
        activeLayer.id,
        baseBuf.toEncoded(),
      );
      return;
    }

    setIsStroking(true);
    const workBuf = baseBuf.clone();

    if (tool === 'pencil' || tool === 'eraser') {
      stampBrushSym(workBuf, x, y, colorHex);
    }

    setPreviewBuf(workBuf);
    strokeRef.current = {
      kind: 'draw',
      button: e.button,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPanX: panX,
      startPanY: panY,
      startPx: x,
      startPy: y,
      lastPx: x,
      lastPy: y,
      baseBuf,
      workBuf,
      colorHex,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!activeAb) return;
    const { x, y } = getPixelCoords(e.clientX, e.clientY);
    setCursorPx({ x, y });

    const st = strokeRef.current;
    if (!st) return;

    if (st.kind === 'pan') {
      const dx = e.clientX - st.startClientX;
      const dy = e.clientY - st.startClientY;
      setPan(st.startPanX + dx, st.startPanY + dy);
      return;
    }

    if (st.kind === 'inst_move' && st.instId) {
      const dx = x - st.startPx;
      const dy = y - st.startPy;
      setDragInstOffset({
        id: st.instId,
        x: (st.instStartX ?? 0) + dx,
        y: (st.instStartY ?? 0) + dy,
      });
      return;
    }

    if (st.kind === 'inst_scale' && st.instId) {
      const dx = x - (st.instStartX ?? 0);
      const baseW = Math.max(1, st.instBaseW ?? 16);
      const nextScale = Math.max(1, Math.min(16, Math.round(dx / baseW)));
      setDragInstOffset({
        id: st.instId,
        x: st.instStartX ?? 0,
        y: st.instStartY ?? 0,
        scale: nextScale,
      });
      return;
    }

    if (st.kind === 'marquee') {
      const rx = Math.max(0, Math.min(st.startPx, x));
      const ry = Math.max(0, Math.min(st.startPy, y));
      const rx2 = Math.min(activeAb.width - 1, Math.max(st.startPx, x));
      const ry2 = Math.min(activeAb.height - 1, Math.max(st.startPy, y));
      setSelection({ x: rx, y: ry, w: rx2 - rx + 1, h: ry2 - ry + 1 });
      return;
    }

    if (st.kind === 'draw' && st.baseBuf && st.workBuf && st.colorHex) {
      if (tool === 'pencil' || tool === 'eraser') {
        if (x !== st.lastPx || y !== st.lastPy) {
          drawLineSym(st.workBuf, st.lastPx, st.lastPy, x, y, st.colorHex);
          st.lastPx = x;
          st.lastPy = y;
          setPreviewBuf(st.workBuf.clone());
        }
      } else if (tool === 'line' || tool === 'rect' || tool === 'ellipse') {
        const next = st.baseBuf.clone();
        if (tool === 'line') {
          drawLineSym(next, st.startPx, st.startPy, x, y, st.colorHex);
        } else if (tool === 'rect') {
          const rx = Math.min(st.startPx, x);
          const ry = Math.min(st.startPy, y);
          const rw = Math.abs(x - st.startPx) + 1;
          const rh = Math.abs(y - st.startPy) + 1;
          executeDrawOp(next, {
            op: 'rect',
            x: rx,
            y: ry,
            w: rw,
            h: rh,
            color: st.colorHex,
            fill: shapeFilled,
          });
        } else if (tool === 'ellipse') {
          const cx = Math.round((st.startPx + x) / 2);
          const cy = Math.round((st.startPy + y) / 2);
          const rx = Math.max(0, Math.round(Math.abs(x - st.startPx) / 2));
          const ry = Math.max(0, Math.round(Math.abs(y - st.startPy) / 2));
          executeDrawOp(next, {
            op: 'ellipse',
            cx,
            cy,
            rx,
            ry,
            color: st.colorHex,
            fill: shapeFilled,
          });
        }
        st.workBuf = next;
        setPreviewBuf(next);
      }
    }
  };

  const handlePointerUp = async () => {
    const st = strokeRef.current;
    strokeRef.current = null;
    if (!st || !activeAb) return;

    if (st.kind === 'inst_move' && st.instId && dragInstOffset) {
      const { x, y } = dragInstOffset;
      setDragInstOffset(null);
      if (x !== st.instStartX || y !== st.instStartY) {
        await updateInstance(st.instId, { x, y });
      }
      return;
    }

    if (st.kind === 'inst_scale' && st.instId && dragInstOffset) {
      const nextScale = dragInstOffset.scale;
      setDragInstOffset(null);
      if (nextScale && nextScale !== st.instStartScale) {
        await updateInstance(st.instId, { scale: nextScale });
      }
      return;
    }

    if (st.kind === 'draw' && st.workBuf && activeLayerId) {
      const encoded = st.workBuf.toEncoded();
      setPreviewBuf(null);
      setIsStroking(false);
      await commitLayerPixels(
        activeAb.id,
        activeFrameIndex,
        activeLayerId,
        encoded,
      );
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.2 : 0.85;
    const nextZoom = Math.max(1, Math.min(64, Math.round(zoom * factor * 10) / 10));
    setZoom(nextZoom);
  };

  const handleDropArtboard = async (e: React.DragEvent) => {
    e.preventDefault();
    const sourceId = e.dataTransfer.getData('application/x-sprite-artboard-id');
    if (!sourceId || !activeAb) return;
    const srcAb = artboards.find((a) => a.id === sourceId);
    const { x, y } = getPixelCoords(e.clientX, e.clientY);
    const dropX = Math.round(x - (srcAb?.width ?? 16) / 2);
    const dropY = Math.round(y - (srcAb?.height ?? 16) / 2);
    await placeArtboardInstance(sourceId, dropX, dropY);
  };

  if (!activeAb) {
    return (
      <div className="flex-1 flex items-center justify-center text-slate-500 text-sm">
        Create or select an artboard to start drawing.
      </div>
    );
  }

  const canvasW = activeAb.width * zoom;
  const canvasH = activeAb.height * zoom;
  const selectedInst = activeAb.instances.find((i) => i.id === selectedInstanceId);
  const selectedBounds = selectedInst
    ? instanceBounds(
        dragInstOffset && dragInstOffset.id === selectedInst.id
          ? {
              ...selectedInst,
              x: dragInstOffset.x,
              y: dragInstOffset.y,
              scale: dragInstOffset.scale ?? selectedInst.scale,
            }
          : selectedInst,
        artboards,
      )
    : null;

  return (
    <main
      ref={viewportRef}
      onWheel={handleWheel}
      onDragOver={(e) => {
        if (activeAb.kind === 'composite') e.preventDefault();
      }}
      onDrop={handleDropArtboard}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => setCursorPx(null)}
      className="flex-1 bg-[#0b0d12] relative overflow-hidden flex items-center justify-center select-none"
      style={{
        cursor:
          spaceDown || tool === 'pan'
            ? 'grab'
            : tool === 'select_instance'
              ? 'default'
              : 'crosshair',
      }}
    >
      {/* Subtle Studio Backdrop */}
      <div
        className="relative shrink-0 shadow-2xl shadow-black/80 ring-1 ring-slate-700/80"
        style={{
          width: canvasW,
          height: canvasH,
          transform: `translate(${panX}px, ${panY}px)`,
        }}
      >
        {/* Checkerboard */}
        <div className="absolute inset-0 pixel-checker" />

        {/* Onion Skin Previous Frame */}
        {onionPrev && (
          <canvas
            ref={onionPrevCanvasRef}
            className="absolute inset-0 w-full h-full pixelated pointer-events-none"
          />
        )}

        {/* Main Artboard Canvas */}
        <canvas
          ref={canvasRef}
          onDoubleClick={() => {
            if (selectedInst) {
              selectArtboard(selectedInst.sourceArtboardId, true);
            }
          }}
          className="absolute inset-0 w-full h-full pixelated"
        />

        {/* Pixel Grid Overlay */}
        {showGrid && zoom >= 6 && (
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              backgroundImage:
                'linear-gradient(to right, rgba(255,255,255,0.09) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.09) 1px, transparent 1px)',
              backgroundSize: `${zoom}px ${zoom}px`,
            }}
          />
        )}

        {/* Symmetry Axes */}
        {mirrorX && (
          <div
            className="absolute top-0 bottom-0 w-px bg-cyan-400/70 pointer-events-none"
            style={{ left: canvasW / 2 }}
          />
        )}
        {mirrorY && (
          <div
            className="absolute left-0 right-0 h-px bg-cyan-400/70 pointer-events-none"
            style={{ top: canvasH / 2 }}
          />
        )}

        {/* Marquee Selection Box */}
        {selection && (
          <div
            className="absolute border border-dashed border-white bg-cyan-400/10 pointer-events-none"
            style={{
              left: selection.x * zoom,
              top: selection.y * zoom,
              width: selection.w * zoom,
              height: selection.h * zoom,
            }}
          />
        )}

        {/* Hover Pixel Cursor */}
        {cursorPx &&
          tool !== 'pan' &&
          tool !== 'select_instance' &&
          cursorPx.x >= 0 &&
          cursorPx.y >= 0 &&
          cursorPx.x < activeAb.width &&
          cursorPx.y < activeAb.height && (
            <div
              className="absolute border border-white/80 pointer-events-none"
              style={{
                left: cursorPx.x * zoom,
                top: cursorPx.y * zoom,
                width: zoom,
                height: zoom,
                boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.6)',
              }}
            />
          )}

        {/* Composite Instance Outlines + Selected Toolbar */}
        {selectedInst && selectedBounds && (
          <div
            className="absolute border-2 border-violet-400 pointer-events-none"
            style={{
              left: selectedBounds.x * zoom,
              top: selectedBounds.y * zoom,
              width: selectedBounds.w * zoom,
              height: selectedBounds.h * zoom,
            }}
          >
            {/* Corner Scale Handle */}
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                const src = artboards.find(
                  (a) => a.id === selectedInst.sourceArtboardId,
                );
                strokeRef.current = {
                  kind: 'inst_scale',
                  button: 0,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startPanX: panX,
                  startPanY: panY,
                  startPx: 0,
                  startPy: 0,
                  lastPx: 0,
                  lastPy: 0,
                  instId: selectedInst.id,
                  instStartX: selectedInst.x,
                  instStartY: selectedInst.y,
                  instStartScale: selectedInst.scale,
                  instBaseW: src?.width ?? 16,
                };
              }}
              title="Drag to change integer scale"
              className="w-3 h-3 bg-violet-400 border border-slate-950 rounded-sm absolute -right-1.5 -bottom-1.5 cursor-nwse-resize pointer-events-auto"
            />

            {/* Floating Action Toolbar */}
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute -top-9 left-0 flex items-center gap-0.5 bg-[#151822]/95 border border-slate-700 rounded-md px-1 py-0.5 shadow-xl pointer-events-auto whitespace-nowrap"
            >
              {[1, 2, 3, 4].map((s) => (
                <button
                  key={s}
                  onClick={() =>
                    void updateInstance(selectedInst.id, { scale: s })
                  }
                  className={`px-1 py-0.5 rounded text-[10px] font-mono ${
                    selectedInst.scale === s
                      ? 'bg-violet-500 text-white'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {s}x
                </button>
              ))}
              <button
                onClick={() =>
                  void updateInstance(selectedInst.id, {
                    flipX: !selectedInst.flipX,
                  })
                }
                title="Flip Horizontally"
                className="p-1 rounded hover:bg-slate-800 text-slate-300"
              >
                <FlipHorizontal2 className="w-3 h-3" />
              </button>
              <button
                onClick={() =>
                  void updateInstance(selectedInst.id, {
                    flipY: !selectedInst.flipY,
                  })
                }
                title="Flip Vertically"
                className="p-1 rounded hover:bg-slate-800 text-slate-300"
              >
                <FlipVertical2 className="w-3 h-3" />
              </button>
              <button
                onClick={() =>
                  void updateInstance(selectedInst.id, {
                    rotation: ((selectedInst.rotation + 90) % 360) as
                      | 0
                      | 90
                      | 180
                      | 270,
                  })
                }
                title="Rotate 90°"
                className="p-1 rounded hover:bg-slate-800 text-slate-300"
              >
                <RotateCw className="w-3 h-3" />
              </button>
              <button
                onClick={() =>
                  void updateInstance(selectedInst.id, {
                    zIndex: selectedInst.zIndex + 1,
                  })
                }
                title="Bring Forward"
                className="p-1 rounded hover:bg-slate-800 text-slate-300"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                onClick={() =>
                  void updateInstance(selectedInst.id, {
                    zIndex: selectedInst.zIndex - 1,
                  })
                }
                title="Send Backward"
                className="p-1 rounded hover:bg-slate-800 text-slate-300"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
              <button
                onClick={() =>
                  void updateInstance(selectedInst.id, {
                    frameMode:
                      selectedInst.frameMode === 'animate' ? 'fixed' : 'animate',
                  })
                }
                title="Toggle Animated Playback"
                className={`p-1 rounded ${
                  selectedInst.frameMode === 'animate'
                    ? 'text-emerald-300 bg-emerald-500/20'
                    : 'text-slate-400 hover:bg-slate-800'
                }`}
              >
                <Play className="w-3 h-3" />
              </button>
              <button
                onClick={() => selectArtboard(selectedInst.sourceArtboardId, true)}
                title="Edit Source Sprite"
                className="px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 text-[10px] flex items-center gap-0.5"
              >
                <ExternalLink className="w-3 h-3" />
                Edit
              </button>
              <button
                onClick={() => void removeInstance(selectedInst.id)}
                title="Remove Instance"
                className="p-1 rounded hover:bg-rose-900/60 text-rose-300"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom-Left HUD */}
      <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-[#12151e]/90 border border-slate-800 text-[11px] font-mono text-slate-300 flex items-center gap-3 pointer-events-none">
        <span>
          {cursorPx ? `X:${cursorPx.x} Y:${cursorPx.y}` : 'X:- Y:-'}
        </span>
        <span className="text-slate-500">|</span>
        <span>{Math.round(zoom * 10) / 10}x</span>
        <span className="text-slate-500">|</span>
        <span>
          {activeAb.width}×{activeAb.height}
        </span>
      </div>

      {/* Bottom-Right Zoom Quick Controls */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-3 right-3 flex items-center gap-1 bg-[#12151e]/90 border border-slate-800 rounded-md px-1.5 py-1 text-xs"
      >
        <button
          onClick={() => setZoom(Math.max(1, Math.round(zoom * 0.75)))}
          className="px-1.5 rounded hover:bg-slate-800 text-slate-300"
        >
          −
        </button>
        <button
          onClick={() => {
            setPan(0, 0);
            setZoom(
              activeAb.width <= 24 ? 22 : activeAb.width <= 64 ? 10 : 5,
            );
          }}
          className="px-1.5 rounded hover:bg-slate-800 text-slate-300 text-[11px] font-mono"
        >
          Reset
        </button>
        <button
          onClick={() => setZoom(Math.min(64, Math.round(zoom * 1.35 + 0.5)))}
          className="px-1.5 rounded hover:bg-slate-800 text-slate-300"
        >
          +
        </button>
      </div>
    </main>
  );
};

function isInputFocused(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable
  );
}
