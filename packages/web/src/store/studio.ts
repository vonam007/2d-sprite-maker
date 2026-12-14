import { create } from 'zustand';
import {
  PixelBuffer,
  type Artboard,
  type ArtboardInstance,
  type ArtboardKind,
  type DrawOp,
  type Layer,
  type PaletteColor,
  type Project,
} from '@sprite-maker/core';
import { api, type McpActivityEntry, type ProjectListItem, type WsEventMessage } from '../api/client';

export type StudioTool =
  | 'pencil'
  | 'eraser'
  | 'line'
  | 'rect'
  | 'ellipse'
  | 'fill'
  | 'eyedropper'
  | 'marquee'
  | 'magic_wand'
  | 'select_instance'
  | 'pan';

export interface SelectionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ToastItem {
  id: string;
  text: string;
  kind: 'info' | 'error' | 'success';
}

interface StudioState {
  loading: boolean;
  wsConnected: boolean;
  projects: ProjectListItem[];
  currentProject: Project | null;
  artboards: Artboard[];
  presetPalettes: Record<string, string[]>;
  activeArtboardId: string | null;
  activeFrameIndex: number;
  activeLayerId: string | null;
  selectedInstanceId: string | null;
  navigationStack: Array<{ artboardId: string; name: string }>;
  isStroking: boolean;

  // Tool state
  tool: StudioTool;
  brushSize: number;
  primaryColor: string;
  secondaryColor: string;
  shapeFilled: boolean;
  mirrorX: boolean;
  mirrorY: boolean;
  fillTolerance: number;
  showGrid: boolean;
  showOnionSkin: boolean;
  zoom: number;
  panX: number;
  panY: number;

  selection: SelectionRect | null;
  clipboard: { width: number; height: number; pixels: string } | null;

  // Playback
  isPlaying: boolean;
  loopMode: 'forward' | 'pingpong';

  // Modals
  showImportModal: boolean;
  showExportModal: boolean;
  showProjectModal: boolean;
  showMcpModal: boolean;

  mcpActivity: McpActivityEntry[];
  mcpPulseAt: number;
  toasts: ToastItem[];

  // Actions
  init: () => Promise<void>;
  loadProject: (projectId: string, preferredArtboardId?: string) => Promise<void>;
  selectArtboard: (artboardId: string, pushBreadcrumb?: boolean) => void;
  popBreadcrumb: () => void;
  setActiveFrameIndex: (index: number) => void;
  setActiveLayerId: (layerId: string) => void;
  setSelectedInstanceId: (instanceId: string | null) => void;
  setTool: (tool: StudioTool) => void;
  setBrushSize: (size: number) => void;
  setPrimaryColor: (hex: string) => void;
  setSecondaryColor: (hex: string) => void;
  swapColors: () => void;
  setShapeFilled: (filled: boolean) => void;
  setMirrorX: (v: boolean) => void;
  setMirrorY: (v: boolean) => void;
  setFillTolerance: (t: number) => void;
  setShowGrid: (v: boolean) => void;
  setShowOnionSkin: (v: boolean) => void;
  setZoom: (z: number) => void;
  setPan: (x: number, y: number) => void;
  setSelection: (rect: SelectionRect | null) => void;
  setClipboard: (clip: { width: number; height: number; pixels: string } | null) => void;
  setIsPlaying: (playing: boolean) => void;
  setLoopMode: (mode: 'forward' | 'pingpong') => void;
  setIsStroking: (stroking: boolean) => void;
  setModal: (
    modal: 'import' | 'export' | 'project' | 'mcp',
    open: boolean,
  ) => void;
  addToast: (text: string, kind?: 'info' | 'error' | 'success') => void;
  dismissToast: (id: string) => void;
  setWsConnected: (connected: boolean) => void;
  handleWsEvent: (ev: WsEventMessage) => void;

