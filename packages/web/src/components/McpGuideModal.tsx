import React, { useEffect, useState } from 'react';
import { Check, ChevronDown, Copy, Cpu, Terminal, X } from 'lucide-react';
import type { DesktopInfo } from '../types/desktop';
import { useStudioStore } from '../store/studio';

export const McpGuideModal: React.FC = () => {
  const { showMcpModal, setModal, mcpActivity, wsConnected } = useStudioStore();
  const [copied, setCopied] = useState<'stdio' | 'http' | null>(null);
  const [desktopInfo, setDesktopInfo] = useState<DesktopInfo | null>(null);
  const [runtimeInfo, setRuntimeInfo] = useState<{
    dataDir: string;
    port?: number;
    baseUrl?: string;
  } | null>(null);

  useEffect(() => {
    if (!showMcpModal) return;
    if (window.spriteDesktop) {
      window.spriteDesktop
        .getInfo()
        .then(setDesktopInfo)
        .catch(() => {});
    }
    fetch('/api/runtime')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setRuntimeInfo(d);
      })
      .catch(() => {});
  }, [showMcpModal]);

  if (!showMcpModal) return null;

  const stdioConfigObj = desktopInfo?.mcpConfig ?? {
    mcpServers: {
      'sprite-maker': {
        command: 'node',
        args: ['packages/server/dist/mcp-stdio.js'],
        env: {
          SPRITE_MAKER_DATA_DIR: runtimeInfo?.dataDir ?? './data',
        },
      },
    },
  };
  const stdioConfig = JSON.stringify(stdioConfigObj, null, 2);

  const origin = runtimeInfo?.baseUrl || window.location.origin;
  const httpConfig = JSON.stringify(
    {
      mcpServers: {
        'sprite-maker': {
          type: 'http',
          url: `${origin}/mcp`,
        },
      },
    },
    null,
    2,
  );

  const copyText = async (which: 'stdio' | 'http', text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(which);
    setTimeout(() => setCopied(null), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[90vh] bg-[#131620] border border-slate-700/80 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">
              AI MCP Server (Stdio Zero-Port) & Live Activity
            </h2>
            <span
              className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                wsConnected
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              {wsConnected ? 'Live Sync Active' : 'Reconnecting...'}
            </span>
          </div>
          <button
            onClick={() => setModal('mcp', false)}
            className="p-1 rounded hover:bg-slate-800 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto text-xs">
          {/* Primary: Stdio Zero-Port Config */}
          <div className="p-3 rounded-lg bg-[#0d1017] border border-emerald-500/35 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                <span className="font-semibold text-emerald-300">
                  Stdio MCP Config (Khuyên dùng — Không chiếm port cố định)
                </span>
              </div>
              <button
                onClick={() => void copyText('stdio', stdioConfig)}
                className="px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold flex items-center gap-1"
              >
                {copied === 'stdio' ? (
                  <Check className="w-3 h-3" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                Copy Config
              </button>
            </div>
            <p className="text-slate-400 text-[11px] leading-relaxed">
              Giao tiếp qua <code className="text-slate-200">stdin/stdout</code> (mở 0 cổng). Khi app đang chạy trên cổng ngẫu nhiên{' '}
              <code className="text-emerald-300">{runtimeInfo?.port ? `:${runtimeInfo.port}` : 'ephemeral'}</code>, tiến trình stdio tự động đọc{' '}
              <code className="text-slate-200">.runtime.json</code> trong workspace để đồng bộ trực tiếp lên UI; nếu app đang tắt, AI vẫn đọc/vẽ trực tiếp vào thư mục dự án.
              {desktopInfo && (
                <> Dùng luôn runtime có sẵn trong app (<code className="text-cyan-300">ELECTRON_RUN_AS_NODE=1</code>), không cần cài thêm Node.js.</>
              )}
            </p>
            <pre className="text-[11px] font-mono text-slate-200 bg-[#080a0f] border border-slate-800 rounded p-2.5 overflow-x-auto">
              {stdioConfig}
            </pre>
          </div>

          {/* Optional Secondary: HTTP Mode */}
          <details className="rounded-lg bg-[#0d1017] border border-slate-800 p-2.5">
            <summary className="cursor-pointer font-medium text-slate-300 flex items-center gap-1.5 select-none">
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              Tùy chọn: Streamable HTTP Endpoint (phiên hiện tại: {origin}/mcp)
            </summary>
            <div className="mt-2 space-y-2">
              <div className="flex justify-end">
                <button
                  onClick={() => void copyText('http', httpConfig)}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1"
                >
                  {copied === 'http' ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  Copy HTTP Config
                </button>
              </div>
              <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto">
                {httpConfig}
              </pre>
            </div>
          </details>

          {/* Tool Highlights */}
          <div className="p-3 rounded-lg bg-[#0d1017] border border-slate-800 space-y-1.5">
            <div className="font-semibold text-slate-200">
              13 Low-Token High-Leverage AI Tools
            </div>
            <p className="text-slate-400 leading-relaxed">
              <code className="text-emerald-300">paint_ascii</code> (RLE + mirrorX + autoOutline + autoShade) •{' '}
              <code className="text-emerald-300">draw_batch</code> (21 atomic ops: line/rect/ellipse/polygon/bezier/fill/gradient/dither/outline/shade/text) •{' '}
              <code className="text-emerald-300">batch_frames_draw</code> •{' '}
              <code className="text-emerald-300">frame_manage</code> (procedural bob/shake/blink/scroll/cycle) •{' '}
              <code className="text-emerald-300">composite_manage</code> •{' '}
              <code className="text-emerald-300">inspect_artboard</code> (cropped ASCII, grid PNG, contact sheet) •{' '}
              <code className="text-emerald-300">import_image</code> •{' '}
              <code className="text-emerald-300">remove_background</code> •{' '}
              <code className="text-emerald-300">export_artboard</code> (PNG, GIF, Sprite Sheet)
            </p>
          </div>

          {/* Live MCP Activity Feed */}
          <div className="space-y-1.5">
            <div className="font-semibold text-slate-300">
              Live MCP Activity Feed ({mcpActivity.length})
            </div>
            <div className="max-h-44 overflow-y-auto rounded-lg bg-[#0b0d12] border border-slate-800 divide-y divide-slate-800/70">
              {mcpActivity.length === 0 ? (
                <div className="p-3 text-slate-500 text-center">
                  No AI MCP tool calls recorded yet in this session.
                </div>
              ) : (
                mcpActivity.map((entry) => (
                  <div
                    key={entry.id}
                    className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] font-mono"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          entry.ok ? 'bg-emerald-400' : 'bg-rose-400'
                        }`}
                      />
                      <span className="text-slate-200 truncate">
                        {entry.summary}
                      </span>
                    </div>
                    <span className="text-slate-500 shrink-0">
                      {entry.durationMs}ms
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
