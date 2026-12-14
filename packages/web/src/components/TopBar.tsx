import React, { useState } from 'react';
import {
  Sparkles,
  Undo2,
  Redo2,
  ImagePlus,
  Download,
  Cpu,
  FolderKanban,
  Eraser,
  FlipHorizontal2,
  FlipVertical2,
  RotateCw,
  Wand2,
  SunMedium,
  SquareDashed,
  ArrowLeft,
  Maximize2,
} from 'lucide-react';
import type { AnchorPosition } from '@sprite-maker/core';
import { api } from '../api/client';
import { getActiveArtboard, useStudioStore } from '../store/studio';

export const TopBar: React.FC = () => {
  const {
    projects,
    currentProject,
    artboards,
    activeFrameIndex,
    activeLayerId,
    navigationStack,
    wsConnected,
    mcpPulseAt,
    loadProject,
    popBreadcrumb,
    setModal,
    undo,
    redo,
    runDrawOps,
    applyLocalArtboard,
    addToast,
  } = useStudioStore();

  const activeAb = useStudioStore(getActiveArtboard);
  const [resizeOpen, setResizeOpen] = useState(false);
  const [rw, setRw] = useState(32);
  const [rh, setRh] = useState(32);
  const [anchor, setAnchor] = useState<AnchorPosition>('center');
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');

  const mcpRecent = Date.now() - mcpPulseAt < 2500;

  const openResize = () => {
    if (!activeAb) return;
    setRw(activeAb.width);
    setRh(activeAb.height);
    setResizeOpen((v) => !v);
  };

  const handleResize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentProject || !activeAb) return;
    try {
      const { artboard } = await api.resizeArtboard(
        currentProject.id,
        activeAb.id,
        rw,
        rh,
        anchor,
      );
      applyLocalArtboard(artboard);
      setResizeOpen(false);
      addToast(`Resized to ${artboard.width}×${artboard.height}`, 'success');
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleQuickAutoBg = async () => {
    if (!currentProject || !activeAb) return;
    try {
      const res = await api.removeBackground(currentProject.id, activeAb.id, {
        frameIndex: activeFrameIndex,
        layerId: activeLayerId ?? undefined,
        mode: 'auto',
        tolerance: 24,
        removeInteriorHoles: true,
        defringe: true,
      });
      applyLocalArtboard(res.artboard);
      addToast(`Removed ${res.removedPixels} background pixels`, 'success');
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const commitRename = async () => {
    setRenaming(false);
    if (!currentProject || !activeAb || !nameDraft.trim()) return;
    if (nameDraft.trim() === activeAb.name) return;
    try {
      const { artboard } = await api.updateArtboard(
        currentProject.id,
        activeAb.id,
        { name: nameDraft.trim() },
      );
      applyLocalArtboard(artboard);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  return (
    <header className="h-12 px-3 bg-[#12151e] border-b border-slate-800/90 flex items-center justify-between gap-2 shrink-0 relative z-30">
      {/* Left: Brand + Project Switcher + Back Breadcrumb */}
      <div className="flex items-center gap-2 min-w-0">
        <div className="flex items-center gap-1.5 pr-2 border-r border-slate-800">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-emerald-500 to-cyan-500 flex items-center justify-center shadow-sm shadow-emerald-950">
            <Sparkles className="w-4 h-4 text-slate-950" />
          </div>
          <span className="font-semibold text-sm tracking-tight text-slate-100 hidden sm:inline">
            SpriteForge
          </span>
        </div>

        <select
          aria-label="Project selector"
          className="bg-[#191d29] border border-slate-700/80 rounded-md px-2 py-1 text-xs font-medium text-slate-200 max-w-[170px] focus:outline-none focus:border-emerald-500"
          value={currentProject?.id ?? ''}
          onChange={(e) => void loadProject(e.target.value)}
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <button
          onClick={() => setModal('project', true)}
          title="Manage Projects & Bundles"
          className="p-1.5 rounded-md bg-[#191d29] hover:bg-slate-700/60 border border-slate-700/80 text-slate-300 text-xs flex items-center gap-1"
        >
          <FolderKanban className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Projects</span>
        </button>

        {navigationStack.length > 0 && (
          <button
            onClick={popBreadcrumb}
            className="ml-1 px-2 py-1 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-medium flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to {navigationStack[navigationStack.length - 1].name}
          </button>
        )}
      </div>

      {/* Center: Active Artboard Name + Dimensions + Quick Pixel Ops */}
      <div className="flex items-center gap-1.5">
        {activeAb && (
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#171b26] border border-slate-800 mr-1 relative">
            <span
              className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded ${
                activeAb.kind === 'composite'
                  ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                  : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
              }`}
            >
              {activeAb.kind}
            </span>

            {renaming ? (
              <input
                autoFocus
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={() => void commitRename()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void commitRename();
                  if (e.key === 'Escape') setRenaming(false);
                }}
                className="bg-slate-900 border border-emerald-500 rounded px-1.5 py-0.5 text-xs text-white w-28 focus:outline-none"
              />
            ) : (
              <button
                onClick={() => {
                  setNameDraft(activeAb.name);
                  setRenaming(true);
                }}
                title="Click to rename artboard"
                className="text-xs font-medium text-slate-200 hover:text-white truncate max-w-[130px]"
              >
                {activeAb.name}
              </button>
            )}

            <button
              onClick={openResize}
              title="Resize Artboard Canvas"
              className="text-[11px] font-mono text-slate-400 hover:text-emerald-300 px-1.5 py-0.5 rounded bg-slate-800/70 flex items-center gap-1"
            >
              {activeAb.width}×{activeAb.height}
              <Maximize2 className="w-2.5 h-2.5" />
            </button>

            {resizeOpen && (
              <form
                onSubmit={handleResize}
                className="absolute top-10 left-0 bg-[#181c28] border border-slate-700 rounded-lg p-3 shadow-2xl z-50 w-60 space-y-2.5"
              >
                <div className="text-xs font-semibold text-slate-200">
                  Resize Artboard
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[11px] text-slate-400">
                    Width
                    <input
                      type="number"
                      min={1}
                      max={2048}
                      value={rw}
                      onChange={(e) => setRw(Number(e.target.value))}
                      className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white"
                    />
                  </label>
                  <label className="text-[11px] text-slate-400">
                    Height
                    <input
                      type="number"
                      min={1}
                      max={2048}
                      value={rh}
                      onChange={(e) => setRh(Number(e.target.value))}
                      className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white"
                    />
                  </label>
                </div>
                <label className="block text-[11px] text-slate-400">
                  Anchor
                  <select
                    value={anchor}
                    onChange={(e) => setAnchor(e.target.value as AnchorPosition)}
                    className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white"
                  >
                    <option value="top-left">Top Left</option>
                    <option value="top">Top</option>
                    <option value="top-right">Top Right</option>
                    <option value="left">Left</option>
                    <option value="center">Center</option>
                    <option value="right">Right</option>
                    <option value="bottom-left">Bottom Left</option>
                    <option value="bottom">Bottom</option>
                    <option value="bottom-right">Bottom Right</option>
                  </select>
                </label>
                <div className="flex justify-end gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setResizeOpen(false)}
                    className="px-2 py-1 text-xs rounded bg-slate-800 text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-2.5 py-1 text-xs rounded bg-emerald-500 text-slate-950 font-semibold"
                  >
                    Apply
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        <div className="hidden lg:flex items-center gap-1 border-r border-slate-800 pr-2 mr-1">
          <button
            onClick={() => void undo()}
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void redo()}
            title="Redo (Ctrl+Shift+Z)"
            className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="hidden xl:flex items-center gap-1">
          <button
            onClick={() =>
              void runDrawOps([{ op: 'outline', color: '#140c1c', connectivity: 4 }])
            }
            title="Auto 1px Outline on Active Layer"
            className="px-2 py-1 rounded bg-[#191d29] hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300 flex items-center gap-1"
          >
            <SquareDashed className="w-3 h-3 text-cyan-400" />
            Outline
          </button>
          <button
            onClick={() =>
              void runDrawOps([{ op: 'shade', light: 'top-left', strength: 0.25 }])
            }
            title="Auto Directional Shading (Top-Left)"
            className="px-2 py-1 rounded bg-[#191d29] hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300 flex items-center gap-1"
          >
            <SunMedium className="w-3 h-3 text-amber-400" />
            Shade
          </button>
          <button
            onClick={() => void handleQuickAutoBg()}
            title="Smart Auto Remove Background on Active Layer"
            className="px-2 py-1 rounded bg-[#191d29] hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300 flex items-center gap-1"
          >
            <Wand2 className="w-3 h-3 text-fuchsia-400" />
            Remove BG
          </button>
          <button
            onClick={() => void runDrawOps([{ op: 'flip', axis: 'x' }])}
            title="Flip Layer Horizontally"
            className="p-1.5 rounded bg-[#191d29] hover:bg-slate-800 border border-slate-800 text-slate-300"
          >
            <FlipHorizontal2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void runDrawOps([{ op: 'flip', axis: 'y' }])}
            title="Flip Layer Vertically"
            className="p-1.5 rounded bg-[#191d29] hover:bg-slate-800 border border-slate-800 text-slate-300"
          >
            <FlipVertical2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void runDrawOps([{ op: 'rotate90', steps: 1 }])}
            title="Rotate Layer 90° CW"
            className="p-1.5 rounded bg-[#191d29] hover:bg-slate-800 border border-slate-800 text-slate-300"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void runDrawOps([{ op: 'clear' }])}
            title="Clear Active Layer"
            className="p-1.5 rounded bg-[#191d29] hover:bg-rose-950/60 border border-slate-800 text-slate-400 hover:text-rose-300"
          >
            <Eraser className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Right: Import + Export + MCP Status */}
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => setModal('import', true)}
          className="px-2.5 py-1.5 rounded-md bg-[#191d29] hover:bg-slate-700/70 border border-slate-700/80 text-xs font-medium text-slate-200 flex items-center gap-1.5"
        >
          <ImagePlus className="w-3.5 h-3.5 text-emerald-400" />
          <span>Import PNG/JPG</span>
        </button>

        <button
          onClick={() => setModal('export', true)}
          disabled={artboards.length === 0}
          className="px-2.5 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-xs font-semibold text-slate-950 flex items-center gap-1.5 shadow-sm"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export</span>
        </button>

        <button
          onClick={() => setModal('mcp', true)}
          title="AI MCP Connection & Live Activity"
          className={`px-2 py-1.5 rounded-md border text-xs font-medium flex items-center gap-1.5 transition-colors ${
            mcpRecent
              ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
              : 'bg-[#191d29] hover:bg-slate-800 border-slate-700/80 text-slate-300'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              wsConnected ? 'bg-emerald-400' : 'bg-amber-400'
            } ${mcpRecent ? 'animate-ping' : ''}`}
          />
          <Cpu className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">MCP</span>
        </button>
      </div>
    </header>
  );
};
