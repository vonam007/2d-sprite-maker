import React, { useEffect } from 'react';
import { PixelBuffer } from '@sprite-maker/core';
import { connectWebSocket } from './api/client';
import { ArtboardSidebar } from './components/ArtboardSidebar';
import { ExportModal } from './components/ExportModal';
import { ImportImageModal } from './components/ImportImageModal';
import { McpGuideModal } from './components/McpGuideModal';
import { PixelCanvas } from './components/PixelCanvas';
import { ProjectModal } from './components/ProjectModal';
import { RightInspector } from './components/RightInspector';
import { TimelineBar } from './components/TimelineBar';
import { ToolRail } from './components/ToolRail';
import { TopBar } from './components/TopBar';
import {
  clearSelectionPixels,
  getActiveArtboard,
  useStudioStore,
} from './store/studio';

export const App: React.FC = () => {
  const {
    loading,
    toasts,
    init,
    handleWsEvent,
    setWsConnected,
    dismissToast,
  } = useStudioStore();

  useEffect(() => {
    void init();
    const disconnect = connectWebSocket(handleWsEvent, setWsConnected);
    return () => disconnect();
  }, [init, handleWsEvent, setWsConnected]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const st = useStudioStore.getState();
      const activeAb = getActiveArtboard(st);
      const ctrl = e.ctrlKey || e.metaKey;

      if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        void st.undo();
        return;
      }
      if (
        (ctrl && e.key.toLowerCase() === 'z' && e.shiftKey) ||
        (ctrl && e.key.toLowerCase() === 'y')
      ) {
        e.preventDefault();
        void st.redo();
        return;
      }

      if (ctrl && e.key.toLowerCase() === 'c' && activeAb && st.selection) {
        e.preventDefault();
        const layer =
          activeAb.frames[st.activeFrameIndex]?.layers.find(
            (l) => l.id === st.activeLayerId,
          );
        if (!layer) return;
        const srcBuf = PixelBuffer.fromEncoded(
          activeAb.width,
          activeAb.height,
          layer.pixels,
        );
        const clipBuf = PixelBuffer.create(st.selection.w, st.selection.h);
        for (let py = 0; py < st.selection.h; py++) {
          for (let px = 0; px < st.selection.w; px++) {
            clipBuf.setPixel(
              px,
              py,
              srcBuf.getPixel(st.selection.x + px, st.selection.y + py),
            );
          }
        }
        st.setClipboard({
          width: st.selection.w,
          height: st.selection.h,
          pixels: clipBuf.toEncoded(),
        });
        st.addToast('Copied selection', 'info');
        return;
      }

      if (ctrl && e.key.toLowerCase() === 'v' && activeAb && st.clipboard) {
        e.preventDefault();
        const layer =
          activeAb.frames[st.activeFrameIndex]?.layers.find(
            (l) => l.id === st.activeLayerId,
          );
        if (!layer || layer.locked) return;
        const dstBuf = PixelBuffer.fromEncoded(
          activeAb.width,
          activeAb.height,
          layer.pixels,
        );
        const clipBuf = PixelBuffer.fromEncoded(
          st.clipboard.width,
          st.clipboard.height,
          st.clipboard.pixels,
        );
        const dx = st.selection?.x ?? 0;
        const dy = st.selection?.y ?? 0;
        dstBuf.blit(clipBuf, dx, dy, { blend: true });
        void st.commitLayerPixels(
          activeAb.id,
          st.activeFrameIndex,
          layer.id,
          dstBuf.toEncoded(),
        );
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (st.selectedInstanceId) {
          e.preventDefault();
          void st.removeInstance(st.selectedInstanceId);
          return;
        }
        if (activeAb && st.selection && st.activeLayerId) {
          e.preventDefault();
          const encoded = clearSelectionPixels(
            activeAb,
            st.activeFrameIndex,
            st.activeLayerId,
            st.selection,
          );
          if (encoded !== null) {
            void st.commitLayerPixels(
              activeAb.id,
              st.activeFrameIndex,
              st.activeLayerId,
              encoded,
            );
          }
          return;
        }
      }

      if (e.key === 'Escape') {
        st.setSelection(null);
        st.setSelectedInstanceId(null);
        return;
      }

      if (e.shiftKey && e.code === 'Space') {
        e.preventDefault();
        st.setIsPlaying(!st.isPlaying);
        return;
      }

      const key = e.key.toLowerCase();
      if (!ctrl) {
        if (key === 'b') st.setTool('pencil');
        else if (key === 'e') st.setTool('eraser');
        else if (key === 'l') st.setTool('line');
        else if (key === 'r') st.setTool('rect');
        else if (key === 'o') st.setTool('ellipse');
        else if (key === 'g') st.setTool('fill');
        else if (key === 'i') st.setTool('eyedropper');
        else if (key === 'm') st.setTool('marquee');
        else if (key === 'w') st.setTool('magic_wand');
        else if (key === 'v') st.setTool('select_instance');
        else if (key === 'h') st.setTool('pan');
        else if (key === 'x') st.swapColors();
        else if (key === '[') st.setBrushSize(st.brushSize - 1);
        else if (key === ']') st.setBrushSize(st.brushSize + 1);
        else if (key === ',' && activeAb) {
          st.setActiveFrameIndex(
            (st.activeFrameIndex - 1 + activeAb.frames.length) %
              activeAb.frames.length,
          );
        } else if (key === '.' && activeAb) {
          st.setActiveFrameIndex(
            (st.activeFrameIndex + 1) % activeAb.frames.length,
          );
        } else if (key === '0' && activeAb) {
          st.setPan(0, 0);
          st.setZoom(
            activeAb.width <= 24 ? 22 : activeAb.width <= 64 ? 10 : 5,
          );
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (loading) {
    return (
      <div className="h-screen w-screen bg-[#0b0d12] flex items-center justify-center text-slate-400 text-sm">
        Loading SpriteForge Studio...
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0b0d12] text-slate-100 overflow-hidden">
      <TopBar />

      <div className="flex-1 min-h-0 flex">
        <ArtboardSidebar />
        <ToolRail />
        <PixelCanvas />
        <RightInspector />
      </div>

      <TimelineBar />

      {/* Modals */}
      <ImportImageModal />
      <ExportModal />
      <ProjectModal />
      <McpGuideModal />

      {/* Toasts */}
      <div className="fixed bottom-36 right-4 z-50 flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            onClick={() => dismissToast(t.id)}
            className={`pointer-events-auto px-3 py-2 rounded-lg border shadow-xl text-xs font-medium cursor-pointer ${
              t.kind === 'error'
                ? 'bg-rose-950/95 border-rose-500/50 text-rose-100'
                : t.kind === 'success'
                  ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100'
                  : 'bg-[#171b26]/95 border-slate-700 text-slate-100'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
};
