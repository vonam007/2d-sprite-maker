import React from 'react';
import {
  Pencil,
  Eraser,
  Minus,
  Square,
  Circle,
  PaintBucket,
  Pipette,
  BoxSelect,
  Wand2,
  MousePointer2,
  Hand,
  Grid3x3,
  Layers,
  FlipHorizontal2,
  FlipVertical2,
} from 'lucide-react';
import { getActiveArtboard, useStudioStore, type StudioTool } from '../store/studio';

const TOOLS: Array<{
  id: StudioTool;
  label: string;
  hotkey: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'pencil', label: 'Pencil', hotkey: 'B', icon: Pencil },
  { id: 'eraser', label: 'Eraser', hotkey: 'E', icon: Eraser },
  { id: 'line', label: 'Line', hotkey: 'L', icon: Minus },
  { id: 'rect', label: 'Rectangle', hotkey: 'R', icon: Square },
  { id: 'ellipse', label: 'Ellipse', hotkey: 'O', icon: Circle },
  { id: 'fill', label: 'Paint Bucket', hotkey: 'G', icon: PaintBucket },
  { id: 'eyedropper', label: 'Eyedropper', hotkey: 'I', icon: Pipette },
  { id: 'marquee', label: 'Marquee Select', hotkey: 'M', icon: BoxSelect },
  { id: 'magic_wand', label: 'Magic Wand BG Remove', hotkey: 'W', icon: Wand2 },
  { id: 'select_instance', label: 'Move/Transform Instance', hotkey: 'V', icon: MousePointer2 },
  { id: 'pan', label: 'Pan Canvas', hotkey: 'H', icon: Hand },
];

export const ToolRail: React.FC = () => {
  const {
    tool,
    brushSize,
    shapeFilled,
    mirrorX,
    mirrorY,
    fillTolerance,
    showGrid,
    showOnionSkin,
    setTool,
    setBrushSize,
    setShapeFilled,
    setMirrorX,
    setMirrorY,
    setFillTolerance,
    setShowGrid,
    setShowOnionSkin,
  } = useStudioStore();
  const activeAb = useStudioStore(getActiveArtboard);

  return (
    <aside className="w-12 bg-[#11141c] border-r border-slate-800/90 flex flex-col items-center py-2 gap-1 shrink-0 select-none">
      {TOOLS.map((t) => {
        const Icon = t.icon;
        const active = tool === t.id;
        const isInstanceTool = t.id === 'select_instance';
        if (isInstanceTool && activeAb?.kind !== 'composite' && !activeAb?.instances.length) {
          return null;
        }
        return (
          <button
            key={t.id}
            onClick={() => setTool(t.id)}
            title={`${t.label} (${t.hotkey})`}
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors relative ${
              active
                ? 'bg-emerald-500 text-slate-950 shadow-sm'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
            }`}
          >
            <Icon className="w-4 h-4" />
            <span
              className={`absolute bottom-0.5 right-1 text-[8px] font-mono ${
                active ? 'text-slate-900 font-bold' : 'text-slate-500'
              }`}
            >
              {t.hotkey}
            </span>
          </button>
        );
      })}

      <div className="w-7 h-px bg-slate-800 my-1" />

      {/* Brush size */}
      {(tool === 'pencil' || tool === 'eraser' || tool === 'line') && (
        <div className="flex flex-col items-center gap-0.5">
          <span className="text-[9px] text-slate-500 font-mono">SIZE</span>
          <button
            onClick={() => setBrushSize(brushSize >= 6 ? 1 : brushSize + 1)}
            title="Cycle Brush Size ([ / ])"
            className="w-8 h-7 rounded bg-[#191d29] border border-slate-700 text-xs font-mono text-slate-200 hover:border-emerald-500"
          >
            {brushSize}px
          </button>
        </div>
      )}

      {/* Shape fill toggle */}
      {(tool === 'rect' || tool === 'ellipse') && (
        <button
          onClick={() => setShapeFilled(!shapeFilled)}
          title={shapeFilled ? 'Filled Shape' : 'Outline Shape'}
          className={`w-9 h-7 rounded text-[10px] font-medium border ${
            shapeFilled
              ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
              : 'bg-[#191d29] border-slate-700 text-slate-300'
          }`}
        >
          {shapeFilled ? 'Fill' : 'Line'}
        </button>
      )}

      {/* Tolerance for Fill / Wand */}
      {(tool === 'fill' || tool === 'magic_wand') && (
        <div className="flex flex-col items-center gap-0.5 px-1">
          <span className="text-[9px] text-slate-500 font-mono">TOL</span>
          <input
            type="number"
            min={0}
            max={80}
            value={fillTolerance}
            onChange={(e) => setFillTolerance(Number(e.target.value))}
            className="w-9 bg-[#191d29] border border-slate-700 rounded text-[10px] text-center py-0.5 text-slate-200"
          />
        </div>
      )}

      {/* Symmetry & Canvas Overlays */}
      <div className="mt-auto flex flex-col items-center gap-1 pt-2 border-t border-slate-800/80 w-full">
        <button
          onClick={() => setMirrorX(!mirrorX)}
          title="Horizontal Mirror Symmetry"
          className={`w-9 h-8 rounded-lg flex items-center justify-center ${
            mirrorX
              ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
              : 'text-slate-400 hover:bg-slate-800'
          }`}
        >
          <FlipHorizontal2 className="w-4 h-4" />
        </button>
        <button
          onClick={() => setMirrorY(!mirrorY)}
          title="Vertical Mirror Symmetry"
          className={`w-9 h-8 rounded-lg flex items-center justify-center ${
            mirrorY
              ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
              : 'text-slate-400 hover:bg-slate-800'
          }`}
        >
          <FlipVertical2 className="w-4 h-4" />
        </button>
        <button
          onClick={() => setShowGrid(!showGrid)}
          title="Toggle Pixel Grid"
          className={`w-9 h-8 rounded-lg flex items-center justify-center ${
            showGrid
              ? 'bg-slate-800 text-slate-100'
              : 'text-slate-500 hover:bg-slate-800'
          }`}
        >
          <Grid3x3 className="w-4 h-4" />
        </button>
        <button
          onClick={() => setShowOnionSkin(!showOnionSkin)}
          title="Toggle Onion Skinning"
          className={`w-9 h-8 rounded-lg flex items-center justify-center ${
            showOnionSkin
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
              : 'text-slate-500 hover:bg-slate-800'
          }`}
        >
          <Layers className="w-4 h-4" />
        </button>
      </div>
    </aside>
  );
};
