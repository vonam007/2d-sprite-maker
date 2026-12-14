import type {
  AnchorPosition,
  AnimationEffectOptions,
  AnimationTag,
  Artboard,
  ArtboardInstance,
  ArtboardKind,
  BgRemovalMode,
  DitherMode,
  DownscaleMode,
  DrawOp,
  Layer,
  PaletteColor,
  Project,
  ProjectBundle,
} from '@sprite-maker/core';

export interface ProjectListItem extends Project {
  artboardCount: number;
}

export interface McpActivityEntry {
  id: string;
  timestamp: number;
  tool: string;
  summary: string;
  projectId?: string;
  artboardId?: string;
  durationMs: number;
  ok: boolean;
}

export interface WsEventMessage {
  type:
    | 'connected'
    | 'project:updated'
    | 'project:deleted'
    | 'artboard:updated'
    | 'artboard:deleted'
    | 'mcp:activity';
  projectId?: string;
  artboardId?: string;
  payload?: any;
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const api = {
  // Projects
  listProjects: () => req<{ projects: ProjectListItem[] }>('/api/projects'),
  getProject: (pid: string) =>
    req<{ project: Project; artboards: Artboard[] }>(`/api/projects/${pid}`),
  createProject: (input: {
    name: string;
    description?: string;
    defaultWidth?: number;
    defaultHeight?: number;
    presetPalette?: string;
  }) => req<{ project: Project }>('/api/projects', { method: 'POST', body: JSON.stringify(input) }),
  updateProject: (pid: string, patch: Partial<Project>) =>
    req<{ project: Project }>(`/api/projects/${pid}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteProject: (pid: string) =>
    req<{ ok: boolean }>(`/api/projects/${pid}`, { method: 'DELETE' }),
  setPalette: (pid: string, body: { palette?: PaletteColor[]; preset?: string }) =>
    req<{ project: Project }>(`/api/projects/${pid}/palette`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  getPresetPalettes: () =>
    req<{ presets: Record<string, string[]> }>('/api/palettes/presets'),
  importProjectBundle: (bundle: ProjectBundle) =>
    req<{ project: Project }>('/api/projects/import-bundle', {
      method: 'POST',
      body: JSON.stringify(bundle),
    }),

  // Artboards
  createArtboard: (
    pid: string,
    input: {
      name: string;
      kind?: ArtboardKind;
      width?: number;
      height?: number;
      folder?: string;
      backgroundColor?: string;
    },
  ) =>
    req<{ artboard: Artboard }>(`/api/projects/${pid}/artboards`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateArtboard: (pid: string, aid: string, patch: Partial<Artboard>) =>
    req<{ artboard: Artboard }>(`/api/projects/${pid}/artboards/${aid}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  resizeArtboard: (
    pid: string,
    aid: string,
    width: number,
    height: number,
    anchor: AnchorPosition,
  ) =>
    req<{ artboard: Artboard }>(`/api/projects/${pid}/artboards/${aid}/resize`, {
      method: 'POST',
      body: JSON.stringify({ width, height, anchor }),
    }),
  duplicateArtboard: (pid: string, aid: string, name?: string) =>
    req<{ artboard: Artboard }>(`/api/projects/${pid}/artboards/${aid}/duplicate`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  deleteArtboard: (pid: string, aid: string) =>
    req<{ ok: boolean }>(`/api/projects/${pid}/artboards/${aid}`, {
      method: 'DELETE',
    }),

  // History
  undo: (pid: string, aid: string) =>
    req<{ artboard: Artboard; history: { canUndo: boolean; canRedo: boolean } }>(
      `/api/projects/${pid}/artboards/${aid}/undo`,
      { method: 'POST' },
    ),
  redo: (pid: string, aid: string) =>
    req<{ artboard: Artboard; history: { canUndo: boolean; canRedo: boolean } }>(
      `/api/projects/${pid}/artboards/${aid}/redo`,
      { method: 'POST' },
    ),

  // Layers & Drawing
  addLayer: (
    pid: string,
    aid: string,
    opts: { frameIndex?: number; name?: string; aboveInstances?: boolean; allFrames?: boolean },
  ) =>
    req<{ artboard: Artboard; layerId: string }>(
      `/api/projects/${pid}/artboards/${aid}/layers`,
      { method: 'POST', body: JSON.stringify(opts) },
    ),
  updateLayer: (
    pid: string,
    aid: string,
    fi: number,
    lid: string,
    patch: Partial<Layer>,
  ) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/frames/${fi}/layers/${lid}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    ),
  setLayerPixels: (
    pid: string,
    aid: string,
    fi: number,
    lid: string,
    pixels: string,
    recordHistory = true,
  ) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/frames/${fi}/layers/${lid}/pixels`,
      { method: 'PUT', body: JSON.stringify({ pixels, recordHistory }) },
    ),
  deleteLayer: (pid: string, aid: string, fi: number, lid: string) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/frames/${fi}/layers/${lid}`,
      { method: 'DELETE' },
    ),
  reorderLayers: (pid: string, aid: string, fi: number, orderIds: string[]) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/frames/${fi}/layers/reorder`,
      { method: 'POST', body: JSON.stringify({ orderIds }) },
    ),
  duplicateLayer: (pid: string, aid: string, fi: number, lid: string) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/frames/${fi}/layers/${lid}/duplicate`,
      { method: 'POST' },
    ),
  mergeLayerDown: (pid: string, aid: string, fi: number, lid: string) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/frames/${fi}/layers/${lid}/merge-down`,
      { method: 'POST' },
    ),
  drawBatch: (
    pid: string,
    aid: string,
    body: {
      frameIndex?: number | 'new';
      layerId?: string;
      layerName?: string;
      ops: DrawOp[];
    },
  ) =>
    req<{ artboard: Artboard; frameIndex: number; layerId: string }>(
      `/api/projects/${pid}/artboards/${aid}/draw-batch`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  // Frames & Animation
  addFrame: (
    pid: string,
    aid: string,
    opts?: { insertAt?: number; durationMs?: number; cloneFromIndex?: number },
  ) =>
    req<{ artboard: Artboard; frameIndex: number }>(
      `/api/projects/${pid}/artboards/${aid}/frames`,
      { method: 'POST', body: JSON.stringify(opts ?? {}) },
    ),
  duplicateFrame: (pid: string, aid: string, fi: number) =>
    req<{ artboard: Artboard; frameIndex: number }>(
      `/api/projects/${pid}/artboards/${aid}/frames/${fi}/duplicate`,
      { method: 'POST' },
    ),
  updateFrame: (
    pid: string,
    aid: string,
    fi: number,
    patch: { name?: string; durationMs?: number },
  ) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/frames/${fi}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    ),
  deleteFrame: (pid: string, aid: string, fi: number) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/frames/${fi}`,
      { method: 'DELETE' },
    ),
  reorderFrames: (pid: string, aid: string, fromIndex: number, toIndex: number) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/frames/reorder`,
      { method: 'POST', body: JSON.stringify({ fromIndex, toIndex }) },
    ),
  setTags: (pid: string, aid: string, tags: AnimationTag[]) =>
    req<{ artboard: Artboard }>(`/api/projects/${pid}/artboards/${aid}/tags`, {
      method: 'PUT',
      body: JSON.stringify({ tags }),
    }),
  generateAnimation: (
    pid: string,
    aid: string,
    body: {
      baseFrameIndex?: number;
      replaceAll?: boolean;
      tagName?: string;
      effect: AnimationEffectOptions;
    },
  ) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/generate-animation`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  // Composite Instances
  placeInstance: (
    pid: string,
    aid: string,
    body: Partial<ArtboardInstance> & { sourceArtboardId: string },
  ) =>
    req<{ artboard: Artboard; instance: ArtboardInstance }>(
      `/api/projects/${pid}/artboards/${aid}/instances`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  updateInstance: (
    pid: string,
    aid: string,
    iid: string,
    patch: Partial<ArtboardInstance>,
  ) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/instances/${iid}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    ),
  removeInstance: (pid: string, aid: string, iid: string) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/instances/${iid}`,
      { method: 'DELETE' },
    ),
  layoutInstances: (
    pid: string,
    aid: string,
    body: {
      mode: 'grid' | 'row' | 'column' | 'tile';
      columns?: number;
      gapX?: number;
      gapY?: number;
      startX?: number;
      startY?: number;
    },
  ) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/instances/layout`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  flattenComposite: (pid: string, aid: string, frameIndex = 0, keepInstances = false) =>
    req<{ artboard: Artboard }>(
      `/api/projects/${pid}/artboards/${aid}/flatten-composite`,
      { method: 'POST', body: JSON.stringify({ frameIndex, keepInstances }) },
    ),

  // Image Import & BG Removal
  previewImageImport: (
    pid: string,
    body: {
      base64?: string;
      url?: string;
      removeBg: BgRemovalMode;
      bgTolerance: number;
      bgColor?: string;
      removeInteriorHoles: boolean;
      defringe: boolean;
      erodeEdges?: number;
      targetWidth?: number;
      targetHeight?: number;
      keepAspect: boolean;
      fit: 'contain' | 'cover' | 'stretch';
      downscaleMode: DownscaleMode;
      maxColors?: number;
      snapToPalette?: boolean;
      customPaletteHexes?: string[];
      dither: DitherMode;
      autoCrop: boolean;
    },
  ) =>
    req<{
      width: number;
      height: number;
      sourceWidth: number;
      sourceHeight: number;
      pixels: string;
      extractedPalette: string[];
      bgRemovedPixels: number;
    }>(`/api/projects/${pid}/import-image/preview`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  commitImageImport: (
    pid: string,
    body: {
      width: number;
      height: number;
      pixels: string;
      targetArtboardId?: string;
      artboardName?: string;
      layerName?: string;
      frameIndex?: number;
    },
  ) =>
    req<{ artboard: Artboard; layerId: string }>(
      `/api/projects/${pid}/import-image/commit`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  removeBackground: (
    pid: string,
    aid: string,
    body: {
      frameIndex?: number;
      layerId?: string;
      allFrames?: boolean;
      mode: Exclude<BgRemovalMode, 'none' | 'ai'>;
      tolerance?: number;
      keyColor?: string;
      seedPoints?: [number, number][];
      contiguous?: boolean;
      removeInteriorHoles?: boolean;
      defringe?: boolean;
      erodeEdges?: number;
    },
  ) =>
    req<{ artboard: Artboard; removedPixels: number; detectedColors: string[] }>(
      `/api/projects/${pid}/artboards/${aid}/remove-background`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  getMcpActivity: () =>
    req<{ activity: McpActivityEntry[] }>('/api/mcp/activity'),

  getRuntime: () =>
    req<{
      dataDir: string;
      port: number;
      baseUrl: string;
      mode: string;
      executablePath: string;
      platform: string;
      arch: string;
      version: string;
      mcpConfig: {
        mcpServers: {
          'sprite-maker': {
            command: string;
            args: string[];
          };
        };
      };
    }>('/api/runtime'),

  openWorkspace: () =>
    req<{ ok: boolean }>('/api/workspace/open', { method: 'POST' }),

  chooseWorkspace: () =>
    req<{ dataDir: string; changed: boolean }>('/api/workspace/choose', {
      method: 'POST',
    }),
};

export function connectWebSocket(
  onMessage: (ev: WsEventMessage) => void,
  onStatus: (connected: boolean) => void,
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    if (closed) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    ws = new WebSocket(url);

    ws.onopen = () => onStatus(true);
    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as WsEventMessage;
        onMessage(parsed);
      } catch {
        // ignore
      }
    };
    ws.onclose = () => {
      onStatus(false);
      if (!closed) {
        retryTimer = setTimeout(connect, 1500);
      }
    };
    ws.onerror = () => {
      ws?.close();
    };
  };

  connect();
  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    ws?.close();
  };
}
