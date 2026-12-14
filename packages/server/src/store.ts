import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  compositeArtboardFrame,
  executeDrawBatch,
  generateAnimationFrames,
  getPresetPalette,
  PixelBuffer,
  PRESET_PALETTES,
  removeBackgroundRGBA,
  wouldCreateCycle,
  type AnchorPosition,
  type AnimationEffectOptions,
  type AnimationTag,
  type Artboard,
  type ArtboardInstance,
  type ArtboardKind,
  type BgRemovalOptions,
  type DrawOp,
  type Frame,
  type Layer,
  type PaletteColor,
  type Project,
  type ProjectBundle,
} from '@sprite-maker/core';
import { nanoid } from 'nanoid';

export interface StoreEvent {
  type:
    | 'project:updated'
    | 'project:deleted'
    | 'artboard:updated'
    | 'artboard:deleted'
    | 'mcp:activity';
  projectId?: string;
  artboardId?: string;
  payload?: unknown;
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

function cloneArtboard(ab: Artboard): Artboard {
  return structuredClone(ab);
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${nanoid(6)}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
}

export class ProjectStore extends EventEmitter {
  readonly dataDir: string;
  readonly projectsDir: string;
  readonly exportsDir: string;
  private readonly seedDemo: boolean;
  private projects = new Map<string, Project>();
  private artboards = new Map<string, Map<string, Artboard>>();
  private history = new Map<
    string,
    { undo: Artboard[]; redo: Artboard[] }
  >();
  private mcpActivity: McpActivityEntry[] = [];
  private initPromise: Promise<void> | null = null;

  constructor(dataDir: string, opts: { seedDemo?: boolean } = {}) {
    super();
    this.dataDir = path.resolve(dataDir);
    this.projectsDir = path.join(this.dataDir, 'projects');
    this.exportsDir = path.join(this.dataDir, 'exports');
    this.seedDemo = opts.seedDemo !== false;
  }

  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this._loadAll();
    return this.initPromise;
  }

  private async _loadAll(): Promise<void> {
    await fs.mkdir(this.projectsDir, { recursive: true });
    await fs.mkdir(this.exportsDir, { recursive: true });

    const entries = await fs.readdir(this.projectsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const projDir = path.join(this.projectsDir, entry.name);
      const projFile = path.join(projDir, 'project.json');
      try {
        const raw = await fs.readFile(projFile, 'utf8');
        const project = JSON.parse(raw) as Project;
        this.projects.set(project.id, project);

        const abMap = new Map<string, Artboard>();
        const abDir = path.join(projDir, 'artboards');
        try {
          const abFiles = await fs.readdir(abDir, { withFileTypes: true });
          for (const abFile of abFiles) {
            if (!abFile.isFile() || !abFile.name.endsWith('.json')) continue;
            try {
              const abRaw = await fs.readFile(path.join(abDir, abFile.name), 'utf8');
              const ab = JSON.parse(abRaw) as Artboard;
              abMap.set(ab.id, ab);
            } catch (err) {
              console.error(`Failed loading artboard ${abFile.name}:`, err);
            }
          }
        } catch {
          // No artboards directory yet
        }
        this.artboards.set(project.id, abMap);
      } catch (err) {
        console.error(`Failed loading project ${entry.name}:`, err);
      }
    }

    if (this.projects.size === 0 && this.seedDemo) {
      await this.seedStarterProject();
    }
  }

  private emitEvent(ev: StoreEvent): void {
    this.emit('event', ev);
  }

  recordMcpActivity(entry: Omit<McpActivityEntry, 'id' | 'timestamp'>): McpActivityEntry {
    const full: McpActivityEntry = {
      id: nanoid(8),
      timestamp: Date.now(),
      ...entry,
    };
    this.mcpActivity.unshift(full);
    if (this.mcpActivity.length > 60) {
      this.mcpActivity.length = 60;
    }
    this.emitEvent({
      type: 'mcp:activity',
      projectId: entry.projectId,
      artboardId: entry.artboardId,
      payload: full,
    });
    return full;
  }

  getMcpActivity(): McpActivityEntry[] {
    return [...this.mcpActivity];
  }

  private projectFilePath(projectId: string): string {
    return path.join(this.projectsDir, projectId, 'project.json');
  }

  private artboardFilePath(projectId: string, artboardId: string): string {
    return path.join(this.projectsDir, projectId, 'artboards', `${artboardId}.json`);
  }

  private async saveProject(project: Project): Promise<void> {
    project.updatedAt = Date.now();
    this.projects.set(project.id, project);
    await atomicWriteJson(this.projectFilePath(project.id), project);
    this.emitEvent({ type: 'project:updated', projectId: project.id, payload: project });
  }

  private async saveArtboard(artboard: Artboard): Promise<void> {
    artboard.updatedAt = Date.now();
    let abMap = this.artboards.get(artboard.projectId);
    if (!abMap) {
      abMap = new Map();
      this.artboards.set(artboard.projectId, abMap);
    }
    abMap.set(artboard.id, artboard);
    await atomicWriteJson(
      this.artboardFilePath(artboard.projectId, artboard.id),
      artboard,
    );
    this.emitEvent({
      type: 'artboard:updated',
      projectId: artboard.projectId,
      artboardId: artboard.id,
      payload: artboard,
    });
  }

  private pushHistory(artboard: Artboard): void {
    let entry = this.history.get(artboard.id);
    if (!entry) {
      entry = { undo: [], redo: [] };
      this.history.set(artboard.id, entry);
    }
    entry.undo.push(cloneArtboard(artboard));
    if (entry.undo.length > 50) entry.undo.shift();
    entry.redo = [];
  }

  async undo(projectId: string, artboardId: string): Promise<Artboard> {
    const current = this.requireArtboard(projectId, artboardId);
    const entry = this.history.get(artboardId);
    if (!entry || entry.undo.length === 0) {
      throw new Error('Nothing to undo');
    }
    entry.redo.push(cloneArtboard(current));
    const prev = entry.undo.pop()!;
    await this.saveArtboard(prev);
    return prev;
  }

  async redo(projectId: string, artboardId: string): Promise<Artboard> {
    const current = this.requireArtboard(projectId, artboardId);
    const entry = this.history.get(artboardId);
    if (!entry || entry.redo.length === 0) {
      throw new Error('Nothing to redo');
    }
    entry.undo.push(cloneArtboard(current));
    const next = entry.redo.pop()!;
    await this.saveArtboard(next);
    return next;
  }

  getHistoryState(artboardId: string): { canUndo: boolean; canRedo: boolean } {
    const entry = this.history.get(artboardId);
    return {
      canUndo: Boolean(entry && entry.undo.length > 0),
      canRedo: Boolean(entry && entry.redo.length > 0),
    };
  }

  // ---- Projects ----

