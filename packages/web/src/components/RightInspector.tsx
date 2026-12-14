import React, { useState } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  Unlock,
  Plus,
  Copy,
  Trash2,
  ArrowUp,
  ArrowDown,
  Layers,
  ArrowRightLeft,
  LayoutGrid,
  Combine,
} from 'lucide-react';
import { api } from '../api/client';
import { getActiveArtboard, useStudioStore } from '../store/studio';

const uid = () => Math.random().toString(36).slice(2, 10);

export const RightInspector: React.FC = () => {
  const {
    currentProject,
    artboards,
    activeFrameIndex,
    activeLayerId,
    selectedInstanceId,
    primaryColor,
    secondaryColor,
    presetPalettes,
    setPrimaryColor,
    setSecondaryColor,
    swapColors,
    setActiveLayerId,
    setSelectedInstanceId,
    updateLayer,
    updateInstance,
    removeInstance,
    updatePalette,
    applyLocalArtboard,
    addToast,
  } = useStudioStore();
  const activeAb = useStudioStore(getActiveArtboard);
  const [hexInput, setHexInput] = useState('');

  const activeFrame = activeAb?.frames[activeFrameIndex];
  const layers = activeFrame?.layers ?? [];
  const selectedInstance = activeAb?.instances.find(
    (i) => i.id === selectedInstanceId,
  );

  const handleAddPaletteColor = async () => {
    if (!currentProject) return;
    const normalized = primaryColor.toLowerCase();
    if (currentProject.palette.some((c) => c.hex.toLowerCase() === normalized)) {
      return;
    }
    await updatePalette([
      ...currentProject.palette,
      { id: uid(), hex: normalized },
    ]);
  };

  const handleAddLayer = async () => {
    if (!currentProject || !activeAb) return;
    try {
      const { artboard, layerId } = await api.addLayer(
        currentProject.id,
        activeAb.id,
        { frameIndex: activeFrameIndex },
      );
      applyLocalArtboard(artboard);
      setActiveLayerId(layerId);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleDuplicateLayer = async (lid: string) => {
    if (!currentProject || !activeAb) return;
    try {
      const { artboard } = await api.duplicateLayer(
        currentProject.id,
        activeAb.id,
        activeFrameIndex,
        lid,
      );
      applyLocalArtboard(artboard);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleMergeDown = async (lid: string) => {
    if (!currentProject || !activeAb) return;
    try {
      const { artboard } = await api.mergeLayerDown(
        currentProject.id,
        activeAb.id,
        activeFrameIndex,
        lid,
      );
      applyLocalArtboard(artboard);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleDeleteLayer = async (lid: string) => {
    if (!currentProject || !activeAb) return;
    try {
      const { artboard } = await api.deleteLayer(
        currentProject.id,
        activeAb.id,
        activeFrameIndex,
        lid,
      );
      applyLocalArtboard(artboard);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const moveLayer = async (idx: number, delta: -1 | 1) => {
    if (!currentProject || !activeAb) return;
    const target = idx + delta;
    if (target < 0 || target >= layers.length) return;
    const ids = layers.map((l) => l.id);
    const [item] = ids.splice(idx, 1);
    ids.splice(target, 0, item);
    try {
      const { artboard } = await api.reorderLayers(
        currentProject.id,
        activeAb.id,
        activeFrameIndex,
        ids,
      );
      applyLocalArtboard(artboard);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleLayoutComposite = async (mode: 'grid' | 'row') => {
    if (!currentProject || !activeAb) return;
    try {
      const { artboard } = await api.layoutInstances(
        currentProject.id,
        activeAb.id,
        { mode, gapX: 6, gapY: 6, startX: 8, startY: 8 },
      );
      applyLocalArtboard(artboard);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleFlattenComposite = async () => {
    if (!currentProject || !activeAb) return;
    try {
      const { artboard } = await api.flattenComposite(
        currentProject.id,
        activeAb.id,
        activeFrameIndex,
        false,
      );
      applyLocalArtboard(artboard);
      addToast('Flattened composite into layer', 'success');
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  return (
    <aside className="w-72 bg-[#11141c] border-l border-slate-800/90 flex flex-col shrink-0 overflow-hidden select-none">
      {/* Color & Project Palette */}
      <div className="p-3 border-b border-slate-800/80 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
            Palette
          </span>
          <select
            aria-label="Apply preset palette"
            className="bg-[#191d29] border border-slate-700/80 rounded px-1.5 py-0.5 text-[11px] text-slate-300"
            value=""
            onChange={(e) => {
              if (e.target.value) void updatePalette([], e.target.value);
            }}
          >
            <option value="">Presets...</option>
            {Object.keys(presetPalettes).map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </div>

        {/* Primary / Secondary + Hex Picker */}
        <div className="flex items-center gap-2">
          <div className="relative w-11 h-9 shrink-0">
            <input
              type="color"
              value={secondaryColor.slice(0, 7)}
              onChange={(e) => setSecondaryColor(e.target.value)}
              title="Secondary Color"
              className="absolute right-0 bottom-0 w-6 h-6 rounded border border-slate-600 cursor-pointer bg-transparent p-0"
            />
            <input
              type="color"
              value={primaryColor.slice(0, 7)}
              onChange={(e) => setPrimaryColor(e.target.value)}
              title="Primary Color"
              className="absolute left-0 top-0 w-7 h-7 rounded border-2 border-white/80 cursor-pointer bg-transparent p-0 shadow"
            />
          </div>

          <button
            onClick={swapColors}
            title="Swap Primary / Secondary (X)"
            className="p-1.5 rounded bg-[#191d29] hover:bg-slate-800 border border-slate-700 text-slate-300"
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
          </button>

          <input
            value={hexInput || primaryColor}
            onFocus={() => setHexInput(primaryColor)}
            onChange={(e) => setHexInput(e.target.value)}
            onBlur={() => {
              if (/^#[0-9a-fA-F]{6}$/.test(hexInput)) {
                setPrimaryColor(hexInput.toLowerCase());
              }
              setHexInput('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && /^#[0-9a-fA-F]{6}$/.test(hexInput)) {
                setPrimaryColor(hexInput.toLowerCase());
                setHexInput('');
              }
            }}
            className="flex-1 min-w-0 bg-[#191d29] border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-200 focus:outline-none focus:border-emerald-500"
          />

          <button
            onClick={() => void handleAddPaletteColor()}
            title="Add primary color to project palette"
            className="p-1.5 rounded bg-[#191d29] hover:bg-slate-800 border border-slate-700 text-emerald-400"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Swatches Grid */}
        <div className="grid grid-cols-8 gap-1 max-h-28 overflow-y-auto pr-0.5">
          {currentProject?.palette.map((c) => {
            const selected =
              c.hex.toLowerCase() === primaryColor.toLowerCase();
            return (
              <button
                key={c.id}
                onClick={() => setPrimaryColor(c.hex)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setSecondaryColor(c.hex);
                }}
                title={`${c.hex} (Left: primary, Right: secondary)`}
                className={`h-6 rounded transition-transform ${
                  selected
                    ? 'ring-2 ring-white scale-105 z-10'
                    : 'ring-1 ring-black/40 hover:scale-105'
                }`}
                style={{ backgroundColor: c.hex }}
              />
            );
          })}
        </div>
      </div>

      {/* Layers Panel */}
      <div className="flex-1 min-h-0 flex flex-col border-b border-slate-800/80">
        <div className="px-3 py-2 flex items-center justify-between border-b border-slate-800/60">
          <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-400 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5" />
            Layers ({layers.length})
          </span>
          <button
            onClick={() => void handleAddLayer()}
            title="Add Layer"
            className="p-1 rounded bg-[#191d29] hover:bg-slate-800 border border-slate-700 text-emerald-400"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {[...layers].reverse().map((layer, revIdx) => {
            const realIdx = layers.length - 1 - revIdx;
            const isSel = layer.id === activeLayerId;

            return (
              <div
                key={layer.id}
                onClick={() => setActiveLayerId(layer.id)}
                className={`rounded-md px-2 py-1.5 border cursor-pointer space-y-1 ${
                  isSel
                    ? 'bg-slate-800/90 border-emerald-500/60'
                    : 'bg-[#161a24] border-slate-800/80 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void updateLayer(activeFrameIndex, layer.id, {
                        visible: !layer.visible,
                      });
                    }}
                    className="text-slate-400 hover:text-white"
                  >
                    {layer.visible ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5 text-slate-600" />
                    )}
                  </button>

                  <span className="text-xs text-slate-100 truncate flex-1">
                    {layer.name}
                  </span>

                  {activeAb?.kind === 'composite' && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void updateLayer(activeFrameIndex, layer.id, {
                          aboveInstances: !layer.aboveInstances,
                        });
                      }}
                      title="Toggle Foreground (above placed artboards) vs Background"
                      className={`px-1 py-0.5 rounded text-[9px] font-mono ${
                        layer.aboveInstances
                          ? 'bg-violet-500/30 text-violet-200 border border-violet-500/40'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {layer.aboveInstances ? 'FG' : 'BG'}
                    </button>
                  )}

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void updateLayer(activeFrameIndex, layer.id, {
                        locked: !layer.locked,
                      });
                    }}
                    className="text-slate-500 hover:text-slate-200"
                  >
                    {layer.locked ? (
                      <Lock className="w-3 h-3 text-amber-400" />
                    ) : (
                      <Unlock className="w-3 h-3" />
                    )}
                  </button>
                </div>

                {isSel && (
                  <div className="flex items-center justify-between gap-1 pt-0.5">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(layer.opacity * 100)}
                      onChange={(e) =>
                        void updateLayer(activeFrameIndex, layer.id, {
                          opacity: Number(e.target.value) / 100,
                        })
                      }
                      className="w-20 accent-emerald-500 h-1"
                    />
                    <div className="flex items-center gap-0.5">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void moveLayer(realIdx, 1);
                        }}
                        title="Move Up"
                        className="p-0.5 rounded hover:bg-slate-700 text-slate-400"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void moveLayer(realIdx, -1);
                        }}
                        title="Move Down"
                        className="p-0.5 rounded hover:bg-slate-700 text-slate-400"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDuplicateLayer(layer.id);
                        }}
                        title="Duplicate Layer"
                        className="p-0.5 rounded hover:bg-slate-700 text-slate-400"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      {realIdx > 0 && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleMergeDown(layer.id);
                          }}
                          title="Merge Down"
                          className="p-0.5 rounded hover:bg-slate-700 text-slate-400"
                        >
                          <Combine className="w-3 h-3" />
                        </button>
                      )}
                      {layers.length > 1 && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteLayer(layer.id);
                          }}
                          title="Delete Layer"
                          className="p-0.5 rounded hover:bg-rose-900/60 text-slate-400 hover:text-rose-300"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Composite Instances Inspector */}
      {activeAb &&
        (activeAb.kind === 'composite' || activeAb.instances.length > 0) && (
          <div className="h-60 flex flex-col bg-[#0f1219]">
            <div className="px-3 py-2 border-b border-slate-800/80 flex items-center justify-between">
              <span className="text-[11px] uppercase tracking-wider font-semibold text-violet-300">
                Scene Instances ({activeAb.instances.length})
              </span>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => void handleLayoutComposite('grid')}
                  title="Auto Grid Layout"
                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                >
                  <LayoutGrid className="w-3 h-3" />
                </button>
                <button
                  onClick={() => void handleFlattenComposite()}
                  title="Flatten Composite Into Layer"
                  className="px-1.5 py-0.5 rounded bg-violet-500/20 hover:bg-violet-500/35 text-[10px] text-violet-200"
                >
                  Flatten
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {[...activeAb.instances]
                .sort((a, b) => b.zIndex - a.zIndex)
                .map((inst) => {
                  const src = artboards.find((a) => a.id === inst.sourceArtboardId);
                  const isSel = inst.id === selectedInstanceId;
                  return (
                    <div
                      key={inst.id}
                      onClick={() => setSelectedInstanceId(inst.id)}
                      className={`rounded px-2 py-1 border text-xs cursor-pointer flex items-center justify-between ${
                        isSel
                          ? 'bg-violet-500/15 border-violet-500/60 text-white'
                          : 'bg-[#161a24] border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className="truncate font-medium">
                        {inst.name || src?.name || 'Sprite'}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {inst.x},{inst.y} • {inst.scale}x
                      </span>
                    </div>
                  );
                })}
            </div>

            {selectedInstance && (
              <div className="p-2 border-t border-slate-800 bg-[#151822] grid grid-cols-4 gap-1.5 text-[10px]">
                <label className="text-slate-400">
                  X
                  <input
                    type="number"
                    value={selectedInstance.x}
                    onChange={(e) =>
                      void updateInstance(selectedInstance.id, {
                        x: Number(e.target.value),
                      })
                    }
                    className="w-full bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-white font-mono"
                  />
                </label>
                <label className="text-slate-400">
                  Y
                  <input
                    type="number"
                    value={selectedInstance.y}
                    onChange={(e) =>
                      void updateInstance(selectedInstance.id, {
                        y: Number(e.target.value),
                      })
                    }
                    className="w-full bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-white font-mono"
                  />
                </label>
                <label className="text-slate-400">
                  Scale
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={selectedInstance.scale}
                    onChange={(e) =>
                      void updateInstance(selectedInstance.id, {
                        scale: Number(e.target.value),
                      })
                    }
                    className="w-full bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-white font-mono"
                  />
                </label>
                <label className="text-slate-400">
                  Z
                  <input
                    type="number"
                    value={selectedInstance.zIndex}
                    onChange={(e) =>
                      void updateInstance(selectedInstance.id, {
                        zIndex: Number(e.target.value),
                      })
                    }
                    className="w-full bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-white font-mono"
                  />
                </label>
                <button
                  onClick={() =>
                    void updateInstance(selectedInstance.id, {
                      flipX: !selectedInstance.flipX,
                    })
                  }
                  className={`py-1 rounded border ${
                    selectedInstance.flipX
                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  FlipX
                </button>
                <button
                  onClick={() =>
                    void updateInstance(selectedInstance.id, {
                      rotation: ((selectedInstance.rotation + 90) % 360) as
                        | 0
                        | 90
                        | 180
                        | 270,
                    })
                  }
                  className="py-1 rounded bg-slate-900 border border-slate-700 text-slate-300"
                >
                  {selectedInstance.rotation}°
                </button>
                <button
                  onClick={() =>
                    void updateInstance(selectedInstance.id, {
                      frameMode:
                        selectedInstance.frameMode === 'animate'
                          ? 'fixed'
                          : 'animate',
                    })
                  }
                  className={`py-1 rounded border ${
                    selectedInstance.frameMode === 'animate'
                      ? 'bg-violet-500/25 border-violet-500/50 text-violet-200'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  {selectedInstance.frameMode === 'animate' ? 'Anim' : 'Fix'}
                </button>
                <button
                  onClick={() => void removeInstance(selectedInstance.id)}
                  className="py-1 rounded bg-rose-950/70 border border-rose-700/50 text-rose-300"
                >
                  Del
                </button>
              </div>
            )}
          </div>
        )}
    </aside>
  );
};
