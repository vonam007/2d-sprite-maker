import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Layers,
  Grid2x2,
  Copy,
  Trash2,
  ArrowRightCircle,
} from 'lucide-react';
import { wouldCreateCycle, type Artboard, type ArtboardKind } from '@sprite-maker/core';
import { api } from '../api/client';
import { getActiveArtboard, useStudioStore } from '../store/studio';
import { renderArtboardThumbnail } from '../utils/canvasRender';

const ArtboardThumb: React.FC<{
  artboard: Artboard;
  allArtboards: Artboard[];
}> = ({ artboard, allArtboards }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    renderArtboardThumbnail(ref.current, artboard, allArtboards, 0);
  }, [artboard, allArtboards]);

  return (
    <div className="w-11 h-11 rounded pixel-checker border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0">
      <canvas
        ref={ref}
        className="pixelated max-w-full max-h-full object-contain"
        style={{
          width: artboard.width >= artboard.height ? '100%' : 'auto',
          height: artboard.height > artboard.width ? '100%' : 'auto',
        }}
      />
    </div>
  );
};

export const ArtboardSidebar: React.FC = () => {
  const {
    currentProject,
    artboards,
    activeArtboardId,
    selectArtboard,
    createArtboard,
    applyLocalArtboard,
    placeArtboardInstance,
    addToast,
  } = useStudioStore();
  const activeAb = useStudioStore(getActiveArtboard);

  const [filter, setFilter] = useState<'all' | 'sprite' | 'composite'>('all');
  const [creatingKind, setCreatingKind] = useState<ArtboardKind | null>(null);
  const [newName, setNewName] = useState('');
  const [newW, setNewW] = useState(32);
  const [newH, setNewH] = useState(32);

  const abMap = new Map(artboards.map((a) => [a.id, a]));
  const filtered = artboards.filter((a) =>
    filter === 'all' ? true : a.kind === filter,
  );

  const openCreator = (kind: ArtboardKind) => {
    setCreatingKind(kind);
    setNewName(kind === 'composite' ? 'Scene' : 'Sprite');
    if (kind === 'composite') {
      setNewW(160);
      setNewH(120);
    } else {
      setNewW(currentProject?.defaultWidth ?? 32);
      setNewH(currentProject?.defaultHeight ?? 32);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!creatingKind) return;
    await createArtboard({
      name: newName.trim() || (creatingKind === 'composite' ? 'Scene' : 'Sprite'),
      kind: creatingKind,
      width: newW,
      height: newH,
    });
    setCreatingKind(null);
  };

  const handleDuplicate = async (e: React.MouseEvent, ab: Artboard) => {
    e.stopPropagation();
    if (!currentProject) return;
    try {
      const { artboard } = await api.duplicateArtboard(currentProject.id, ab.id);
      applyLocalArtboard(artboard);
      selectArtboard(artboard.id, false);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleDelete = async (e: React.MouseEvent, ab: Artboard) => {
    e.stopPropagation();
    if (!currentProject) return;
    if (artboards.length <= 1) {
      addToast('Keep at least one artboard in project', 'error');
      return;
    }
    try {
      await api.deleteArtboard(currentProject.id, ab.id);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  return (
    <aside className="w-60 bg-[#11141c] border-r border-slate-800/90 flex flex-col shrink-0 select-none">
      {/* Header + New Buttons */}
      <div className="p-2.5 border-b border-slate-800/80 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
            Artboards ({artboards.length})
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={() => openCreator('sprite')}
            className="px-2 py-1.5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-medium flex items-center justify-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            Sprite
          </button>
          <button
            onClick={() => openCreator('composite')}
            className="px-2 py-1.5 rounded-md bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-violet-300 text-xs font-medium flex items-center justify-center gap-1"
          >
            <Layers className="w-3.5 h-3.5" />
            Composite
          </button>
        </div>

        {/* Filter pills */}
        <div className="grid grid-cols-3 gap-1 bg-[#0b0d12] p-0.5 rounded-md border border-slate-800/80 text-[11px]">
          {(['all', 'sprite', 'composite'] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`py-1 rounded capitalize font-medium transition-colors ${
                filter === f
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {/* Inline Creation Form */}
      {creatingKind && (
        <form
          onSubmit={handleCreate}
          className="p-2.5 bg-[#171b26] border-b border-slate-700/80 space-y-2"
        >
          <div className="flex items-center justify-between text-xs font-semibold">
            <span className="text-slate-200">
              New {creatingKind === 'composite' ? 'Composite Scene' : 'Sprite'}
            </span>
            <button
              type="button"
              onClick={() => setCreatingKind(null)}
              className="text-slate-400 hover:text-white text-[11px]"
            >
              ✕
            </button>
          </div>
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Artboard name"
            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
          />
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="number"
              min={1}
              max={2048}
              value={newW}
              onChange={(e) => setNewW(Number(e.target.value))}
              className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white"
            />
            <input
              type="number"
              min={1}
              max={2048}
              value={newH}
              onChange={(e) => setNewH(Number(e.target.value))}
              className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white"
            />
          </div>
          <div className="flex flex-wrap gap-1">
            {(creatingKind === 'composite'
              ? [
                  [128, 80],
                  [256, 160],
                  [320, 180],
                  [512, 512],
                ]
              : [
                  [16, 16],
                  [24, 24],
                  [32, 32],
                  [64, 64],
                ]
            ).map(([w, h]) => (
              <button
                key={`${w}x${h}`}
                type="button"
                onClick={() => {
                  setNewW(w);
                  setNewH(h);
                }}
                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-mono text-slate-300"
              >
                {w}×{h}
              </button>
            ))}
          </div>
          <button
            type="submit"
            className="w-full py-1.5 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs"
          >
            Create
          </button>
        </form>
      )}

      {/* Composite Helper Tip */}
      {activeAb?.kind === 'composite' && (
        <div className="px-2.5 py-1.5 bg-violet-500/10 border-b border-violet-500/25 text-[11px] text-violet-200 flex items-center gap-1.5">
          <Grid2x2 className="w-3.5 h-3.5 shrink-0 text-violet-400" />
          <span>Drag artboards onto canvas or click Place</span>
        </div>
      )}

      {/* Artboard List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {filtered.map((ab) => {
          const isActive = ab.id === activeArtboardId;
          const canPlace =
            activeAb &&
            activeAb.kind === 'composite' &&
            ab.id !== activeAb.id &&
            !wouldCreateCycle(activeAb.id, ab.id, (id) => abMap.get(id));

          return (
            <div
              key={ab.id}
              draggable={Boolean(canPlace)}
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-sprite-artboard-id', ab.id);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => selectArtboard(ab.id, false)}
              className={`group rounded-lg p-2 border cursor-pointer transition-all flex items-center gap-2.5 ${
                isActive
                  ? 'bg-slate-800/90 border-emerald-500/60 shadow-sm'
                  : 'bg-[#161a24] border-slate-800/80 hover:border-slate-700 hover:bg-[#1a1f2c]'
              }`}
            >
              <ArtboardThumb artboard={ab} allArtboards={artboards} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <span className="text-xs font-medium text-slate-100 truncate">
                    {ab.name}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 mt-0.5 text-[10px] font-mono text-slate-400">
                  <span
                    className={
                      ab.kind === 'composite' ? 'text-violet-400' : 'text-emerald-400'
                    }
                  >
                    {ab.kind === 'composite' ? 'COMP' : 'SPR'}
                  </span>
                  <span>
                    {ab.width}×{ab.height}
                  </span>
                  {ab.frames.length > 1 && <span>• {ab.frames.length}f</span>}
                  {ab.instances.length > 0 && (
                    <span>• {ab.instances.length}i</span>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-1 items-end">
                {canPlace && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void placeArtboardInstance(ab.id);
                    }}
                    title="Place onto active Composite Artboard"
                    className="px-1.5 py-0.5 rounded bg-violet-500/20 hover:bg-violet-500/35 text-violet-200 text-[10px] font-medium flex items-center gap-0.5"
                  >
                    <ArrowRightCircle className="w-3 h-3" />
                    Place
                  </button>
                )}
                <div className="hidden group-hover:flex items-center gap-1">
                  <button
                    onClick={(e) => void handleDuplicate(e, ab)}
                    title="Duplicate artboard"
                    className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-white"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                  <button
                    onClick={(e) => void handleDelete(e, ab)}
                    title="Delete artboard"
                    className="p-1 rounded hover:bg-rose-900/60 text-slate-400 hover:text-rose-300"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
};