  listProjects(): Array<Project & { artboardCount: number }> {
    return Array.from(this.projects.values())
      .map((p) => ({
        ...p,
        artboardCount: this.artboards.get(p.id)?.size ?? 0,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  requireProject(projectId: string): Project {
    const p = this.projects.get(projectId);
    if (!p) throw new Error(`Project not found: ${projectId}`);
    return p;
  }

  async createProject(input: {
    name: string;
    description?: string;
    defaultWidth?: number;
    defaultHeight?: number;
    presetPalette?: string;
    palette?: PaletteColor[];
    gridSize?: number;
  }): Promise<Project> {
    const now = Date.now();
    const id = nanoid(10);
    const palette =
      input.palette ??
      (input.presetPalette ? getPresetPalette(input.presetPalette) : null) ??
      getPresetPalette('sweetie16')!;

    const project: Project = {
      id,
      name: input.name.trim() || 'Untitled Project',
      description: input.description,
      palette,
      defaultWidth: Math.max(1, Math.min(1024, input.defaultWidth ?? 32)),
      defaultHeight: Math.max(1, Math.min(1024, input.defaultHeight ?? 32)),
      gridSize: Math.max(1, Math.min(64, input.gridSize ?? 1)),
      artboardOrder: [],
      createdAt: now,
      updatedAt: now,
    };

    this.artboards.set(id, new Map());
    await this.saveProject(project);
    return project;
  }

  async updateProject(
    projectId: string,
    patch: Partial<
      Pick<Project, 'name' | 'description' | 'defaultWidth' | 'defaultHeight' | 'gridSize' | 'artboardOrder'>
    >,
  ): Promise<Project> {
    const project = this.requireProject(projectId);
    Object.assign(project, patch);
    await this.saveProject(project);
    return project;
  }

  async deleteProject(projectId: string): Promise<void> {
    this.requireProject(projectId);
    this.projects.delete(projectId);
    const abMap = this.artboards.get(projectId);
    if (abMap) {
      for (const abId of abMap.keys()) this.history.delete(abId);
    }
    this.artboards.delete(projectId);
    await fs.rm(path.join(this.projectsDir, projectId), {
      recursive: true,
      force: true,
    });
    this.emitEvent({ type: 'project:deleted', projectId });
  }

  async setProjectPalette(
    projectId: string,
    palette: PaletteColor[],
  ): Promise<Project> {
    const project = this.requireProject(projectId);
    project.palette = palette;
    await this.saveProject(project);
    return project;
  }

  async applyPresetPalette(
    projectId: string,
    presetName: string,
  ): Promise<Project> {
    const preset = getPresetPalette(presetName);
    if (!preset) {
      throw new Error(
        `Unknown preset palette '${presetName}'. Available: ${Object.keys(PRESET_PALETTES).join(', ')}`,
      );
    }
    return this.setProjectPalette(projectId, preset);
  }

  exportProjectBundle(projectId: string): ProjectBundle {
    const project = structuredClone(this.requireProject(projectId));
    const artboards = this.listArtboards(projectId).map(cloneArtboard);
    return { version: 1, project, artboards };
  }

  async importProjectBundle(bundle: ProjectBundle): Promise<Project> {
    if (!bundle || bundle.version !== 1 || !bundle.project) {
      throw new Error('Invalid project bundle');
    }
    const now = Date.now();
    const newProjId = nanoid(10);
    const idMap = new Map<string, string>();
    for (const ab of bundle.artboards) {
      idMap.set(ab.id, nanoid(10));
    }

    const project: Project = {
      ...bundle.project,
      id: newProjId,
      name: `${bundle.project.name} (Imported)`,
      artboardOrder: bundle.artboards.map((a) => idMap.get(a.id)!),
      createdAt: now,
      updatedAt: now,
    };

    const abMap = new Map<string, Artboard>();
    this.artboards.set(newProjId, abMap);
    await this.saveProject(project);

    for (const ab of bundle.artboards) {
      const mappedId = idMap.get(ab.id)!;
      const cloned: Artboard = {
        ...cloneArtboard(ab),
        id: mappedId,
        projectId: newProjId,
        instances: ab.instances.map((inst) => ({
          ...inst,
          id: nanoid(8),
          sourceArtboardId: idMap.get(inst.sourceArtboardId) ?? inst.sourceArtboardId,
        })),
        createdAt: now,
        updatedAt: now,
      };
      await this.saveArtboard(cloned);
    }

    return project;
  }

  // ---- Artboards ----

  getArtboardMap(projectId: string): Map<string, Artboard> {
    return this.artboards.get(projectId) ?? new Map();
  }

  listArtboards(projectId: string): Artboard[] {
    const project = this.requireProject(projectId);
    const abMap = this.getArtboardMap(projectId);
    const ordered: Artboard[] = [];
    const seen = new Set<string>();
    for (const id of project.artboardOrder) {
      const ab = abMap.get(id);
      if (ab) {
        ordered.push(ab);
        seen.add(id);
      }
    }
    for (const ab of abMap.values()) {
      if (!seen.has(ab.id)) ordered.push(ab);
    }
    return ordered;
  }

  requireArtboard(projectId: string, artboardId: string): Artboard {
    this.requireProject(projectId);
    const ab = this.getArtboardMap(projectId).get(artboardId);
    if (!ab) throw new Error(`Artboard not found: ${artboardId}`);
    return ab;
  }

  resolveArtboard(projectId: string, idOrName: string): Artboard {
    const map = this.getArtboardMap(projectId);
    const direct = map.get(idOrName);
    if (direct) return direct;
    const lower = idOrName.trim().toLowerCase();
    for (const ab of map.values()) {
      if (ab.name.toLowerCase() === lower) return ab;
    }
    throw new Error(`Artboard not found: ${idOrName}`);
  }

  async createArtboard(
    projectId: string,
    input: {
      name: string;
      kind?: ArtboardKind;
      width?: number;
      height?: number;
      folder?: string;
      backgroundColor?: string;
      initialLayerName?: string;
    },
  ): Promise<Artboard> {
    const project = this.requireProject(projectId);
    const now = Date.now();
    const id = nanoid(10);
    const kind: ArtboardKind = input.kind ?? 'sprite';
    const defaultW = kind === 'composite' ? Math.max(128, project.defaultWidth * 4) : project.defaultWidth;
    const defaultH = kind === 'composite' ? Math.max(128, project.defaultHeight * 4) : project.defaultHeight;
    const width = Math.max(1, Math.min(2048, Math.round(input.width ?? defaultW)));
    const height = Math.max(1, Math.min(2048, Math.round(input.height ?? defaultH)));

    const artboard: Artboard = {
      id,
      projectId,
      name: input.name.trim() || (kind === 'composite' ? 'Scene' : 'Sprite'),
      kind,
      width,
      height,
      folder: input.folder,
      backgroundColor: input.backgroundColor,
      frames: [
        {
          id: nanoid(8),
          name: 'Frame 1',
          durationMs: 120,
          layers: [
            {
              id: nanoid(8),
              name:
                input.initialLayerName ??
                (kind === 'composite' ? 'Background' : 'Layer 1'),
              visible: true,
              locked: false,
              opacity: 1,
              aboveInstances: false,
              pixels: '',
            },
          ],
        },
      ],
      tags: [],
      instances: [],
      createdAt: now,
      updatedAt: now,
    };

    project.artboardOrder.push(id);
    await this.saveArtboard(artboard);
    await this.saveProject(project);
    return artboard;
  }

  async updateArtboard(
    projectId: string,
    artboardId: string,
    patch: Partial<Pick<Artboard, 'name' | 'folder' | 'backgroundColor' | 'kind'>>,
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    this.pushHistory(ab);
    Object.assign(ab, patch);
    await this.saveArtboard(ab);
    return ab;
  }

  async resizeArtboard(
    projectId: string,
    artboardId: string,
    newWidth: number,
    newHeight: number,
    anchor: AnchorPosition = 'top-left',
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    const w = Math.max(1, Math.min(2048, Math.round(newWidth)));
    const h = Math.max(1, Math.min(2048, Math.round(newHeight)));
    if (w === ab.width && h === ab.height) return ab;

    this.pushHistory(ab);

    const dx =
      anchor.includes('left')
        ? 0
        : anchor.includes('right')
          ? w - ab.width
          : Math.floor((w - ab.width) / 2);
    const dy =
      anchor.startsWith('top')
        ? 0
        : anchor.startsWith('bottom')
          ? h - ab.height
          : Math.floor((h - ab.height) / 2);

    for (const frame of ab.frames) {
      for (const layer of frame.layers) {
        if (!layer.pixels) continue;
        const oldBuf = PixelBuffer.fromEncoded(ab.width, ab.height, layer.pixels);
        const newBuf = PixelBuffer.create(w, h);
        newBuf.blit(oldBuf, dx, dy, { blend: false });
        layer.pixels = newBuf.toEncoded();
      }
    }

    for (const inst of ab.instances) {
      inst.x += dx;
      inst.y += dy;
    }

    ab.width = w;
    ab.height = h;
    await this.saveArtboard(ab);
    return ab;
  }

  async duplicateArtboard(
    projectId: string,
    artboardId: string,
    newName?: string,
  ): Promise<Artboard> {
    const project = this.requireProject(projectId);
    const src = this.requireArtboard(projectId, artboardId);
    const now = Date.now();
    const copy = cloneArtboard(src);
    copy.id = nanoid(10);
    copy.name = newName ?? `${src.name} Copy`;
    copy.createdAt = now;
    copy.updatedAt = now;
    for (const f of copy.frames) {
      f.id = nanoid(8);
      for (const l of f.layers) l.id = nanoid(8);
    }
    for (const inst of copy.instances) inst.id = nanoid(8);

    project.artboardOrder.push(copy.id);
    await this.saveArtboard(copy);
    await this.saveProject(project);
    return copy;
  }

  async deleteArtboard(projectId: string, artboardId: string): Promise<void> {
    const project = this.requireProject(projectId);
    this.requireArtboard(projectId, artboardId);

    const abMap = this.getArtboardMap(projectId);
    abMap.delete(artboardId);
    this.history.delete(artboardId);
    project.artboardOrder = project.artboardOrder.filter((id) => id !== artboardId);

    // Clean stale references on composite artboards
    for (const other of abMap.values()) {
      const before = other.instances.length;
      other.instances = other.instances.filter(
        (inst) => inst.sourceArtboardId !== artboardId,
      );
      if (other.instances.length !== before) {
        await this.saveArtboard(other);
      }
    }

    await fs.rm(this.artboardFilePath(projectId, artboardId), { force: true });
    await this.saveProject(project);
    this.emitEvent({ type: 'artboard:deleted', projectId, artboardId });
  }

  // ---- Frames & Layers ----

  private ensureFrame(ab: Artboard, frameIndex = 0): Frame {
    if (ab.frames.length === 0) {
      throw new Error('Artboard has no frames');
    }
    const idx = Math.max(0, Math.min(ab.frames.length - 1, frameIndex));
    return ab.frames[idx];
  }

  private resolveLayer(
    frame: Frame,
    layerRef?: { layerId?: string; layerName?: string; createIfMissing?: boolean },
  ): Layer {
    if (layerRef?.layerId) {
      const found = frame.layers.find((l) => l.id === layerRef.layerId);
      if (found) return found;
    }
    if (layerRef?.layerName) {
      const lower = layerRef.layerName.trim().toLowerCase();
      const found = frame.layers.find((l) => l.name.toLowerCase() === lower);
      if (found) return found;
      if (layerRef.createIfMissing) {
        const created: Layer = {
          id: nanoid(8),
          name: layerRef.layerName.trim(),
          visible: true,
          locked: false,
          opacity: 1,
          aboveInstances: false,
          pixels: '',
        };
        frame.layers.push(created);
        return created;
      }
    }
    if (frame.layers.length === 0) {
      const created: Layer = {
        id: nanoid(8),
        name: 'Layer 1',
        visible: true,
        locked: false,
        opacity: 1,
        aboveInstances: false,
        pixels: '',
      };
      frame.layers.push(created);
      return created;
    }
    return frame.layers[0];
  }

  async addLayer(
    projectId: string,
    artboardId: string,
    opts: {
      frameIndex?: number;
      name?: string;
      aboveInstances?: boolean;
      allFrames?: boolean;
    } = {},
  ): Promise<{ artboard: Artboard; layerId: string }> {
    const ab = this.requireArtboard(projectId, artboardId);
    this.pushHistory(ab);
    const layerName =
      opts.name?.trim() || `Layer ${(ab.frames[0]?.layers.length ?? 0) + 1}`;
    let createdId = '';

    if (opts.allFrames) {
      for (let i = 0; i < ab.frames.length; i++) {
        const layer: Layer = {
          id: nanoid(8),
          name: layerName,
          visible: true,
          locked: false,
          opacity: 1,
          aboveInstances: Boolean(opts.aboveInstances),
          pixels: '',
        };
        ab.frames[i].layers.push(layer);
        if (i === (opts.frameIndex ?? 0)) createdId = layer.id;
      }
      if (!createdId && ab.frames[0]?.layers.length) {
        createdId = ab.frames[0].layers[ab.frames[0].layers.length - 1].id;
      }
    } else {
      const frame = this.ensureFrame(ab, opts.frameIndex ?? 0);
      const layer: Layer = {
        id: nanoid(8),
        name: layerName,
        visible: true,
        locked: false,
        opacity: 1,
        aboveInstances: Boolean(opts.aboveInstances),
        pixels: '',
      };
      frame.layers.push(layer);
      createdId = layer.id;
    }

    await this.saveArtboard(ab);
    return { artboard: ab, layerId: createdId };
  }

  async updateLayer(
    projectId: string,
    artboardId: string,
    frameIndex: number,
    layerId: string,
    patch: Partial<
      Pick<Layer, 'name' | 'visible' | 'locked' | 'opacity' | 'aboveInstances'>
    >,
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    const frame = this.ensureFrame(ab, frameIndex);
    const layer = frame.layers.find((l) => l.id === layerId);
    if (!layer) throw new Error(`Layer not found: ${layerId}`);
    this.pushHistory(ab);
    Object.assign(layer, patch);
    await this.saveArtboard(ab);
    return ab;
  }

  async setLayerPixels(
    projectId: string,
    artboardId: string,
    frameIndex: number,
    layerId: string,
    pixels: string,
    opts: { recordHistory?: boolean } = {},
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    const frame = this.ensureFrame(ab, frameIndex);
    const layer = frame.layers.find((l) => l.id === layerId);
    if (!layer) throw new Error(`Layer not found: ${layerId}`);
    if (layer.locked) throw new Error(`Layer '${layer.name}' is locked`);
    if (opts.recordHistory !== false) this.pushHistory(ab);
    layer.pixels = pixels;
    await this.saveArtboard(ab);
    return ab;
  }

  async deleteLayer(
    projectId: string,
    artboardId: string,
    frameIndex: number,
    layerId: string,
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    const frame = this.ensureFrame(ab, frameIndex);
    if (frame.layers.length <= 1) {
      throw new Error('Cannot delete the only layer in a frame');
    }
    this.pushHistory(ab);
    frame.layers = frame.layers.filter((l) => l.id !== layerId);
    await this.saveArtboard(ab);
    return ab;
  }

  async reorderLayers(
    projectId: string,
    artboardId: string,
    frameIndex: number,
    orderIds: string[],
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    const frame = this.ensureFrame(ab, frameIndex);
    this.pushHistory(ab);
    const map = new Map(frame.layers.map((l) => [l.id, l]));
    const next: Layer[] = [];
    for (const id of orderIds) {
      const found = map.get(id);
      if (found) {
        next.push(found);
        map.delete(id);
      }
    }
    for (const rest of map.values()) next.push(rest);
    frame.layers = next;
    await this.saveArtboard(ab);
    return ab;
  }

  async duplicateLayer(
    projectId: string,
    artboardId: string,
    frameIndex: number,
    layerId: string,
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    const frame = this.ensureFrame(ab, frameIndex);
    const idx = frame.layers.findIndex((l) => l.id === layerId);
    if (idx < 0) throw new Error(`Layer not found: ${layerId}`);
    this.pushHistory(ab);
    const src = frame.layers[idx];
    const copy: Layer = {
      ...src,
      id: nanoid(8),
      name: `${src.name} Copy`,
    };
    frame.layers.splice(idx + 1, 0, copy);
    await this.saveArtboard(ab);
    return ab;
  }

  async mergeLayerDown(
    projectId: string,
    artboardId: string,
    frameIndex: number,
    layerId: string,
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    const frame = this.ensureFrame(ab, frameIndex);
    const idx = frame.layers.findIndex((l) => l.id === layerId);
    if (idx <= 0) throw new Error('No lower layer to merge into');
    this.pushHistory(ab);

    const upper = frame.layers[idx];
    const lower = frame.layers[idx - 1];
    const lowerBuf = PixelBuffer.fromEncoded(ab.width, ab.height, lower.pixels);
    const upperBuf = PixelBuffer.fromEncoded(ab.width, ab.height, upper.pixels);
    lowerBuf.blit(upperBuf, 0, 0, { opacity: upper.opacity, blend: true });
    lower.pixels = lowerBuf.toEncoded();
    frame.layers.splice(idx, 1);
    await this.saveArtboard(ab);
    return ab;
  }

  async flattenArtboardFrame(
    projectId: string,
    artboardId: string,
    frameIndex = 0,
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    const frame = this.ensureFrame(ab, frameIndex);
    this.pushHistory(ab);
    const flat = PixelBuffer.create(ab.width, ab.height);
    for (const layer of frame.layers) {
      if (!layer.visible || layer.opacity <= 0 || !layer.pixels) continue;
      const lb = PixelBuffer.fromEncoded(ab.width, ab.height, layer.pixels);
      flat.blit(lb, 0, 0, { opacity: layer.opacity, blend: true });
    }
    frame.layers = [
      {
        id: nanoid(8),
        name: 'Flattened',
        visible: true,
        locked: false,
        opacity: 1,
        aboveInstances: false,
        pixels: flat.toEncoded(),
      },
    ];
    await this.saveArtboard(ab);
    return ab;
  }

  // ---- Frames & Animations ----

  async addFrame(
    projectId: string,
    artboardId: string,
    opts: {
      insertAt?: number;
      durationMs?: number;
      name?: string;
      cloneFromIndex?: number;
    } = {},
  ): Promise<{ artboard: Artboard; frameIndex: number }> {
    const ab = this.requireArtboard(projectId, artboardId);
    this.pushHistory(ab);

    let newLayers: Layer[];
    if (opts.cloneFromIndex !== undefined && ab.frames[opts.cloneFromIndex]) {
      newLayers = ab.frames[opts.cloneFromIndex].layers.map((l) => ({
        ...l,
        id: nanoid(8),
      }));
    } else {
      const templateLayers = ab.frames[0]?.layers ?? [
        {
          id: nanoid(8),
          name: 'Layer 1',
          visible: true,
          locked: false,
          opacity: 1,
          aboveInstances: false,
          pixels: '',
        },
      ];
      newLayers = templateLayers.map((l) => ({
        ...l,
        id: nanoid(8),
        pixels: '',
      }));
    }

    const frame: Frame = {
      id: nanoid(8),
      name: opts.name ?? `Frame ${ab.frames.length + 1}`,
      durationMs: Math.max(20, opts.durationMs ?? 120),
      layers: newLayers,
    };

    const idx =
      opts.insertAt !== undefined
        ? Math.max(0, Math.min(ab.frames.length, opts.insertAt))
        : ab.frames.length;
    ab.frames.splice(idx, 0, frame);
    await this.saveArtboard(ab);
    return { artboard: ab, frameIndex: idx };
  }

  async duplicateFrame(
    projectId: string,
    artboardId: string,
    frameIndex: number,
  ): Promise<{ artboard: Artboard; frameIndex: number }> {
    return this.addFrame(projectId, artboardId, {
      insertAt: frameIndex + 1,
      cloneFromIndex: frameIndex,
      durationMs: this.requireArtboard(projectId, artboardId).frames[frameIndex]?.durationMs,
    });
  }

  async deleteFrame(
    projectId: string,
    artboardId: string,
    frameIndex: number,
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    if (ab.frames.length <= 1) {
      throw new Error('Cannot delete the only frame');
    }
    if (frameIndex < 0 || frameIndex >= ab.frames.length) {
      throw new Error(`Frame index out of range: ${frameIndex}`);
    }
    this.pushHistory(ab);
    ab.frames.splice(frameIndex, 1);
    // Clamp animation tags
    ab.tags = ab.tags
      .map((t) => ({
        ...t,
        fromFrame: Math.min(t.fromFrame, ab.frames.length - 1),
        toFrame: Math.min(t.toFrame, ab.frames.length - 1),
      }))
      .filter((t) => t.fromFrame <= t.toFrame);
    await this.saveArtboard(ab);
    return ab;
  }

  async updateFrame(
    projectId: string,
    artboardId: string,
    frameIndex: number,
    patch: Partial<Pick<Frame, 'name' | 'durationMs'>>,
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    const frame = this.ensureFrame(ab, frameIndex);
    this.pushHistory(ab);
    if (patch.name !== undefined) frame.name = patch.name;
    if (patch.durationMs !== undefined) {
      frame.durationMs = Math.max(20, Math.round(patch.durationMs));
    }
    await this.saveArtboard(ab);
    return ab;
  }

  async reorderFrames(
    projectId: string,
    artboardId: string,
    fromIndex: number,
    toIndex: number,
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    if (
      fromIndex < 0 ||
      fromIndex >= ab.frames.length ||
      toIndex < 0 ||
      toIndex >= ab.frames.length
    ) {
      throw new Error('Frame index out of range');
    }
    this.pushHistory(ab);
    const [moved] = ab.frames.splice(fromIndex, 1);
    ab.frames.splice(toIndex, 0, moved);
    await this.saveArtboard(ab);
    return ab;
  }

  async setAnimationTags(
    projectId: string,
    artboardId: string,
    tags: AnimationTag[],
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    this.pushHistory(ab);
    ab.tags = tags;
    await this.saveArtboard(ab);
    return ab;
  }

  async generateAnimation(
    projectId: string,
    artboardId: string,
    opts: {
      baseFrameIndex?: number;
      replaceAll?: boolean;
      tagName?: string;
      effect: AnimationEffectOptions;
    },
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, artboardId);
    const baseFrame = this.ensureFrame(ab, opts.baseFrameIndex ?? 0);
    this.pushHistory(ab);

    const generated = generateAnimationFrames(
      baseFrame,
      ab.width,
      ab.height,
      opts.effect,
      () => nanoid(8),
    );

    let startIdx = 0;
    if (opts.replaceAll) {
      ab.frames = generated;
      startIdx = 0;
    } else {
      startIdx = ab.frames.length;
      ab.frames.push(...generated);
    }

    if (opts.tagName) {
      ab.tags.push({
        id: nanoid(8),
        name: opts.tagName,
        fromFrame: startIdx,
        toFrame: startIdx + generated.length - 1,
        direction: 'forward',
      });
    }

    await this.saveArtboard(ab);
    return ab;
  }

  // ---- Drawing & Background Removal ----

  async drawBatch(
    projectId: string,
    artboardId: string,
    opts: {
      frameIndex?: number | 'new';
      layerId?: string;
      layerName?: string;
      createLayerIfMissing?: boolean;
      palette?: Record<string, string>;
      ops: DrawOp[];
    },
  ): Promise<{
    artboard: Artboard;
    frameIndex: number;
    layerId: string;
    opsExecuted: number;
    changedPixels: number;
    bbox: { x: number; y: number; w: number; h: number } | null;
  }> {
    const project = this.requireProject(projectId);
    const ab = this.requireArtboard(projectId, artboardId);
    this.pushHistory(ab);

    let targetFrameIndex = 0;
    if (opts.frameIndex === 'new') {
      const templateLayers = (ab.frames[0]?.layers ?? []).map((l) => ({
        ...l,
        id: nanoid(8),
        pixels: '',
      }));
      const newFrame: Frame = {
        id: nanoid(8),
        name: `Frame ${ab.frames.length + 1}`,
        durationMs: ab.frames[0]?.durationMs ?? 120,
        layers:
          templateLayers.length > 0
            ? templateLayers
            : [
                {
                  id: nanoid(8),
                  name: 'Layer 1',
                  visible: true,
                  locked: false,
                  opacity: 1,
                  pixels: '',
                },
              ],
      };
      ab.frames.push(newFrame);
      targetFrameIndex = ab.frames.length - 1;
    } else {
      targetFrameIndex = Math.max(
        0,
        Math.min(ab.frames.length - 1, opts.frameIndex ?? 0),
      );
    }

    const frame = this.ensureFrame(ab, targetFrameIndex);
    const layer = this.resolveLayer(frame, {
      layerId: opts.layerId,
      layerName: opts.layerName,
      createIfMissing: opts.createLayerIfMissing ?? true,
    });
    if (layer.locked) throw new Error(`Layer '${layer.name}' is locked`);

    const projectLegend: Record<string, string> = {};
    for (const c of project.palette) {
      if (c.key) projectLegend[c.key] = c.hex;
    }
    const mergedLegend = { ...projectLegend, ...opts.palette };

    const buf = PixelBuffer.fromEncoded(ab.width, ab.height, layer.pixels);
    const abMap = this.getArtboardMap(projectId);
    const res = executeDrawBatch(buf, opts.ops, {
      legend: mergedLegend,
      resolveBuffer: (srcAbId, srcFrameIdx, srcLayerId) => {
        const srcAb = srcAbId ? abMap.get(srcAbId) : ab;
        if (!srcAb) return null;
        if (srcLayerId) {
          const sf = srcAb.frames[srcFrameIdx ?? 0];
          const sl = sf?.layers.find((l) => l.id === srcLayerId);
          return sl ? PixelBuffer.fromEncoded(srcAb.width, srcAb.height, sl.pixels) : null;
        }
        return compositeArtboardFrame(srcAb, srcFrameIdx ?? 0, (id) => abMap.get(id));
      },
    });

    layer.pixels = buf.toEncoded();
    await this.saveArtboard(ab);

    return {
      artboard: ab,
      frameIndex: targetFrameIndex,
      layerId: layer.id,
      ...res,
    };
  }

  async batchFramesDraw(
    projectId: string,
    artboardId: string,
    opts: {
      palette?: Record<string, string>;
      frames: Array<{
        frameIndex?: number;
        cloneFrom?: number;
        durationMs?: number;
        layerId?: string;
        layerName?: string;
        ops: DrawOp[];
      }>;
    },
  ): Promise<{ artboard: Artboard; totalChangedPixels: number }> {
    const project = this.requireProject(projectId);
    const ab = this.requireArtboard(projectId, artboardId);
    this.pushHistory(ab);

    const projectLegend: Record<string, string> = {};
    for (const c of project.palette) {
      if (c.key) projectLegend[c.key] = c.hex;
    }
    const mergedLegend = { ...projectLegend, ...opts.palette };
    const abMap = this.getArtboardMap(projectId);

    let totalChangedPixels = 0;

    for (const spec of opts.frames) {
      let idx = spec.frameIndex ?? ab.frames.length;
      while (idx >= ab.frames.length) {
        const srcFrame =
          spec.cloneFrom !== undefined && ab.frames[spec.cloneFrom]
            ? ab.frames[spec.cloneFrom]
            : ab.frames[0];
        const clonedLayers: Layer[] = (srcFrame?.layers ?? []).map((l) => ({
          ...l,
          id: nanoid(8),
          pixels: spec.cloneFrom !== undefined ? l.pixels : '',
        }));
        ab.frames.push({
          id: nanoid(8),
          name: `Frame ${ab.frames.length + 1}`,
          durationMs: spec.durationMs ?? srcFrame?.durationMs ?? 120,
          layers: clonedLayers,
        });
      }

      const frame = ab.frames[idx];
      if (spec.durationMs !== undefined) {
        frame.durationMs = Math.max(20, Math.round(spec.durationMs));
      }
      if (spec.cloneFrom !== undefined && spec.frameIndex !== undefined && spec.frameIndex < ab.frames.length) {
        const src = ab.frames[spec.cloneFrom];
        if (src && spec.cloneFrom !== idx) {
          frame.layers = src.layers.map((l) => ({ ...l, id: nanoid(8) }));
        }
      }

      const layer = this.resolveLayer(frame, {
        layerId: spec.layerId,
        layerName: spec.layerName,
        createIfMissing: true,
      });
      if (layer.locked) throw new Error(`Layer '${layer.name}' is locked`);

      const buf = PixelBuffer.fromEncoded(ab.width, ab.height, layer.pixels);
      const res = executeDrawBatch(buf, spec.ops, {
        legend: mergedLegend,
        resolveBuffer: (srcAbId, srcFrameIdx, srcLayerId) => {
          const srcAb = srcAbId ? abMap.get(srcAbId) : ab;
          if (!srcAb) return null;
          if (srcLayerId) {
            const sf = srcAb.frames[srcFrameIdx ?? 0];
            const sl = sf?.layers.find((l) => l.id === srcLayerId);
            return sl ? PixelBuffer.fromEncoded(srcAb.width, srcAb.height, sl.pixels) : null;
          }
          return compositeArtboardFrame(srcAb, srcFrameIdx ?? 0, (id) => abMap.get(id));
        },
      });
      layer.pixels = buf.toEncoded();
      totalChangedPixels += res.changedPixels;
    }

    await this.saveArtboard(ab);
    return { artboard: ab, totalChangedPixels };
  }

  async removeBackground(
    projectId: string,
    artboardId: string,
    opts: {
      frameIndex?: number;
      layerId?: string;
      allFrames?: boolean;
      bgOptions: BgRemovalOptions;
    },
  ): Promise<{
    artboard: Artboard;
    removedPixels: number;
    detectedColors: string[];
  }> {
    const ab = this.requireArtboard(projectId, artboardId);
    this.pushHistory(ab);

    let removedPixels = 0;
    let detectedColors: string[] = [];

    const frameIndices = opts.allFrames
      ? ab.frames.map((_, i) => i)
      : [Math.max(0, Math.min(ab.frames.length - 1, opts.frameIndex ?? 0))];

    for (const fi of frameIndices) {
      const frame = ab.frames[fi];
      const layer = this.resolveLayer(frame, { layerId: opts.layerId });
      if (!layer.pixels) continue;
      const buf = PixelBuffer.fromEncoded(ab.width, ab.height, layer.pixels);
      const res = removeBackgroundRGBA(buf, opts.bgOptions);
      layer.pixels = res.buffer.toEncoded();
      removedPixels += res.removedPixels;
      if (detectedColors.length === 0) detectedColors = res.detectedColors;
    }

    await this.saveArtboard(ab);
    return { artboard: ab, removedPixels, detectedColors };
  }

  // ---- Composite Instances ----

  async placeInstance(
    projectId: string,
    targetArtboardId: string,
    input: {
      sourceArtboardId: string;
      name?: string;
      x?: number;
      y?: number;
      scale?: number;
      flipX?: boolean;
      flipY?: boolean;
      rotation?: 0 | 90 | 180 | 270;
      opacity?: number;
      zIndex?: number;
      frameMode?: 'fixed' | 'animate';
      frameIndex?: number;
    },
  ): Promise<{ artboard: Artboard; instance: ArtboardInstance }> {
    const ab = this.requireArtboard(projectId, targetArtboardId);
    const source = this.resolveArtboard(projectId, input.sourceArtboardId);
    const abMap = this.getArtboardMap(projectId);

    if (wouldCreateCycle(ab.id, source.id, (id) => abMap.get(id))) {
      throw new Error(
        `Cycle rejected: placing '${source.name}' inside '${ab.name}' would create a recursive loop`,
      );
    }

    this.pushHistory(ab);
    const maxZ = ab.instances.reduce((m, i) => Math.max(m, i.zIndex), -1);
    const instance: ArtboardInstance = {
      id: nanoid(8),
      sourceArtboardId: source.id,
      name: input.name ?? source.name,
      x: Math.round(input.x ?? Math.max(0, Math.floor((ab.width - source.width) / 2))),
      y: Math.round(input.y ?? Math.max(0, Math.floor((ab.height - source.height) / 2))),
      scale: Math.max(1, Math.round(input.scale ?? 1)),
      flipX: Boolean(input.flipX),
      flipY: Boolean(input.flipY),
      rotation: input.rotation ?? 0,
      opacity: Math.max(0, Math.min(1, input.opacity ?? 1)),
      visible: true,
      locked: false,
      zIndex: input.zIndex ?? maxZ + 1,
      frameMode: input.frameMode ?? (source.frames.length > 1 ? 'animate' : 'fixed'),
      frameIndex: input.frameIndex ?? 0,
    };

    ab.instances.push(instance);
    if (ab.kind === 'sprite') ab.kind = 'composite';
    await this.saveArtboard(ab);
    return { artboard: ab, instance };
  }

  async batchPlaceInstances(
    projectId: string,
    targetArtboardId: string,
    items: Array<{
      sourceArtboardId: string;
      name?: string;
      x: number;
      y: number;
      scale?: number;
      flipX?: boolean;
      flipY?: boolean;
      rotation?: 0 | 90 | 180 | 270;
      opacity?: number;
      zIndex?: number;
      frameMode?: 'fixed' | 'animate';
      frameIndex?: number;
    }>,
  ): Promise<{ artboard: Artboard; instances: ArtboardInstance[] }> {
    const ab = this.requireArtboard(projectId, targetArtboardId);
    const abMap = this.getArtboardMap(projectId);

    const prepared: ArtboardInstance[] = [];
    let nextZ = ab.instances.reduce((m, i) => Math.max(m, i.zIndex), -1) + 1;

    for (const item of items) {
      const source = this.resolveArtboard(projectId, item.sourceArtboardId);
      if (wouldCreateCycle(ab.id, source.id, (id) => abMap.get(id))) {
        throw new Error(
          `Cycle rejected: placing '${source.name}' inside '${ab.name}' would create a recursive loop`,
        );
      }
      prepared.push({
        id: nanoid(8),
        sourceArtboardId: source.id,
        name: item.name ?? source.name,
        x: Math.round(item.x),
        y: Math.round(item.y),
        scale: Math.max(1, Math.round(item.scale ?? 1)),
        flipX: Boolean(item.flipX),
        flipY: Boolean(item.flipY),
        rotation: item.rotation ?? 0,
        opacity: Math.max(0, Math.min(1, item.opacity ?? 1)),
        visible: true,
        locked: false,
        zIndex: item.zIndex ?? nextZ++,
        frameMode: item.frameMode ?? (source.frames.length > 1 ? 'animate' : 'fixed'),
        frameIndex: item.frameIndex ?? 0,
      });
    }

    this.pushHistory(ab);
    ab.instances.push(...prepared);
    if (ab.kind === 'sprite') ab.kind = 'composite';
    await this.saveArtboard(ab);
    return { artboard: ab, instances: prepared };
  }

  async updateInstance(
    projectId: string,
    targetArtboardId: string,
    instanceId: string,
    patch: Partial<Omit<ArtboardInstance, 'id' | 'sourceArtboardId'>>,
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, targetArtboardId);
    const inst = ab.instances.find((i) => i.id === instanceId);
    if (!inst) throw new Error(`Instance not found: ${instanceId}`);
    this.pushHistory(ab);
    if (patch.x !== undefined) patch.x = Math.round(patch.x);
    if (patch.y !== undefined) patch.y = Math.round(patch.y);
    if (patch.scale !== undefined) patch.scale = Math.max(1, Math.round(patch.scale));
    Object.assign(inst, patch);
    await this.saveArtboard(ab);
    return ab;
  }

  async removeInstance(
    projectId: string,
    targetArtboardId: string,
    instanceId: string,
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, targetArtboardId);
    this.pushHistory(ab);
    ab.instances = ab.instances.filter((i) => i.id !== instanceId);
    await this.saveArtboard(ab);
    return ab;
  }

  async layoutInstances(
    projectId: string,
    targetArtboardId: string,
    opts: {
      mode: 'grid' | 'row' | 'column' | 'tile';
      instanceIds?: string[];
      sourceArtboardId?: string;
      startX?: number;
      startY?: number;
      gapX?: number;
      gapY?: number;
      columns?: number;
      scale?: number;
    },
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, targetArtboardId);
    const abMap = this.getArtboardMap(projectId);
    this.pushHistory(ab);

    const startX = Math.round(opts.startX ?? 0);
    const startY = Math.round(opts.startY ?? 0);
    const gapX = Math.round(opts.gapX ?? 4);
    const gapY = Math.round(opts.gapY ?? 4);
    const scale = opts.scale ? Math.max(1, Math.round(opts.scale)) : undefined;

    if (opts.mode === 'tile' && opts.sourceArtboardId) {
      const src = this.resolveArtboard(projectId, opts.sourceArtboardId);
      if (wouldCreateCycle(ab.id, src.id, (id) => abMap.get(id))) {
        throw new Error('Cycle rejected');
      }
      const s = scale ?? 1;
      const stepX = src.width * s + gapX;
      const stepY = src.height * s + gapY;
      let z = ab.instances.reduce((m, i) => Math.max(m, i.zIndex), -1) + 1;
      for (let y = startY; y < ab.height; y += Math.max(1, stepY)) {
        for (let x = startX; x < ab.width; x += Math.max(1, stepX)) {
          ab.instances.push({
            id: nanoid(8),
            sourceArtboardId: src.id,
            name: src.name,
            x,
            y,
            scale: s,
            flipX: false,
            flipY: false,
            rotation: 0,
            opacity: 1,
            visible: true,
            locked: false,
            zIndex: z++,
            frameMode: 'fixed',
            frameIndex: 0,
          });
        }
      }
      if (ab.kind === 'sprite') ab.kind = 'composite';
      await this.saveArtboard(ab);
      return ab;
    }

    const targets =
      opts.instanceIds && opts.instanceIds.length > 0
        ? ab.instances.filter((i) => opts.instanceIds!.includes(i.id))
        : ab.instances;

    const cols =
      opts.mode === 'row'
        ? Math.max(1, targets.length)
        : opts.mode === 'column'
          ? 1
          : Math.max(1, opts.columns ?? Math.ceil(Math.sqrt(targets.length)));

    let cursorX = startX;
    let cursorY = startY;
    let rowHeight = 0;

    targets.forEach((inst, idx) => {
      if (scale) inst.scale = scale;
      const src = abMap.get(inst.sourceArtboardId);
      const iw = (src?.width ?? 16) * inst.scale;
      const ih = (src?.height ?? 16) * inst.scale;

      if (idx > 0 && idx % cols === 0) {
        cursorX = startX;
        cursorY += rowHeight + gapY;
        rowHeight = 0;
      }
      inst.x = cursorX;
      inst.y = cursorY;
      cursorX += iw + gapX;
      rowHeight = Math.max(rowHeight, ih);
    });

    await this.saveArtboard(ab);
    return ab;
  }

