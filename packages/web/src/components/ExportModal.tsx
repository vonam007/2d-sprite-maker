import React, { useEffect, useRef, useState } from 'react';
import { Download, FileJson, X } from 'lucide-react';
import { getActiveArtboard, useStudioStore } from '../store/studio';
import { renderArtboardThumbnail } from '../utils/canvasRender';

export const ExportModal: React.FC = () => {
  const { currentProject, artboards, activeFrameIndex, showExportModal, setModal } =
    useStudioStore();
  const activeAb = useStudioStore(getActiveArtboard);

  const [format, setFormat] = useState<'png' | 'gif' | 'spritesheet'>('png');
  const [scale, setScale] = useState(4);
  const [frameIndex, setFrameIndex] = useState(activeFrameIndex);
  const [transparentBg, setTransparentBg] = useState(true);
  const [bgColor, setBgColor] = useState('#14171f');
  const [columns, setColumns] = useState(4);
  const [padding, setPadding] = useState(0);

  const previewRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    setFrameIndex(activeFrameIndex);
    if (activeAb && activeAb.frames.length > 1) {
      setColumns(Math.min(8, activeAb.frames.length));
    }
  }, [activeAb, activeFrameIndex, showExportModal]);

  useEffect(() => {
    if (!showExportModal || !activeAb || !previewRef.current) return;
    renderArtboardThumbnail(previewRef.current, activeAb, artboards, frameIndex);
  }, [showExportModal, activeAb, artboards, frameIndex]);

  if (!showExportModal || !currentProject || !activeAb) return null;

  const qs = new URLSearchParams({
    format,
    scale: String(scale),
    frameIndex: String(frameIndex),
    columns: String(columns),
    padding: String(padding),
  });
  if (!transparentBg) qs.set('bg', bgColor);

  const exportUrl = `/api/projects/${currentProject.id}/artboards/${activeAb.id}/export?${qs.toString()}`;
  const sheetJsonUrl = `/api/projects/${currentProject.id}/artboards/${activeAb.id}/export?format=spritesheet-json&scale=${scale}&columns=${columns}&padding=${padding}`;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[#131620] border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Download className="w-4 h-4 text-emerald-400" />
            Export "{activeAb.name}"
          </h2>
          <button
            onClick={() => setModal('export', false)}
            className="p-1 rounded hover:bg-slate-800 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* Format Tabs */}
          <div className="grid grid-cols-3 gap-1.5 bg-[#0b0d12] p-1 rounded-lg border border-slate-800 text-xs">
            {(
              [
                ['png', 'PNG Image'],
                ['gif', 'Animated GIF'],
                ['spritesheet', 'Sprite Sheet'],
              ] as const
            ).map(([f, label]) => (
              <button
                key={f}
                onClick={() => setFormat(f)}
                className={`py-1.5 rounded-md font-medium ${
                  format === f
                    ? 'bg-emerald-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex gap-4 items-center">
            <div className="w-28 h-28 rounded-lg pixel-checker border border-slate-700 flex items-center justify-center overflow-hidden p-2 shrink-0">
              <canvas
                ref={previewRef}
                className="pixelated max-w-full max-h-full object-contain"
                style={{
                  width: activeAb.width >= activeAb.height ? '100%' : 'auto',
                  height: activeAb.height > activeAb.width ? '100%' : 'auto',
                }}
              />
            </div>

            <div className="flex-1 space-y-2.5 text-xs">
              <div>
                <div className="text-[11px] text-slate-400 mb-1">
                  Pixel Scale ({activeAb.width * scale}×{activeAb.height * scale}px)
                </div>
                <div className="flex gap-1">
                  {[1, 2, 4, 8, 16].map((s) => (
                    <button
                      key={s}
                      onClick={() => setScale(s)}
                      className={`px-2 py-1 rounded font-mono border ${
                        scale === s
                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                          : 'bg-slate-900 border-slate-700 text-slate-300'
                      }`}
                    >
                      {s}x
                    </button>
                  ))}
                </div>
              </div>

              {format === 'png' && activeAb.frames.length > 1 && (
                <label className="block text-[11px] text-slate-400">
                  Frame
                  <select
                    value={frameIndex}
                    onChange={(e) => setFrameIndex(Number(e.target.value))}
                    className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-white"
                  >
                    {activeAb.frames.map((f, idx) => (
                      <option key={f.id} value={idx}>
                        #{idx + 1} ({f.name || 'Frame'})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {format === 'spritesheet' && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[11px] text-slate-400">
                    Columns
                    <input
                      type="number"
                      min={1}
                      max={32}
                      value={columns}
                      onChange={(e) => setColumns(Number(e.target.value))}
                      className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-white"
                    />
                  </label>
                  <label className="text-[11px] text-slate-400">
                    Padding (px)
                    <input
                      type="number"
                      min={0}
                      max={32}
                      value={padding}
                      onChange={(e) => setPadding(Number(e.target.value))}
                      className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-white"
                    />
                  </label>
                </div>
              )}

              <div className="flex items-center gap-3 text-[11px]">
                <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={transparentBg}
                    onChange={(e) => setTransparentBg(e.target.checked)}
                    className="accent-emerald-400"
                  />
                  Transparent Background
                </label>
                {!transparentBg && (
                  <input
                    type="color"
                    value={bgColor}
                    onChange={(e) => setBgColor(e.target.value)}
                    className="w-6 h-5 rounded border border-slate-700 bg-transparent p-0"
                  />
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-slate-800 bg-[#10131b] flex items-center justify-end gap-2">
          {format === 'spritesheet' && (
            <a
              href={sheetJsonUrl}
              download
              className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5"
            >
              <FileJson className="w-3.5 h-3.5 text-cyan-400" />
              Download JSON
            </a>
          )}
          <a
            href={exportUrl}
            download
            onClick={() => setModal('export', false)}
            className="px-4 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-xs font-semibold text-slate-950 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Download {format.toUpperCase()}
          </a>
        </div>
      </div>
    </div>
  );
};