  // Domain mutations
  applyLocalArtboard: (ab: Artboard) => void;
  commitLayerPixels: (
    artboardId: string,
    frameIndex: number,
    layerId: string,
    pixels: string,
  ) => Promise<void>;
  runDrawOps: (ops: DrawOp[]) => Promise<void>;
  createArtboard: (input: {
    name: string;
    kind: ArtboardKind;
    width: number;
    height: number;
  }) => Promise<void>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  placeArtboardInstance: (
    sourceArtboardId: string,
    x?: number,
    y?: number,
  ) => Promise<void>;
  updateInstance: (
    instanceId: string,
    patch: Partial<ArtboardInstance>,
  ) => Promise<void>;
  removeInstance: (instanceId: string) => Promise<void>;
  updateLayer: (
    frameIndex: number,
    layerId: string,
    patch: Partial<Layer>,
  ) => Promise<void>;
  updatePalette: (palette: PaletteColor[], preset?: string) => Promise<void>;
}

function syncSelectionForArtboard(
  ab: Artboard | undefined,
  currentFrameIndex: number,
  currentLayerId: string | null,
) {
  if (!ab) {
    return { activeFrameIndex: 0, activeLayerId: null };
  }
  const fi = Math.max(0, Math.min(ab.frames.length - 1, currentFrameIndex));
  const frame = ab.frames[fi];
  const hasLayer = frame?.layers.some((l) => l.id === currentLayerId);
  const lid = hasLayer
    ? currentLayerId
    : (frame?.layers[frame.layers.length - 1]?.id ?? null);
  return { activeFrameIndex: fi, activeLayerId: lid };
}