  async flattenComposite(
    projectId: string,
    targetArtboardId: string,
    frameIndex = 0,
    keepInstances = false,
  ): Promise<Artboard> {
    const ab = this.requireArtboard(projectId, targetArtboardId);
    const abMap = this.getArtboardMap(projectId);
    this.pushHistory(ab);

    const flat = compositeArtboardFrame(ab, frameIndex, (id) => abMap.get(id));
    const frame = this.ensureFrame(ab, frameIndex);
    frame.layers = [
      {
        id: nanoid(8),
        name: 'Flattened Composite',
        visible: true,
        locked: false,
        opacity: 1,
        aboveInstances: false,
        pixels: flat.toEncoded(),
      },
    ];
    if (!keepInstances) {
      ab.instances = [];
    }
    await this.saveArtboard(ab);
    return ab;
  }

  getCompositeBuffer(
    projectId: string,
    artboardId: string,
    frameIndex = 0,
    opts?: { timeMs?: number; backgroundColor?: string; includeBackgroundColor?: boolean },
  ): PixelBuffer {
    const ab = this.requireArtboard(projectId, artboardId);
    const abMap = this.getArtboardMap(projectId);
    return compositeArtboardFrame(ab, frameIndex, (id) => abMap.get(id), opts);
  }

  // ---- Seed Starter Demo Project ----

