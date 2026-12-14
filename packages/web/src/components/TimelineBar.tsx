import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Plus,
  Copy,
  Trash2,
  Repeat,
  Sparkles,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type { AnimationEffectOptions, Artboard } from '@sprite-maker/core';
import { api } from '../api/client';
import { getActiveArtboard, useStudioStore } from '../store/studio';
import { renderArtboardThumbnail } from '../utils/canvasRender';

const FrameThumb: React.FC<{
  artboard: Artboard;
  allArtboards: Artboard[];
  frameIndex: number;
}> = ({ artboard, allArtboards, frameIndex }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    renderArtboardThumbnail(ref.current, artboard, allArtboards, frameIndex);
  }, [artboard, allArtboards, frameIndex]);

  return (
    <canvas
      ref={ref}
      className="pixelated max-w-full max-h-full object-contain"
    />
  );
};

export const TimelineBar: React.FC = () => {
  const {
    currentProject,
    artboards,
    activeFrameIndex,
    isPlaying,
    loopMode,
    setActiveFrameIndex,
    setIsPlaying,
    setLoopMode,
    applyLocalArtboard,
    addToast,
  } = useStudioStore();
  const activeAb = useStudioStore(getActiveArtboard);

  const [fxOpen, setFxOpen] = useState(false);
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const pingDirRef = useRef<1 | -1>(1);

  // Playback loop stepping frames on sprite artboards
  useEffect(() => {
    if (!isPlaying || !activeAb || activeAb.frames.length <= 1) return;
    const frameDur = Math.max(
      30,
      activeAb.frames[activeFrameIndex]?.durationMs ?? 120,
    );

    const timer = setTimeout(() => {
      if (loopMode === 'pingpong' && activeAb.frames.length >= 2) {
        let next = activeFrameIndex + pingDirRef.current;
        if (next >= activeAb.frames.length) {
          pingDirRef.current = -1;
          next = Math.max(0, activeAb.frames.length - 2);
        } else if (next < 0) {
          pingDirRef.current = 1;
          next = Math.min(activeAb.frames.length - 1, 1);
        }
        setActiveFrameIndex(next);
      } else {
        pingDirRef.current = 1;
        setActiveFrameIndex((activeFrameIndex + 1) % activeAb.frames.length);
      }
    }, frameDur);

    return () => clearTimeout(timer);
  }, [isPlaying, activeAb, activeFrameIndex, loopMode, setActiveFrameIndex]);

  // Live miniature preview canvas
  useEffect(() => {
    if (!previewRef.current || !activeAb) return;
    renderArtboardThumbnail(
      previewRef.current,
      activeAb,
      artboards,
      activeFrameIndex,
    );
  }, [activeAb, artboards, activeFrameIndex]);

  if (!activeAb) return null;

  const handleAddFrame = async () => {
    if (!currentProject) return;
    try {
      const { artboard, frameIndex } = await api.addFrame(
        currentProject.id,
        activeAb.id,
        { insertAt: activeFrameIndex + 1 },
      );
      applyLocalArtboard(artboard);
      setActiveFrameIndex(frameIndex);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleDuplicateFrame = async () => {
    if (!currentProject) return;
    try {
      const { artboard, frameIndex } = await api.duplicateFrame(
        currentProject.id,
        activeAb.id,
        activeFrameIndex,
      );
      applyLocalArtboard(artboard);
      setActiveFrameIndex(frameIndex);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleDeleteFrame = async (fi: number) => {
    if (!currentProject || activeAb.frames.length <= 1) return;
    try {
      const { artboard } = await api.deleteFrame(
        currentProject.id,
        activeAb.id,
        fi,
      );
      applyLocalArtboard(artboard);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleMoveFrame = async (fi: number, delta: -1 | 1) => {
    if (!currentProject) return;
    const to = fi + delta;
    if (to < 0 || to >= activeAb.frames.length) return;
    try {
      const { artboard } = await api.reorderFrames(
        currentProject.id,
        activeAb.id,
        fi,
        to,
      );
      applyLocalArtboard(artboard);
      setActiveFrameIndex(to);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleUpdateDuration = async (fi: number, ms: number) => {
    if (!currentProject) return;
    try {
      const { artboard } = await api.updateFrame(
        currentProject.id,
        activeAb.id,
        fi,
        { durationMs: ms },
      );
      applyLocalArtboard(artboard);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const runAnimFx = async (effect: AnimationEffectOptions) => {
    if (!currentProject) return;
    try {
      const { artboard } = await api.generateAnimation(
        currentProject.id,
        activeAb.id,
        {
          baseFrameIndex: activeFrameIndex,
          replaceAll: false,
          effect,
        },
      );
      applyLocalArtboard(artboard);
      setFxOpen(false);
      addToast(`Generated "${effect.effect}" animation frames`, 'success');
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  return (
    <footer className="h-32 bg-[#11141c] border-t border-slate-800/90 flex items-stretch shrink-0 select-none">
      {/* Left Playback + Live Preview */}
      <div className="w-56 border-r border-slate-800/80 p-2.5 flex items-center gap-2.5 shrink-0">
        <div className="w-20 h-20 rounded-lg pixel-checker border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0">
          <canvas
            ref={previewRef}
            className="pixelated max-w-full max-h-full object-contain"
            style={{
              width: activeAb.width >= activeAb.height ? '100%' : 'auto',
              height: activeAb.height > activeAb.width ? '100%' : 'auto',
            }}
          />
        </div>

        <div className="flex flex-col gap-1.5 flex-1 min-w-0">
          <div className="flex items-center gap-1">
            <button
              onClick={() => setIsPlaying(!isPlaying)}
              title="Play / Pause Animation (Shift+Space)"
              className={`flex-1 py-1.5 rounded-md font-semibold text-xs flex items-center justify-center gap-1 ${
                isPlaying
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
              }`}
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" /> Stop
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" /> Play
                </>
              )}
            </button>
            <button
              onClick={() =>
                setLoopMode(loopMode === 'forward' ? 'pingpong' : 'forward')
              }
              title={`Loop: ${loopMode}`}
              className={`p-1.5 rounded-md border ${
                loopMode === 'pingpong'
                  ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300'
                  : 'bg-[#191d29] border-slate-700 text-slate-300'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="text-[10px] font-mono text-slate-400">
            Frame {activeFrameIndex + 1}/{activeAb.frames.length}
          </div>

          {activeAb.tags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {activeAb.tags.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setActiveFrameIndex(t.fromFrame)}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-emerald-300 font-mono"
                >
                  #{t.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right Frame Timeline Strip */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Toolbar */}
        <div className="h-8 px-3 border-b border-slate-800/70 flex items-center justify-between gap-2 relative">
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => void handleAddFrame()}
              className="px-2 py-0.5 rounded bg-[#191d29] hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 flex items-center gap-1"
            >
              <Plus className="w-3 h-3 text-emerald-400" />
              Add Frame
            </button>
            <button
              onClick={() => void handleDuplicateFrame()}
              className="px-2 py-0.5 rounded bg-[#191d29] hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 flex items-center gap-1"
            >
              <Copy className="w-3 h-3 text-cyan-400" />
              Duplicate
            </button>

            <div className="relative">
              <button
                onClick={() => setFxOpen((v) => !v)}
                className="px-2 py-0.5 rounded bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-[11px] text-violet-200 flex items-center gap-1"
              >
                <Sparkles className="w-3 h-3" />
                Auto Animate FX
              </button>

              {fxOpen && (
                <div className="absolute bottom-8 left-0 bg-[#181c28] border border-slate-700 rounded-lg p-2 shadow-2xl z-40 w-44 space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 px-1">
                    From Current Frame
                  </div>
                  <button
                    onClick={() =>
                      void runAnimFx({
                        effect: 'bob',
                        frameCount: 4,
                        durationMs: 120,
                      })
                    }
                    className="w-full text-left px-2 py-1 rounded hover:bg-slate-800 text-xs text-slate-200"
                  >
                    Idle Bob (4f)
                  </button>
                  <button
                    onClick={() =>
                      void runAnimFx({
                        effect: 'shake',
                        frameCount: 4,
                        amplitude: 1,
                        durationMs: 80,
                      })
                    }
                    className="w-full text-left px-2 py-1 rounded hover:bg-slate-800 text-xs text-slate-200"
                  >
                    Hit Shake (4f)
                  </button>
                  <button
                    onClick={() =>
                      void runAnimFx({
                        effect: 'blink',
                        frameCount: 4,
                        flashColor: '#ffffff',
                        durationMs: 90,
                      })
                    }
                    className="w-full text-left px-2 py-1 rounded hover:bg-slate-800 text-xs text-slate-200"
                  >
                    Damage Blink (4f)
                  </button>
                  <button
                    onClick={() =>
                      void runAnimFx({
                        effect: 'scroll',
                        frameCount: 4,
                        dxPerFrame: 2,
                        durationMs: 100,
                      })
                    }
                    className="w-full text-left px-2 py-1 rounded hover:bg-slate-800 text-xs text-slate-200"
                  >
                    Scroll Wrap (4f)
                  </button>
                  <button
                    onClick={() =>
                      void runAnimFx({ effect: 'rotate_90', durationMs: 110 })
                    }
                    className="w-full text-left px-2 py-1 rounded hover:bg-slate-800 text-xs text-slate-200"
                  >
                    Spin 90° (4f)
                  </button>
                </div>
              )}
            </div>
          </div>

          <span className="text-[11px] text-slate-500 hidden md:inline">
            Keys: , / . prev/next frame • Shift+Space play
          </span>
        </div>

        {/* Scrollable Frame Cards */}
        <div className="flex-1 overflow-x-auto px-3 py-1.5 flex items-center gap-2">
          {activeAb.frames.map((frame, fi) => {
            const isSel = fi === activeFrameIndex;
            return (
              <div
                key={frame.id}
                onClick={() => setActiveFrameIndex(fi)}
                className={`group shrink-0 w-20 rounded-md border p-1 cursor-pointer flex flex-col items-center gap-1 transition-all ${
                  isSel
                    ? 'bg-slate-800 border-emerald-500 ring-1 ring-emerald-500/40'
                    : 'bg-[#161a24] border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="w-full flex items-center justify-between text-[9px] font-mono text-slate-400">
                  <span>#{fi + 1}</span>
                  <div className="hidden group-hover:flex items-center gap-0.5">
                    {fi > 0 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleMoveFrame(fi, -1);
                        }}
                        className="hover:text-white"
                      >
                        <ChevronLeft className="w-2.5 h-2.5" />
                      </button>
                    )}
                    {fi < activeAb.frames.length - 1 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleMoveFrame(fi, 1);
                        }}
                        className="hover:text-white"
                      >
                        <ChevronRight className="w-2.5 h-2.5" />
                      </button>
                    )}
                    {activeAb.frames.length > 1 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteFrame(fi);
                        }}
                        className="hover:text-rose-400"
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="w-11 h-11 rounded pixel-checker flex items-center justify-center overflow-hidden">
                  <FrameThumb
                    artboard={activeAb}
                    allArtboards={artboards}
                    frameIndex={fi}
                  />
                </div>

                <div
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center gap-0.5 text-[9px] text-slate-400 font-mono"
                >
                  <input
                    type="number"
                    min={20}
                    max={5000}
                    step={10}
                    value={frame.durationMs}
                    onChange={(e) =>
                      void handleUpdateDuration(fi, Number(e.target.value))
                    }
                    className="w-11 bg-slate-900 border border-slate-700/80 rounded px-1 text-center text-[9px] text-slate-200"
                  />
                  <span>ms</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </footer>
  );
};