export const useStudioStore = create<StudioState>((set, get) => ({
  loading: true,
  wsConnected: false,
  projects: [],
  currentProject: null,
  artboards: [],
  presetPalettes: {},
  activeArtboardId: null,
  activeFrameIndex: 0,
  activeLayerId: null,
  selectedInstanceId: null,
  navigationStack: [],
  isStroking: false,

  tool: 'pencil',
  brushSize: 1,
  primaryColor: '#00e436',
  secondaryColor: '#1d2b53',
  shapeFilled: true,
  mirrorX: false,
  mirrorY: false,
  fillTolerance: 16,
  showGrid: true,
  showOnionSkin: false,
  zoom: 16,
  panX: 0,
  panY: 0,

  selection: null,
  clipboard: null,

  isPlaying: false,
  loopMode: 'forward',

  showImportModal: false,
  showExportModal: false,
  showProjectModal: false,
  showMcpModal: false,

  mcpActivity: [],
  mcpPulseAt: 0,
  toasts: [],

  addToast: (text, kind = 'info') => {
    const id = Math.random().toString(36).slice(2, 9);
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, text, kind }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 3400);
  },

  dismissToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  setWsConnected: (wsConnected) => set({ wsConnected }),

  init: async () => {
    set({ loading: true });
    try {
      const [{ projects }, { presets }, { activity }] = await Promise.all([
        api.listProjects(),
        api.getPresetPalettes(),
        api.getMcpActivity(),
      ]);
      set({ projects, presetPalettes: presets, mcpActivity: activity });
      if (projects.length > 0) {
        await get().loadProject(projects[0].id);
      } else {
        const created = await api.createProject({
          name: 'My Pixel Project',
          presetPalette: 'sweetie16',
        });
        await get().loadProject(created.project.id);
      }
    } catch (err) {
      get().addToast((err as Error).message, 'error');
    } finally {
      set({ loading: false });
    }
  },

  loadProject: async (projectId, preferredArtboardId) => {
    const [{ projects }, { project, artboards }] = await Promise.all([
      api.listProjects(),
      api.getProject(projectId),
    ]);
    const targetAb =
      (preferredArtboardId && artboards.find((a) => a.id === preferredArtboardId)) ||
      artboards[0];
    const sel = syncSelectionForArtboard(targetAb, 0, null);
    const firstColor = project.palette[8]?.hex ?? project.palette[0]?.hex ?? '#00e436';
    const nextZoom = targetAb
      ? targetAb.width <= 24
        ? 22
        : targetAb.width <= 64
          ? 10
          : 5
      : 16;

    set({
      projects,
      currentProject: project,
      artboards,
      activeArtboardId: targetAb?.id ?? null,
      activeFrameIndex: sel.activeFrameIndex,
      activeLayerId: sel.activeLayerId,
      selectedInstanceId: null,
      navigationStack: [],
      primaryColor: firstColor,
      zoom: nextZoom,
      panX: 0,
      panY: 0,
      selection: null,
      tool: targetAb?.kind === 'composite' ? 'select_instance' : 'pencil',
    });
  },

  selectArtboard: (artboardId, pushBreadcrumb = false) => {
    const { artboards, activeArtboardId, navigationStack, tool } = get();
    const target = artboards.find((a) => a.id === artboardId);
    if (!target) return;

    const currentAb = artboards.find((a) => a.id === activeArtboardId);
    const nextStack =
      pushBreadcrumb && currentAb && currentAb.id !== target.id
        ? [...navigationStack, { artboardId: currentAb.id, name: currentAb.name }]
        : pushBreadcrumb
          ? navigationStack
          : [];

    const sel = syncSelectionForArtboard(target, 0, null);
    const nextZoom =
      target.width <= 24 ? 22 : target.width <= 64 ? 10 : target.width <= 160 ? 5 : 3;

    let nextTool = tool;
    if (target.kind === 'composite' && tool === 'pencil') {
      nextTool = 'select_instance';
    } else if (target.kind === 'sprite' && tool === 'select_instance') {
      nextTool = 'pencil';
    }

    set({
      activeArtboardId: target.id,
      activeFrameIndex: sel.activeFrameIndex,
      activeLayerId: sel.activeLayerId,
      selectedInstanceId: null,
      navigationStack: nextStack,
      zoom: nextZoom,
      panX: 0,
      panY: 0,
      selection: null,
      isPlaying: false,
      tool: nextTool,
    });
  },

  popBreadcrumb: () => {
    const stack = get().navigationStack;
    if (stack.length === 0) return;
    const prev = stack[stack.length - 1];
    set({ navigationStack: stack.slice(0, -1) });
    get().selectArtboard(prev.artboardId, false);
  },

  setActiveFrameIndex: (index) => {
    const { artboards, activeArtboardId, activeLayerId } = get();
    const ab = artboards.find((a) => a.id === activeArtboardId);
    const sel = syncSelectionForArtboard(ab, index, activeLayerId);
    set({
      activeFrameIndex: sel.activeFrameIndex,
      activeLayerId: sel.activeLayerId,
    });
  },

  setActiveLayerId: (layerId) => set({ activeLayerId: layerId }),
  setSelectedInstanceId: (selectedInstanceId) => set({ selectedInstanceId }),
  setTool: (tool) => set({ tool }),
  setBrushSize: (size) => set({ brushSize: Math.max(1, Math.min(16, size)) }),
  setPrimaryColor: (primaryColor) => set({ primaryColor }),
  setSecondaryColor: (secondaryColor) => set({ secondaryColor }),
  swapColors: () =>
    set((s) => ({
      primaryColor: s.secondaryColor,
      secondaryColor: s.primaryColor,
    })),
  setShapeFilled: (shapeFilled) => set({ shapeFilled }),
  setMirrorX: (mirrorX) => set({ mirrorX }),
  setMirrorY: (mirrorY) => set({ mirrorY }),
  setFillTolerance: (fillTolerance) => set({ fillTolerance }),
  setShowGrid: (showGrid) => set({ showGrid }),
  setShowOnionSkin: (showOnionSkin) => set({ showOnionSkin }),
  setZoom: (z) => set({ zoom: Math.max(1, Math.min(64, z)) }),
  setPan: (panX, panY) => set({ panX, panY }),
  setSelection: (selection) => set({ selection }),
  setClipboard: (clipboard) => set({ clipboard }),
  setIsPlaying: (isPlaying) => set({ isPlaying }),
  setLoopMode: (loopMode) => set({ loopMode }),
  setIsStroking: (isStroking) => set({ isStroking }),
  setModal: (modal, open) => {
    if (modal === 'import') set({ showImportModal: open });
    if (modal === 'export') set({ showExportModal: open });
    if (modal === 'project') set({ showProjectModal: open });
    if (modal === 'mcp') set({ showMcpModal: open });
  },

  applyLocalArtboard: (ab) => {
    set((s) => {
      const exists = s.artboards.some((a) => a.id === ab.id);
      const nextArtboards = exists
        ? s.artboards.map((a) => (a.id === ab.id ? ab : a))
        : [...s.artboards, ab];

      const isActive = s.activeArtboardId === ab.id;
      if (!isActive) return { artboards: nextArtboards };

      const sel = syncSelectionForArtboard(
        ab,
        s.activeFrameIndex,
        s.activeLayerId,
      );
      return {
        artboards: nextArtboards,
        activeFrameIndex: sel.activeFrameIndex,
        activeLayerId: sel.activeLayerId,
      };
    });
  },

  handleWsEvent: (ev) => {
    const state = get();
    if (ev.type === 'connected' && ev.payload?.mcpActivity) {
      set({ mcpActivity: ev.payload.mcpActivity });
      return;
    }
    if (ev.type === 'mcp:activity' && ev.payload) {
      set((s) => ({
        mcpActivity: [ev.payload, ...s.mcpActivity].slice(0, 60),
        mcpPulseAt: Date.now(),
      }));
      return;
    }
    if (ev.type === 'project:updated' && ev.payload) {
      const updated = ev.payload as Project;
      api.listProjects().then(({ projects }) => set({ projects })).catch(() => {});
      if (state.currentProject?.id === updated.id) {
        set({ currentProject: updated });
      }
      return;
    }
    if (ev.type === 'project:deleted' && ev.projectId) {
      api
        .listProjects()
        .then(({ projects }) => {
          set({ projects });
          if (state.currentProject?.id === ev.projectId && projects[0]) {
            void get().loadProject(projects[0].id);
          }
        })
        .catch(() => {});
      return;
    }
    if (
      ev.type === 'artboard:updated' &&
      ev.payload &&
      ev.projectId === state.currentProject?.id
    ) {
      if (state.isStroking && ev.artboardId === state.activeArtboardId) {
        return;
      }
      get().applyLocalArtboard(ev.payload as Artboard);
      return;
    }
    if (
      ev.type === 'artboard:deleted' &&
      ev.artboardId &&
      ev.projectId === state.currentProject?.id
    ) {
      set((s) => {
        const remaining = s.artboards.filter((a) => a.id !== ev.artboardId);
        const nextActive =
          s.activeArtboardId === ev.artboardId
            ? (remaining[0]?.id ?? null)
            : s.activeArtboardId;
        const nextAb = remaining.find((a) => a.id === nextActive);
        const sel = syncSelectionForArtboard(nextAb, 0, null);
        return {
          artboards: remaining,
          activeArtboardId: nextActive,
          activeFrameIndex: sel.activeFrameIndex,
          activeLayerId: sel.activeLayerId,
        };
      });
    }
  },

  commitLayerPixels: async (artboardId, frameIndex, layerId, pixels) => {
    const pid = get().currentProject?.id;
    if (!pid) return;
    // Optimistically update local artboard immediately
    set((s) => ({
      artboards: s.artboards.map((ab) => {
        if (ab.id !== artboardId) return ab;
        return {
          ...ab,
          frames: ab.frames.map((f, fi) =>
            fi !== frameIndex
              ? f
              : {
                  ...f,
                  layers: f.layers.map((l) =>
                    l.id === layerId ? { ...l, pixels } : l,
                  ),
                },
          ),
        };
      }),
    }));
    try {
      const { artboard } = await api.setLayerPixels(
        pid,
        artboardId,
        frameIndex,
        layerId,
        pixels,
        true,
      );
      get().applyLocalArtboard(artboard);
    } catch (err) {
      get().addToast((err as Error).message, 'error');
    }
  },

  runDrawOps: async (ops) => {
    const { currentProject, activeArtboardId, activeFrameIndex, activeLayerId } =
      get();
    if (!currentProject || !activeArtboardId) return;
    try {
      const res = await api.drawBatch(currentProject.id, activeArtboardId, {
        frameIndex: activeFrameIndex,
        layerId: activeLayerId ?? undefined,
        ops,
      });
      get().applyLocalArtboard(res.artboard);
    } catch (err) {
      get().addToast((err as Error).message, 'error');
    }
  },

  createArtboard: async (input) => {
    const pid = get().currentProject?.id;
    if (!pid) return;
    try {
      const { artboard } = await api.createArtboard(pid, input);
      get().applyLocalArtboard(artboard);
      get().selectArtboard(artboard.id, false);
      get().addToast(`Created ${artboard.kind} "${artboard.name}"`, 'success');
    } catch (err) {
      get().addToast((err as Error).message, 'error');
    }
  },

  undo: async () => {
    const { currentProject, activeArtboardId } = get();
    if (!currentProject || !activeArtboardId) return;
    try {
      const { artboard } = await api.undo(currentProject.id, activeArtboardId);
      get().applyLocalArtboard(artboard);
    } catch {
      // Nothing to undo
    }
  },

  redo: async () => {
    const { currentProject, activeArtboardId } = get();
    if (!currentProject || !activeArtboardId) return;
    try {
      const { artboard } = await api.redo(currentProject.id, activeArtboardId);
      get().applyLocalArtboard(artboard);
    } catch {
      // Nothing to redo
    }
  },

  placeArtboardInstance: async (sourceArtboardId, x, y) => {
    const { currentProject, activeArtboardId } = get();
    if (!currentProject || !activeArtboardId) return;
    try {
      const { artboard, instance } = await api.placeInstance(
        currentProject.id,
        activeArtboardId,
        { sourceArtboardId, x, y },
      );
      get().applyLocalArtboard(artboard);
      set({ selectedInstanceId: instance.id, tool: 'select_instance' });
      get().addToast(`Placed "${instance.name}"`, 'success');
    } catch (err) {
      get().addToast((err as Error).message, 'error');
    }
  },

  updateInstance: async (instanceId, patch) => {
    const { currentProject, activeArtboardId } = get();
    if (!currentProject || !activeArtboardId) return;
    try {
      const { artboard } = await api.updateInstance(
        currentProject.id,
        activeArtboardId,
        instanceId,
        patch,
      );
      get().applyLocalArtboard(artboard);
    } catch (err) {
      get().addToast((err as Error).message, 'error');
    }
  },

  removeInstance: async (instanceId) => {
    const { currentProject, activeArtboardId, selectedInstanceId } = get();
    if (!currentProject || !activeArtboardId) return;
    try {
      const { artboard } = await api.removeInstance(
        currentProject.id,
        activeArtboardId,
        instanceId,
      );
      get().applyLocalArtboard(artboard);
      if (selectedInstanceId === instanceId) {
        set({ selectedInstanceId: null });
      }
    } catch (err) {
      get().addToast((err as Error).message, 'error');
    }
  },

  updateLayer: async (frameIndex, layerId, patch) => {
    const { currentProject, activeArtboardId } = get();
    if (!currentProject || !activeArtboardId) return;
    try {
      const { artboard } = await api.updateLayer(
        currentProject.id,
        activeArtboardId,
        frameIndex,
        layerId,
        patch,
      );
      get().applyLocalArtboard(artboard);
    } catch (err) {
      get().addToast((err as Error).message, 'error');
    }
  },

  updatePalette: async (palette, preset) => {
    const pid = get().currentProject?.id;
    if (!pid) return;
    try {
      const { project } = await api.setPalette(
        pid,
        preset ? { preset } : { palette },
      );
      set({ currentProject: project });
    } catch (err) {
      get().addToast((err as Error).message, 'error');
    }
  },
}));

export function getActiveArtboard(state: StudioState): Artboard | undefined {
  return state.artboards.find((a) => a.id === state.activeArtboardId);
}

export function clearSelectionPixels(
  ab: Artboard,
  frameIndex: number,
  layerId: string,
  rect: SelectionRect,
): string | null {
  const layer = ab.frames[frameIndex]?.layers.find((l) => l.id === layerId);
  if (!layer || layer.locked) return null;
  const buf = PixelBuffer.fromEncoded(ab.width, ab.height, layer.pixels);
  for (let py = rect.y; py < rect.y + rect.h; py++) {
    for (let px = rect.x; px < rect.x + rect.w; px++) {
      buf.setPixel(px, py, [0, 0, 0, 0]);
    }
  }
  return buf.toEncoded();
}
