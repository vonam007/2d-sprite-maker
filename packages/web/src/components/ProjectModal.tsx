import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  FolderKanban,
  FolderOpen,
  FolderSync,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ProjectBundle } from '@sprite-maker/core';
import { api } from '../api/client';
import { useStudioStore } from '../store/studio';

export const ProjectModal: React.FC = () => {
  const {
    projects,
    currentProject,
    presetPalettes,
    showProjectModal,
    setModal,
    loadProject,
    addToast,
  } = useStudioStore();

  const [newName, setNewName] = useState('');
  const [defaultSize, setDefaultSize] = useState(32);
  const [preset, setPreset] = useState('sweetie16');
  const [workspaceDir, setWorkspaceDir] = useState<string | null>(null);
  const bundleInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!showProjectModal) return;
    api
      .getRuntime()
      .then((info) => setWorkspaceDir(info.dataDir))
      .catch(() => {});
  }, [showProjectModal]);

  if (!showProjectModal) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const { project } = await api.createProject({
        name: newName.trim(),
        defaultWidth: defaultSize,
        defaultHeight: defaultSize,
        presetPalette: preset,
      });
      setNewName('');
      await loadProject(project.id);
      addToast(`Created project "${project.name}"`, 'success');
      setModal('project', false);
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleDelete = async (pid: string) => {
    if (projects.length <= 1) {
      addToast('Cannot delete the only remaining project', 'error');
      return;
    }
    try {
      await api.deleteProject(pid);
      const remaining = projects.filter((p) => p.id !== pid);
      if (currentProject?.id === pid && remaining[0]) {
        await loadProject(remaining[0].id);
      } else {
        await loadProject(currentProject!.id);
      }
      addToast('Project deleted', 'info');
    } catch (err) {
      addToast((err as Error).message, 'error');
    }
  };

  const handleImportBundle = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const bundle = JSON.parse(String(reader.result)) as ProjectBundle;
        const { project } = await api.importProjectBundle(bundle);
        await loadProject(project.id);
        addToast(`Imported bundle "${project.name}"`, 'success');
        setModal('project', false);
      } catch (err) {
        addToast((err as Error).message, 'error');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#131620] border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <FolderKanban className="w-4 h-4 text-emerald-400" />
            Project Manager
          </h2>
          <button
            onClick={() => setModal('project', false)}
            className="p-1 rounded hover:bg-slate-800 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          {/* Cross-OS Workspace Folder */}
          {workspaceDir && (
            <div className="p-3 rounded-lg bg-emerald-500/5 border border-emerald-500/25 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-emerald-300">
                  Workspace Folder (Sync qua Google Drive / OneDrive / iCloud / Git)
                </div>
                <div className="font-mono text-[11px] text-slate-300 truncate mt-0.5">
                  {workspaceDir}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void api.openWorkspace().catch((err) => addToast((err as Error).message, 'error'))
                  }
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-cyan-400" />
                  Mở thư mục
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await api.chooseWorkspace();
                      if (res.changed) {
                        setWorkspaceDir(res.dataDir);
                        await useStudioStore.getState().init();
                        addToast(`Switched workspace to ${res.dataDir}`, 'success');
                      }
                    } catch (err) {
                      addToast((err as Error).message, 'error');
                    }
                  }}
                  className="px-2.5 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 flex items-center gap-1"
                >
                  <FolderSync className="w-3.5 h-3.5" />
                  Đổi thư mục
                </button>
              </div>
            </div>
          )}

          {/* Create Project Form */}
          <form
            onSubmit={handleCreate}
            className="p-3 rounded-lg bg-[#0d1017] border border-slate-800 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
          >
            <label className="sm:col-span-5 text-[11px] text-slate-400">
              New Project Name
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. RPG Heroes Pack"
                className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </label>
            <label className="sm:col-span-2 text-[11px] text-slate-400">
              Size
              <select
                value={defaultSize}
                onChange={(e) => setDefaultSize(Number(e.target.value))}
                className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-xs text-white"
              >
                {[16, 24, 32, 48, 64].map((s) => (
                  <option key={s} value={s}>
                    {s}×{s}
                  </option>
                ))}
              </select>
            </label>
            <label className="sm:col-span-3 text-[11px] text-slate-400">
              Palette
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value)}
                className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-xs text-white"
              >
                {Object.keys(presetPalettes).map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              className="sm:col-span-2 py-1.5 px-3 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              Create
            </button>
          </form>

          {/* Existing Projects */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Saved Projects ({projects.length})</span>
              <div>
                <input
                  ref={bundleInputRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImportBundle(f);
                  }}
                />
                <button
                  onClick={() => bundleInputRef.current?.click()}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] flex items-center gap-1"
                >
                  <Upload className="w-3 h-3 text-cyan-400" />
                  Import .spriteproj.json
                </button>
              </div>
            </div>

            {projects.map((p) => {
              const active = p.id === currentProject?.id;
              return (
                <div
                  key={p.id}
                  onClick={() => {
                    void loadProject(p.id);
                    setModal('project', false);
                  }}
                  className={`p-3 rounded-lg border cursor-pointer flex items-center justify-between gap-3 ${
                    active
                      ? 'bg-emerald-500/10 border-emerald-500/50'
                      : 'bg-[#161a24] border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div>
                    <div className="text-sm font-medium text-white flex items-center gap-2">
                      {p.name}
                      {active && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold">
                          ACTIVE
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                      {p.artboardCount} artboards • Default {p.defaultWidth}×{p.defaultHeight} • {p.palette.length} colors
                    </div>
                  </div>
                  <div
                    className="flex items-center gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <a
                      href={`/api/projects/${p.id}/export-bundle`}
                      download
                      title="Export Project Bundle JSON"
                      className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                    <button
                      onClick={() => void handleDelete(p.id)}
                      title="Delete Project"
                      className="p-1.5 rounded bg-slate-800 hover:bg-rose-900/60 text-slate-400 hover:text-rose-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