  private async seedStarterProject(): Promise<void> {
    const proj = await this.createProject({
      name: 'Starter Pixel Studio',
      description: 'Sample sprites, animations, and a composite scene artboard.',
      defaultWidth: 16,
      defaultHeight: 16,
      presetPalette: 'pico8',
    });

    // 1. Bouncing Slime (16x16, 4 frames)
    const slime = await this.createArtboard(proj.id, {
      name: 'Slime',
      kind: 'sprite',
      width: 16,
      height: 16,
    });
    const slimeLegend = {
      g: '#00e436',
      d: '#008751',
      l: '#a7f070',
      w: '#fff1e8',
      k: '#1d2b53',
    };
    await this.batchFramesDraw(proj.id, slime.id, {
      palette: slimeLegend,
      frames: [
        {
          frameIndex: 0,
          durationMs: 140,
          ops: [
            {
              op: 'ascii',
              x: 2,
              y: 4,
              rle: true,
              mirrorX: true,
              mirrorCenter: 'even',
              rows: [
                '4.2g',
                '2.lg2g',
                '1.lgwkg2g',
                '1.gwk3g',
                '1.5g',
                '1.4gd',
                '2.3gd',
              ],
            },
            { op: 'outline', color: '#1d2b53', connectivity: 4 },
          ],
        },
        {
          frameIndex: 1,
          durationMs: 120,
          ops: [
            {
              op: 'ascii',
              x: 2,
              y: 3,
              rle: true,
              mirrorX: true,
              mirrorCenter: 'even',
              rows: [
                '4.2g',
                '3.lg2g',
                '2.gwkg2g',
                '2.wk3g',
                '2.4g',
                '2.4g',
                '2.3gd',
                '3.2gd',
              ],
            },
            { op: 'outline', color: '#1d2b53', connectivity: 4 },
          ],
        },
        {
          frameIndex: 2,
          durationMs: 140,
          ops: [
            {
              op: 'ascii',
              x: 1,
              y: 6,
              rle: true,
              mirrorX: true,
              mirrorCenter: 'even',
              rows: [
                '4.3g',
                '2.lgwkg2g',
                '1.gwk4g',
                '1.6g',
                '1.5gd',
              ],
            },
            { op: 'outline', color: '#1d2b53', connectivity: 4 },
          ],
        },
      ],
    });
    await this.setAnimationTags(proj.id, slime.id, [
      { id: nanoid(8), name: 'idle', fromFrame: 0, toFrame: 2, direction: 'pingpong', color: '#00e436' },
    ]);

    // 2. Pine Tree (16x24)
    const tree = await this.createArtboard(proj.id, {
      name: 'Pine Tree',
      kind: 'sprite',
      width: 16,
      height: 24,
    });
    await this.drawBatch(proj.id, tree.id, {
      palette: {
        g: '#008751',
        l: '#00e436',
        b: '#ab5236',
        d: '#5f574f',
      },
      ops: [
        { op: 'polygon', points: [[8, 2], [4, 9], [12, 9]], color: 'g', fill: true },
        { op: 'polygon', points: [[8, 6], [2, 14], [14, 14]], color: 'g', fill: true },
        { op: 'polygon', points: [[8, 10], [1, 18], [15, 18]], color: 'g', fill: true },
        { op: 'rect', x: 6, y: 18, w: 4, h: 5, color: 'b', fill: true },
        { op: 'line', x1: 9, y1: 18, x2: 9, y2: 22, color: 'd' },
        { op: 'outline', color: '#1d2b53', connectivity: 4 },
        { op: 'shade', light: 'top-left', strength: 0.25 },
      ],
    });

    // 3. Spinning Coin (12x12, 4 frames)
    const coin = await this.createArtboard(proj.id, {
      name: 'Gold Coin',
      kind: 'sprite',
      width: 12,
      height: 12,
    });
    await this.batchFramesDraw(proj.id, coin.id, {
      palette: { y: '#ffec27', o: '#ffa300', w: '#fff1e8', k: '#5f574f' },
      frames: [
        {
          frameIndex: 0,
          durationMs: 110,
          ops: [
            { op: 'ellipse', cx: 6, cy: 6, rx: 4, ry: 4, color: 'y', fill: true },
            { op: 'line', x1: 6, y1: 4, x2: 6, y2: 8, color: 'o' },
            { op: 'pixels', points: [[4, 4, 'w'], [5, 3, 'w']] },
            { op: 'outline', color: 'k', connectivity: 4 },
          ],
        },
        {
          frameIndex: 1,
          durationMs: 110,
          ops: [
            { op: 'ellipse', cx: 6, cy: 6, rx: 2, ry: 4, color: 'y', fill: true },
            { op: 'line', x1: 6, y1: 4, x2: 6, y2: 8, color: 'o' },
            { op: 'outline', color: 'k', connectivity: 4 },
          ],
        },
        {
          frameIndex: 2,
          durationMs: 110,
          ops: [
            { op: 'rect', x: 5, y: 2, w: 2, h: 8, color: 'y', fill: true },
            { op: 'line', x1: 6, y1: 2, x2: 6, y2: 9, color: 'w' },
            { op: 'outline', color: 'k', connectivity: 4 },
          ],
        },
        {
          frameIndex: 3,
          durationMs: 110,
          ops: [
            { op: 'ellipse', cx: 6, cy: 6, rx: 2, ry: 4, color: 'y', fill: true },
            { op: 'line', x1: 6, y1: 4, x2: 6, y2: 8, color: 'o' },
            { op: 'outline', color: 'k', connectivity: 4 },
          ],
        },
      ],
    });

    // 4. Meadow Composite Scene (128x80) placing animated instances
    const scene = await this.createArtboard(proj.id, {
      name: 'Meadow Scene',
      kind: 'composite',
      width: 128,
      height: 80,
      initialLayerName: 'Sky & Ground',
    });
    await this.drawBatch(proj.id, scene.id, {
      layerName: 'Sky & Ground',
      ops: [
        { op: 'gradient', x: 0, y: 0, w: 128, h: 52, from: '#29adff', to: '#83d7ff', dither: 'bayer4' },
        { op: 'ellipse', cx: 106, cy: 16, rx: 8, ry: 8, color: '#ffec27', fill: true },
        { op: 'rect', x: 0, y: 52, w: 128, h: 28, color: '#008751', fill: true },
        { op: 'dither_fill', x: 0, y: 52, w: 128, h: 4, colorA: '#00e436', pattern: 'checker' },
      ],
    });
    const fgLayer = await this.addLayer(proj.id, scene.id, {
      name: 'Clouds FG',
      aboveInstances: true,
    });
    await this.drawBatch(proj.id, scene.id, {
      layerId: fgLayer.layerId,
      ops: [
        { op: 'ellipse', cx: 28, cy: 14, rx: 12, ry: 5, color: '#fff1e8', fill: true },
        { op: 'ellipse', cx: 36, cy: 12, rx: 8, ry: 5, color: '#fff1e8', fill: true },
        { op: 'ellipse', cx: 74, cy: 20, rx: 10, ry: 4, color: '#fff1e8', fill: true },
      ],
    });
    await this.batchPlaceInstances(proj.id, scene.id, [
      { sourceArtboardId: tree.id, x: 8, y: 12, scale: 2, zIndex: 1 },
      { sourceArtboardId: tree.id, x: 92, y: 18, scale: 2, flipX: true, zIndex: 1 },
      { sourceArtboardId: slime.id, x: 46, y: 34, scale: 2, zIndex: 2, frameMode: 'animate' },
      { sourceArtboardId: coin.id, x: 52, y: 18, scale: 1, zIndex: 3, frameMode: 'animate' },
      { sourceArtboardId: coin.id, x: 68, y: 24, scale: 1, zIndex: 3, frameMode: 'animate' },
    ]);
  }
}
