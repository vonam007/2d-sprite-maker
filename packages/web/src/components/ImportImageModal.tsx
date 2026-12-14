import React, { useEffect, useRef, useState } from 'react';
import {
  ImagePlus,
  Loader2,
  Pipette,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  PixelBuffer,
  rgbaToHex,
  type BgRemovalMode,
  type DitherMode,
  type DownscaleMode,
} from '@sprite-maker/core';
import { api } from '../api/client';
import { getActiveArtboard, useStudioStore } from '../store/studio';
import { drawBufferToCanvas } from '../utils/canvasRender';

export const ImportImageModal: React.FC = () => {
  const {
    currentProject,
    activeFrameIndex,
    showImportModal,
    setModal,
    applyLocalArtboard,
    selectArtboard,
    addToast,
  } = useStudioStore();
  const activeAb = useStudioStore(getActiveArtboard);

  const [sourceDataUrl, setSourceDataUrl] = useState<string>('');
  const [sourceUrl, setSourceUrl] = useState<string>('');
  const [aiCutoutCache, setAiCutoutCache] = useState<{
    srcKey: string;
    dataUrl: string;
  } | null>(null);

  const [removeBg, setRemoveBg] = useState<BgRemovalMode>('auto');
  const [bgTolerance, setBgTolerance] = useState(24);
  const [bgColor, setBgColor] = useState('#ffffff');
  const [useCustomKey, setUseCustomKey] = useState(false);
  const [removeInteriorHoles, setRemoveInteriorHoles] = useState(true);
  const [defringe, setDefringe] = useState(true);

  const [targetWidth, setTargetWidth] = useState<number>(32);
  const [targetHeight, setTargetHeight] = useState<number>(32);
  const [keepAspect, setKeepAspect] = useState(true);
  const [fit, setFit] = useState<'contain' | 'cover' | 'stretch'>('contain');
  const [downscaleMode, setDownscaleMode] = useState<DownscaleMode>('area');
  const [autoCrop, setAutoCrop] = useState(true);

  const [colorMode, setColorMode] = useState<'original' | 'quantize' | 'palette'>('quantize');
  const [maxColors, setMaxColors] = useState(16);
  const [dither, setDither] = useState<DitherMode>('none');

  const [targetMode, setTargetMode] = useState<'new_artboard' | 'new_layer'>('new_artboard');
  const [artboardName, setArtboardName] = useState('Imported Sprite');

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [aiStatus, setAiStatus] = useState<string>('');
  const [previewData, setPreviewData] = useState<{
    width: number;
    height: number;
    sourceWidth: number;
    sourceHeight: number;
    pixels: string;
    extractedPalette: string[];
    bgRemovedPixels: number;
  } | null>(null);

  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const procCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Draw original preview onto clickable canvas for color-key sampling
  useEffect(() => {
    if (!sourceDataUrl || !origCanvasRef.current) return;
    const img = new Image();
    img.onload = () => {
      const c = origCanvasRef.current;
      if (!c) return;
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      ctx?.clearRect(0, 0, c.width, c.height);
      ctx?.drawImage(img, 0, 0);
    };
    img.src = sourceDataUrl;
  }, [sourceDataUrl]);

  // Draw processed preview canvas
  useEffect(() => {
    if (!previewData || !procCanvasRef.current) return;
    const buf = PixelBuffer.fromEncoded(
      previewData.width,
      previewData.height,
      previewData.pixels,
    );
    drawBufferToCanvas(procCanvasRef.current, buf);
  }, [previewData]);

  // Trigger server preview whenever settings or source change
  useEffect(() => {
    if (!showImportModal || !currentProject) return;
    if (!sourceDataUrl && !sourceUrl.trim()) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoadingPreview(true);
      try {
        let inputBase64 = sourceDataUrl || undefined;
        let inputUrl = !sourceDataUrl ? sourceUrl.trim() : undefined;
        let effectiveRemoveBg: BgRemovalMode = removeBg;

        if (removeBg === 'ai') {
          const cacheKey = sourceDataUrl || sourceUrl.trim();
          if (aiCutoutCache && aiCutoutCache.srcKey === cacheKey) {
            inputBase64 = aiCutoutCache.dataUrl;
            inputUrl = undefined;
            effectiveRemoveBg = 'none';
          } else {
            setAiStatus('Loading browser AI neural cutout model...');
            try {
              const { removeBackground } = await import(
                '@imgly/background-removal'
              );
              const blobInput = sourceDataUrl
                ? await fetch(sourceDataUrl).then((r) => r.blob())
                : sourceUrl.trim();
              const outBlob = await removeBackground(blobInput, {
                progress: (key: string, cur: number, total: number) => {
                  if (!cancelled && total > 0) {
                    const pct = Math.round((cur / total) * 100);
                    setAiStatus(`AI Segmenting (${key}): ${pct}%`);
                  }
                },
              });
              const outDataUrl = await new Promise<string>((resolve, reject) => {
                const fr = new FileReader();
                fr.onload = () => resolve(String(fr.result));
                fr.onerror = reject;
                fr.readAsDataURL(outBlob);
              });
              if (cancelled) return;
              setAiCutoutCache({ srcKey: cacheKey, dataUrl: outDataUrl });
              inputBase64 = outDataUrl;
              inputUrl = undefined;
              effectiveRemoveBg = 'none';
            } catch (err) {
              if (cancelled) return;
              addToast(
                `AI Neural model unavailable offline (${(err as Error).message}); falling back to Center Saliency`,
                'info',
              );
              effectiveRemoveBg = 'saliency';
            } finally {
              if (!cancelled) setAiStatus('');
            }
          }
        }

        const res = await api.previewImageImport(currentProject.id, {
          base64: inputBase64,
          url: inputUrl,
          removeBg: effectiveRemoveBg,
          bgTolerance,
          bgColor:
            removeBg === 'color-key' || useCustomKey ? bgColor : undefined,
          removeInteriorHoles,
          defringe,
          targetWidth,
          targetHeight: keepAspect ? undefined : targetHeight,
          keepAspect,
          fit,
          downscaleMode,
          maxColors: colorMode === 'quantize' ? maxColors : undefined,
          snapToPalette: colorMode === 'palette',
          dither,
          autoCrop,
        });
        if (!cancelled) {
          setPreviewData(res);
        }
      } catch (err) {
        if (!cancelled) {
          addToast((err as Error).message, 'error');
        }
      } finally {
        if (!cancelled) setLoadingPreview(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    showImportModal,
    currentProject,
    sourceDataUrl,
    sourceUrl,
    removeBg,
    bgTolerance,
    bgColor,
    useCustomKey,
    removeInteriorHoles,
    defringe,
    targetWidth,
    targetHeight,
    keepAspect,
    fit,
    downscaleMode,
    colorMode,
    maxColors,
    dither,
    autoCrop,
    aiCutoutCache,
    addToast,
  ]);

  if (!showImportModal) return null;

  const handleFile = (file: File) => {
    const baseName = file.name.replace(/\.[^.]+$/, '');
    setArtboardName(baseName || 'Imported Sprite');
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = String(reader.result);
      const isNativeServerFmt =
        file.type === 'image/png' ||
        file.type === 'image/jpeg' ||
        file.type === 'image/gif';

      if (isNativeServerFmt) {
        setSourceUrl('');
        setAiCutoutCache(null);
        setSourceDataUrl(rawDataUrl);
        return;
      }

      // Normalize WebP / AVIF / BMP / SVG to PNG in browser before sending to server
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || 1;
        c.height = img.naturalHeight || 1;
        const ctx = c.getContext('2d');
        ctx?.drawImage(img, 0, 0);
        setSourceUrl('');
        setAiCutoutCache(null);
        setSourceDataUrl(c.toDataURL('image/png'));
      };
      img.onerror = () => {
        setSourceUrl('');
        setAiCutoutCache(null);
        setSourceDataUrl(rawDataUrl);
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handlePickColorFromOrig = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const c = origCanvasRef.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * c.width);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * c.height);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const d = ctx.getImageData(x, y, 1, 1).data;
    const hex = rgbaToHex([d[0], d[1], d[2], 255]);
    setBgColor(hex);
    setUseCustomKey(true);
    setRemoveBg('color-key');
  };

  const handleCommit = async () => {
    if (!currentProject || !previewData) return;
    try {
      const res = await api.commitImageImport(currentProject.id, {
        width: previewData.width,
        height: previewData.height,
        pixels: previewData.pixels,
        targetArtboardId:
          targetMode === 'new_layer' && activeAb ? activeAb.id : undefined,
        artboardName: artboardName.trim() || 'Imported Sprite',
        layerName: artboardName.trim() || 'Imported',
        frameIndex: activeFrameIndex,
      });
      applyLocalArtboard(res.artboard);
      if (targetMode === 'new_artboard') {
        selectArtboard(res.artboard.id, false);
      }
      addToast(`Imported "${res.artboard.name}" (${previewData.width}×${previewData.height})`, 'success');
      setModal('import', false);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-5xl max-h-[92vh] bg-[#131620] border border-slate-700/80 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ImagePlus className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">
              Import PNG / JPEG / WebP → Pixel Art + Background Removal
            </h2>
          </div>
          <button
            onClick={() => setModal('import', false)}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12">
          {/* Left Preview Pane */}
          <div className="lg:col-span-7 p-4 border-b lg:border-b-0 lg:border-r border-slate-800 flex flex-col gap-3">
            {/* Upload / URL bar */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files[0];
                if (f) handleFile(f);
              }}
              className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-[#0d1017] border border-dashed border-slate-700"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFile(f);
                }}
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                Choose PNG / JPEG
              </button>
              <span className="text-xs text-slate-500">or drop image or paste URL:</span>
              <input
                value={sourceUrl}
                onChange={(e) => {
                  setSourceDataUrl('');
                  setAiCutoutCache(null);
                  setSourceUrl(e.target.value);
                }}
                placeholder="https://..."
                className="flex-1 min-w-[160px] bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>

            {/* Dual Preview Grid */}
            <div className="grid grid-cols-2 gap-3 flex-1 min-h-[280px]">
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Original (click to sample Color Key)</span>
                  {previewData && (
                    <span className="font-mono">
                      {previewData.sourceWidth}×{previewData.sourceHeight}
                    </span>
                  )}
                </div>
                <div className="flex-1 rounded-lg pixel-checker border border-slate-800 flex items-center justify-center overflow-hidden p-2">
                  {sourceDataUrl ? (
                    <canvas
                      ref={origCanvasRef}
                      onClick={handlePickColorFromOrig}
                      title="Click any pixel to set Background Key Color"
                      className="max-w-full max-h-[260px] object-contain cursor-crosshair"
                    />
                  ) : sourceUrl ? (
                    <img
                      src={sourceUrl}
                      alt="Remote source"
                      className="max-w-full max-h-[260px] object-contain"
                    />
                  ) : (
                    <span className="text-xs text-slate-500">No image selected</span>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Pixel Art Output</span>
                  {previewData && (
                    <span className="font-mono text-emerald-300">
                      {previewData.width}×{previewData.height}
                    </span>
                  )}
                </div>
                <div className="flex-1 rounded-lg pixel-checker border border-slate-800 flex items-center justify-center overflow-hidden p-2 relative">
                  {loadingPreview && (
                    <div className="absolute inset-0 bg-black/50 flex flex-col items-center justify-center gap-1.5 z-10 text-xs text-slate-200">
                      <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
                      {aiStatus && <span>{aiStatus}</span>}
                    </div>
                  )}
                  {previewData ? (
                    <canvas
                      ref={procCanvasRef}
                      className="pixelated w-full h-full object-contain max-h-[260px]"
                    />
                  ) : (
                    <span className="text-xs text-slate-500">Preview appears here</span>
                  )}
                </div>
              </div>
            </div>

            {/* Extracted Palette Swatches */}
            {previewData && (
              <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-[#0d1017] border border-slate-800 text-xs">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] text-slate-400">
                    Palette ({previewData.extractedPalette.length}):
                  </span>
                  {previewData.extractedPalette.slice(0, 16).map((hex) => (
                    <span
                      key={hex}
                      title={hex}
                      className="w-4 h-4 rounded-sm border border-black/40"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
                {previewData.bgRemovedPixels > 0 && (
                  <span className="text-[11px] font-mono text-fuchsia-300">
                    -{previewData.bgRemovedPixels} bg px
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Right Controls Pane */}
          <div className="lg:col-span-5 p-4 space-y-4">
            {/* Section 1: Background Removal */}
            <div className="space-y-2.5 p-3 rounded-lg bg-[#0f121a] border border-slate-800">
              <div className="text-xs font-semibold text-fuchsia-300 flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5" />
                Background Removal
              </div>

              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                {(
                  [
                    ['none', 'None'],
                    ['auto', 'Auto Smart'],
                    ['ai', 'AI Photo'],
                    ['color-key', 'Color Key'],
                    ['checkerboard', 'Checkerboard'],
                    ['saliency', 'Center Cutout'],
                  ] as Array<[BgRemovalMode, string]>
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    onClick={() => setRemoveBg(mode)}
                    className={`py-1.5 px-2 rounded border font-medium flex items-center justify-center gap-1 ${
                      removeBg === mode
                        ? 'bg-fuchsia-500/20 border-fuchsia-400 text-fuchsia-200'
                        : 'bg-[#161a24] border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    {mode === 'ai' && <Sparkles className="w-3 h-3" />}
                    {label}
                  </button>
                ))}
              </div>

              {removeBg !== 'none' && removeBg !== 'ai' && (
                <>
                  <label className="block text-[11px] text-slate-400">
                    Tolerance: <span className="font-mono text-slate-200">{bgTolerance}</span>
                    <input
                      type="range"
                      min={2}
                      max={70}
                      value={bgTolerance}
                      onChange={(e) => setBgTolerance(Number(e.target.value))}
                      className="w-full accent-fuchsia-400"
                    />
                  </label>

                  {removeBg === 'color-key' && (
                    <div className="flex items-center gap-2 text-xs">
                      <Pipette className="w-3.5 h-3.5 text-slate-400" />
                      <span className="text-slate-400 text-[11px]">Key Color:</span>
                      <input
                        type="color"
                        value={bgColor}
                        onChange={(e) => {
                          setBgColor(e.target.value);
                          setUseCustomKey(true);
                        }}
                        className="w-7 h-6 rounded border border-slate-700 bg-transparent p-0"
                      />
                      <span className="font-mono text-slate-200 text-[11px]">
                        {bgColor}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-4 text-[11px] text-slate-300">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={removeInteriorHoles}
                        onChange={(e) => setRemoveInteriorHoles(e.target.checked)}
                        className="accent-fuchsia-400"
                      />
                      Interior holes
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={defringe}
                        onChange={(e) => setDefringe(e.target.checked)}
                        className="accent-fuchsia-400"
                      />
                      Clean edge halo
                    </label>
                  </div>
                </>
              )}
            </div>

            {/* Section 2: Pixel Art Downscale & Quantize */}
            <div className="space-y-2.5 p-3 rounded-lg bg-[#0f121a] border border-slate-800">
              <div className="text-xs font-semibold text-emerald-300">
                Pixelation & Palette
              </div>

              <div className="flex flex-wrap gap-1">
                {[16, 24, 32, 48, 64, 96, 128].map((sz) => (
                  <button
                    key={sz}
                    onClick={() => {
                      setTargetWidth(sz);
                      if (!keepAspect) setTargetHeight(sz);
                    }}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                      targetWidth === sz
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                        : 'bg-slate-900 border-slate-700 text-slate-300'
                    }`}
                  >
                    {sz}px
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <label className="text-slate-400">
                  Width
                  <input
                    type="number"
                    min={4}
                    max={512}
                    value={targetWidth}
                    onChange={(e) => setTargetWidth(Number(e.target.value))}
                    className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-white font-mono"
                  />
                </label>
                <label className="text-slate-400">
                  Height {keepAspect && '(auto)'}
                  <input
                    type="number"
                    min={4}
                    max={512}
                    disabled={keepAspect}
                    value={keepAspect ? (previewData?.height ?? targetHeight) : targetHeight}
                    onChange={(e) => setTargetHeight(Number(e.target.value))}
                    className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-white font-mono disabled:opacity-50"
                  />
                </label>
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={keepAspect}
                    onChange={(e) => setKeepAspect(e.target.checked)}
                    className="accent-emerald-400"
                  />
                  Lock aspect
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCrop}
                    onChange={(e) => setAutoCrop(e.target.checked)}
                    className="accent-emerald-400"
                  />
                  Auto-crop transparent
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <label className="text-slate-400">
                  Downscale Filter
                  <select
                    value={downscaleMode}
                    onChange={(e) => setDownscaleMode(e.target.value as DownscaleMode)}
                    className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-slate-200"
                  >
                    <option value="area">Area (Smooth)</option>
                    <option value="nearest">Nearest (Crisp)</option>
                    <option value="mode">Mode (Dominant)</option>
                  </select>
                </label>
                <label className="text-slate-400">
                  Fit Mode
                  <select
                    value={fit}
                    onChange={(e) => setFit(e.target.value as any)}
                    className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-slate-200"
                  >
                    <option value="contain">Contain</option>
                    <option value="cover">Cover</option>
                    <option value="stretch">Stretch</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <label className="text-slate-400">
                  Color Mode
                  <select
                    value={colorMode}
                    onChange={(e) => setColorMode(e.target.value as any)}
                    className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-slate-200"
                  >
                    <option value="quantize">Quantize (Median Cut)</option>
                    <option value="palette">Snap Project Palette</option>
                    <option value="original">Keep Original</option>
                  </select>
                </label>
                <label className="text-slate-400">
                  Dithering
                  <select
                    value={dither}
                    onChange={(e) => setDither(e.target.value as DitherMode)}
                    className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-slate-200"
                  >
                    <option value="none">None (Clean)</option>
                    <option value="bayer">Bayer 4×4</option>
                    <option value="floyd-steinberg">Floyd-Steinberg</option>
                  </select>
                </label>
              </div>

              {colorMode === 'quantize' && (
                <label className="block text-[11px] text-slate-400">
                  Max Colors: <span className="font-mono text-slate-200">{maxColors}</span>
                  <input
                    type="range"
                    min={2}
                    max={64}
                    value={maxColors}
                    onChange={(e) => setMaxColors(Number(e.target.value))}
                    className="w-full accent-emerald-400"
                  />
                </label>
              )}
            </div>

            {/* Section 3: Destination */}
            <div className="space-y-2 p-3 rounded-lg bg-[#0f121a] border border-slate-800">
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <button
                  onClick={() => setTargetMode('new_artboard')}
                  className={`py-1.5 rounded border font-medium ${
                    targetMode === 'new_artboard'
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : 'bg-slate-900 border-slate-800 text-slate-300'
                  }`}
                >
                  New Sprite Artboard
                </button>
                <button
                  onClick={() => setTargetMode('new_layer')}
                  disabled={!activeAb}
                  className={`py-1.5 rounded border font-medium disabled:opacity-40 ${
                    targetMode === 'new_layer'
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : 'bg-slate-900 border-slate-800 text-slate-300'
                  }`}
                >
                  New Layer ({activeAb?.name ?? ''})
                </button>
              </div>
              <input
                value={artboardName}
                onChange={(e) => setArtboardName(e.target.value)}
                placeholder="Sprite or layer name"
                className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-800 flex items-center justify-end gap-2 bg-[#10131b]">
          <button
            onClick={() => setModal('import', false)}
            className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
          >
            Cancel
          </button>
          <button
            disabled={!previewData || loadingPreview}
            onClick={() => void handleCommit()}
            className="px-4 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-xs font-semibold text-slate-950"
          >
            Import Into Project
          </button>
        </div>
      </div>
    </div>
  );
};
