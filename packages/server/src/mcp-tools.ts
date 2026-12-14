import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  bufferToAscii,
  compositeArtboardFrame,
  computeCompositeTimeline,
  encodeAnimatedGif,
  packSpriteSheet,
  parseColor,
  PixelBuffer,
  pixelateAndQuantize,
  PRESET_PALETTES,
  type AnimationEffectOptions,
  type Artboard,
  type BgRemovalOptions,
  type DrawOp,
  type PaletteColor,
  type RGBA,
} from '@sprite-maker/core';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import {
  decodeImageToBuffer,
  encodeBufferToPng,
  renderContactSheetPng,
  saveExportFile,
} from './image-io.js';
import type { ProjectStore } from './store.js';

export type McpToolResponse = CallToolResult;

export interface ToolExecutor {
  execute(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<McpToolResponse>;
}

function jsonContent(data: unknown): McpToolResponse {
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
  };
}

function errorContent(message: string): McpToolResponse {
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
  };
}

function compactArtboardSummary(ab: Artboard) {
  return {
    id: ab.id,
    projectId: ab.projectId,
    name: ab.name,
    kind: ab.kind,
    width: ab.width,
    height: ab.height,
    folder: ab.folder,
    frameCount: ab.frames.length,
    frames: ab.frames.map((f, index) => ({
      index,
      name: f.name,
      durationMs: f.durationMs,
      layers: f.layers.map((l) => ({
        id: l.id,
        name: l.name,
        visible: l.visible,
        locked: l.locked,
        opacity: l.opacity,
        aboveInstances: l.aboveInstances ?? false,
        empty: !l.pixels,
      })),
    })),
    tags: ab.tags,
    instances: ab.instances,
  };
}

export class LocalToolExecutor implements ToolExecutor {
  constructor(
    private readonly store: ProjectStore,
    private readonly baseUrl?: string,
  ) {}

  private resolveProjectId(projectId?: string): string {
    if (projectId) {
      return this.store.requireProject(projectId).id;
    }
    const list = this.store.listProjects();
    if (list.length === 0) {
      throw new Error('No projects exist yet. Create one with project_manage(action="create").');
    }
    return list[0].id;
  }

  private resolveArtboard(projectId: string, artboardIdOrName: string): Artboard {
    return this.store.resolveArtboard(projectId, artboardIdOrName);
  }

  private async buildPreviewParts(
    projectId: string,
    artboardId: string,
    frameIndex: number,
    mode: 'none' | 'ascii' | 'image' | undefined,
  ): Promise<{
    ascii?: ReturnType<typeof bufferToAscii>;
    imagePart?: { type: 'image'; data: string; mimeType: string };
  }> {
    if (!mode || mode === 'none') return {};
    const proj = this.store.requireProject(projectId);
    const buf = this.store.getCompositeBuffer(projectId, artboardId, frameIndex);
    if (mode === 'ascii') {
      return {
        ascii: bufferToAscii(buf, { palette: proj.palette, crop: true, rle: true }),
      };
    }
    const png = await encodeBufferToPng(buf, {
      scale: buf.width <= 32 ? 10 : buf.width <= 96 ? 4 : 2,
      showGrid: true,
    });
    return {
      imagePart: {
        type: 'image',
        data: png.toString('base64'),
        mimeType: 'image/png',
      },
    };
  }

  async execute(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<McpToolResponse> {
    const start = Date.now();
    let projectIdForLog = typeof args.projectId === 'string' ? args.projectId : undefined;
    let artboardIdForLog = typeof args.artboardId === 'string' ? args.artboardId : undefined;

    try {
      const result = await this._dispatch(toolName, args);
      const durationMs = Date.now() - start;
      this.store.recordMcpActivity({
        tool: toolName,
        summary: `${toolName}(${String(args.action ?? args.mode ?? args.format ?? '')})`.replace(/\(\)$/, ''),
        projectId: projectIdForLog,
        artboardId: artboardIdForLog,
        durationMs,
        ok: !result.isError,
      });
      return result;
    } catch (err) {
      const durationMs = Date.now() - start;
      const msg = err instanceof Error ? err.message : String(err);
      this.store.recordMcpActivity({
        tool: toolName,
        summary: `${toolName} failed: ${msg}`,
        projectId: projectIdForLog,
        artboardId: artboardIdForLog,
        durationMs,
        ok: false,
      });
      return errorContent(msg);
    }
  }

  private async _dispatch(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<McpToolResponse> {
    switch (toolName) {
      case 'project_manage':
        return this.handleProjectManage(args);
      case 'artboard_manage':
        return this.handleArtboardManage(args);
      case 'layer_manage':
        return this.handleLayerManage(args);
      case 'frame_manage':
        return this.handleFrameManage(args);
      case 'draw_batch':
        return this.handleDrawBatch(args);
      case 'paint_ascii':
        return this.handlePaintAscii(args);
      case 'batch_frames_draw':
        return this.handleBatchFramesDraw(args);
      case 'composite_manage':
        return this.handleCompositeManage(args);
      case 'inspect_artboard':
        return this.handleInspectArtboard(args);
      case 'import_image':
        return this.handleImportImage(args);
      case 'remove_background':
        return this.handleRemoveBackground(args);
      case 'export_artboard':
        return this.handleExportArtboard(args);
      case 'history_manage':
        return this.handleHistoryManage(args);
      default:
        return errorContent(`Unknown tool: ${toolName}`);
    }
  }

  private async handleProjectManage(args: Record<string, unknown>): Promise<McpToolResponse> {
    const action = String(args.action ?? 'list');
    switch (action) {
      case 'list':
        return jsonContent({
          projects: this.store.listProjects().map((p) => ({
            id: p.id,
            name: p.name,
            defaultWidth: p.defaultWidth,
            defaultHeight: p.defaultHeight,
            artboardCount: p.artboardCount,
            paletteCount: p.palette.length,
          })),
          presetPalettes: Object.keys(PRESET_PALETTES),
        });
      case 'create': {
        const proj = await this.store.createProject({
          name: String(args.name ?? 'New Project'),
          description: typeof args.description === 'string' ? args.description : undefined,
          defaultWidth: typeof args.defaultWidth === 'number' ? args.defaultWidth : undefined,
          defaultHeight: typeof args.defaultHeight === 'number' ? args.defaultHeight : undefined,
          presetPalette: typeof args.presetPalette === 'string' ? args.presetPalette : undefined,
        });
        return jsonContent({ project: proj });
      }
      case 'get': {
        const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
        const proj = this.store.requireProject(pid);
        const artboards = this.store.listArtboards(pid).map(compactArtboardSummary);
        return jsonContent({ project: proj, artboards });
      }
      case 'update': {
        const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
        const proj = await this.store.updateProject(pid, {
          name: typeof args.name === 'string' ? args.name : undefined,
          description: typeof args.description === 'string' ? args.description : undefined,
          defaultWidth: typeof args.defaultWidth === 'number' ? args.defaultWidth : undefined,
          defaultHeight: typeof args.defaultHeight === 'number' ? args.defaultHeight : undefined,
          gridSize: typeof args.gridSize === 'number' ? args.gridSize : undefined,
        });
        return jsonContent({ project: proj });
      }
      case 'delete': {
        const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
        await this.store.deleteProject(pid);
        return jsonContent({ deleted: pid });
      }
      case 'set_palette': {
        const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
        const rawColors = Array.isArray(args.palette) ? args.palette : [];
        const palette: PaletteColor[] = rawColors.map((c, idx) => {
          if (typeof c === 'string') {
            return { id: nanoid(6), hex: c.toLowerCase() };
          }
          const obj = c as Record<string, unknown>;
          return {
            id: typeof obj.id === 'string' ? obj.id : nanoid(6),
            name: typeof obj.name === 'string' ? obj.name : undefined,
            hex: String(obj.hex ?? '#000000').toLowerCase(),
            key: typeof obj.key === 'string' ? obj.key : undefined,
          };
        });
        const proj = await this.store.setProjectPalette(pid, palette);
        return jsonContent({ projectId: proj.id, palette: proj.palette });
      }
      case 'apply_preset_palette': {
        const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
        const proj = await this.store.applyPresetPalette(pid, String(args.presetPalette ?? 'pico8'));
        return jsonContent({ projectId: proj.id, palette: proj.palette });
      }
      default:
        return errorContent(`Unsupported project_manage action: ${action}`);
    }
  }

  private async handleArtboardManage(args: Record<string, unknown>): Promise<McpToolResponse> {
    const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
    const action = String(args.action ?? 'get');
    switch (action) {
      case 'create': {
        const ab = await this.store.createArtboard(pid, {
          name: String(args.name ?? 'Sprite'),
          kind: args.kind === 'composite' ? 'composite' : 'sprite',
          width: typeof args.width === 'number' ? args.width : undefined,
          height: typeof args.height === 'number' ? args.height : undefined,
          folder: typeof args.folder === 'string' ? args.folder : undefined,
          backgroundColor: typeof args.backgroundColor === 'string' ? args.backgroundColor : undefined,
        });
        return jsonContent({ artboard: compactArtboardSummary(ab) });
      }
      case 'get': {
        const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
        return jsonContent({ artboard: compactArtboardSummary(ab) });
      }
      case 'update': {
        const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
        const updated = await this.store.updateArtboard(pid, ab.id, {
          name: typeof args.name === 'string' ? args.name : undefined,
          folder: typeof args.folder === 'string' ? args.folder : undefined,
          backgroundColor: typeof args.backgroundColor === 'string' ? args.backgroundColor : undefined,
          kind: args.kind === 'composite' || args.kind === 'sprite' ? args.kind : undefined,
        });
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      case 'resize': {
        const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
        const updated = await this.store.resizeArtboard(
          pid,
          ab.id,
          Number(args.width ?? ab.width),
          Number(args.height ?? ab.height),
          (args.anchor as any) ?? 'top-left',
        );
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      case 'duplicate': {
        const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
        const dup = await this.store.duplicateArtboard(
          pid,
          ab.id,
          typeof args.name === 'string' ? args.name : undefined,
        );
        return jsonContent({ artboard: compactArtboardSummary(dup) });
      }
      case 'delete': {
        const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
        await this.store.deleteArtboard(pid, ab.id);
        return jsonContent({ deleted: ab.id });
      }
      default:
        return errorContent(`Unsupported artboard_manage action: ${action}`);
    }
  }

  private async handleLayerManage(args: Record<string, unknown>): Promise<McpToolResponse> {
    const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
    const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
    const frameIndex = typeof args.frameIndex === 'number' ? args.frameIndex : 0;
    const action = String(args.action ?? 'add');

    switch (action) {
      case 'add': {
        const res = await this.store.addLayer(pid, ab.id, {
          frameIndex,
          name: typeof args.name === 'string' ? args.name : undefined,
          aboveInstances: typeof args.aboveInstances === 'boolean' ? args.aboveInstances : undefined,
          allFrames: typeof args.allFrames === 'boolean' ? args.allFrames : undefined,
        });
        return jsonContent({ layerId: res.layerId, artboard: compactArtboardSummary(res.artboard) });
      }
      case 'update': {
        const updated = await this.store.updateLayer(pid, ab.id, frameIndex, String(args.layerId ?? ''), {
          name: typeof args.name === 'string' ? args.name : undefined,
          visible: typeof args.visible === 'boolean' ? args.visible : undefined,
          locked: typeof args.locked === 'boolean' ? args.locked : undefined,
          opacity: typeof args.opacity === 'number' ? args.opacity : undefined,
          aboveInstances: typeof args.aboveInstances === 'boolean' ? args.aboveInstances : undefined,
        });
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      case 'delete': {
        const updated = await this.store.deleteLayer(pid, ab.id, frameIndex, String(args.layerId ?? ''));
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      case 'reorder': {
        const order = Array.isArray(args.orderIds) ? args.orderIds.map(String) : [];
        const updated = await this.store.reorderLayers(pid, ab.id, frameIndex, order);
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      case 'duplicate': {
        const updated = await this.store.duplicateLayer(pid, ab.id, frameIndex, String(args.layerId ?? ''));
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      case 'merge_down': {
        const updated = await this.store.mergeLayerDown(pid, ab.id, frameIndex, String(args.layerId ?? ''));
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      case 'flatten': {
        const updated = await this.store.flattenArtboardFrame(pid, ab.id, frameIndex);
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      default:
        return errorContent(`Unsupported layer_manage action: ${action}`);
    }
  }

  private async handleFrameManage(args: Record<string, unknown>): Promise<McpToolResponse> {
    const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
    const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
    const action = String(args.action ?? 'add');

    switch (action) {
      case 'add': {
        const res = await this.store.addFrame(pid, ab.id, {
          insertAt: typeof args.insertAt === 'number' ? args.insertAt : undefined,
          durationMs: typeof args.durationMs === 'number' ? args.durationMs : undefined,
          name: typeof args.name === 'string' ? args.name : undefined,
          cloneFromIndex: typeof args.cloneFromIndex === 'number' ? args.cloneFromIndex : undefined,
        });
        return jsonContent({ frameIndex: res.frameIndex, artboard: compactArtboardSummary(res.artboard) });
      }
      case 'duplicate': {
        const res = await this.store.duplicateFrame(pid, ab.id, Number(args.frameIndex ?? 0));
        return jsonContent({ frameIndex: res.frameIndex, artboard: compactArtboardSummary(res.artboard) });
      }
      case 'delete': {
        const updated = await this.store.deleteFrame(pid, ab.id, Number(args.frameIndex ?? 0));
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      case 'reorder': {
        const updated = await this.store.reorderFrames(
          pid,
          ab.id,
          Number(args.fromIndex ?? 0),
          Number(args.toIndex ?? 0),
        );
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      case 'update': {
        const updated = await this.store.updateFrame(pid, ab.id, Number(args.frameIndex ?? 0), {
          name: typeof args.name === 'string' ? args.name : undefined,
          durationMs: typeof args.durationMs === 'number' ? args.durationMs : undefined,
        });
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      case 'set_tags': {
        const tags = Array.isArray(args.tags) ? (args.tags as any[]) : [];
        const updated = await this.store.setAnimationTags(
          pid,
          ab.id,
          tags.map((t) => ({
            id: typeof t.id === 'string' ? t.id : nanoid(8),
            name: String(t.name ?? 'anim'),
            fromFrame: Number(t.fromFrame ?? 0),
            toFrame: Number(t.toFrame ?? 0),
            direction: (t.direction as any) ?? 'forward',
            color: typeof t.color === 'string' ? t.color : undefined,
          })),
        );
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      case 'generate_animation': {
        const effect = (args.effect ?? { effect: 'bob' }) as AnimationEffectOptions;
        const updated = await this.store.generateAnimation(pid, ab.id, {
          baseFrameIndex: typeof args.baseFrameIndex === 'number' ? args.baseFrameIndex : 0,
          replaceAll: typeof args.replaceAll === 'boolean' ? args.replaceAll : false,
          tagName: typeof args.tagName === 'string' ? args.tagName : undefined,
          effect,
        });
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      default:
        return errorContent(`Unsupported frame_manage action: ${action}`);
    }
  }

  private async handleDrawBatch(args: Record<string, unknown>): Promise<McpToolResponse> {
    const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
    const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
    const ops = (Array.isArray(args.ops) ? args.ops : []) as DrawOp[];

    const res = await this.store.drawBatch(pid, ab.id, {
      frameIndex:
        args.frameIndex === 'new'
          ? 'new'
          : typeof args.frameIndex === 'number'
            ? args.frameIndex
            : 0,
      layerId: typeof args.layerId === 'string' ? args.layerId : undefined,
      layerName: typeof args.layerName === 'string' ? args.layerName : undefined,
      createLayerIfMissing:
        typeof args.createLayerIfMissing === 'boolean'
          ? args.createLayerIfMissing
          : true,
      palette:
        args.palette && typeof args.palette === 'object'
          ? (args.palette as Record<string, string>)
          : undefined,
      ops,
    });

    const preview = await this.buildPreviewParts(
      pid,
      ab.id,
      res.frameIndex,
      args.returnPreview as any,
    );

    const payload: Record<string, unknown> = {
      artboardId: ab.id,
      frameIndex: res.frameIndex,
      layerId: res.layerId,
      opsExecuted: res.opsExecuted,
      changedPixels: res.changedPixels,
      bbox: res.bbox,
    };
    if (preview.ascii) payload.ascii = preview.ascii;

    const content: McpToolResponse['content'] = [
      { type: 'text', text: JSON.stringify(payload) },
    ];
    if (preview.imagePart) content.push(preview.imagePart as any);
    return { content };
  }

  private async handlePaintAscii(args: Record<string, unknown>): Promise<McpToolResponse> {
    const ops: DrawOp[] = [];
    if (args.clearFirst) {
      ops.push({ op: 'clear' });
    }
    ops.push({
      op: 'ascii',
      x: typeof args.x === 'number' ? args.x : 0,
      y: typeof args.y === 'number' ? args.y : 0,
      legend:
        args.legend && typeof args.legend === 'object'
          ? (args.legend as Record<string, string>)
          : undefined,
      rows: Array.isArray(args.rows) ? args.rows.map(String) : [],
      rle: Boolean(args.rle),
      mirrorX: Boolean(args.mirrorX),
      mirrorCenter: args.mirrorCenter === 'odd' ? 'odd' : 'even',
    });

    if (typeof args.autoOutlineColor === 'string' && args.autoOutlineColor) {
      ops.push({
        op: 'outline',
        color: args.autoOutlineColor,
        connectivity: 4,
      });
    }
    if (args.autoShade) {
      ops.push({
        op: 'shade',
        light: typeof args.autoShade === 'string' ? (args.autoShade as any) : 'top-left',
        strength: 0.25,
      });
    }

    return this.handleDrawBatch({
      ...args,
      ops,
    });
  }

  private async handleBatchFramesDraw(args: Record<string, unknown>): Promise<McpToolResponse> {
    const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
    const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
    const frames = Array.isArray(args.frames) ? (args.frames as any[]) : [];

    const res = await this.store.batchFramesDraw(pid, ab.id, {
      palette:
        args.palette && typeof args.palette === 'object'
          ? (args.palette as Record<string, string>)
          : undefined,
      frames,
    });

    const payload: Record<string, unknown> = {
      artboardId: ab.id,
      frameCount: res.artboard.frames.length,
      totalChangedPixels: res.totalChangedPixels,
    };

    const content: McpToolResponse['content'] = [
      { type: 'text', text: JSON.stringify(payload) },
    ];

    if (args.returnPreview === 'image') {
      const abMap = this.store.getArtboardMap(pid);
      const sheetFrames = res.artboard.frames.map((f, index) => ({
        index,
        durationMs: f.durationMs,
        buffer: compositeArtboardFrame(res.artboard, index, (id) => abMap.get(id)),
      }));
      const png = await renderContactSheetPng(sheetFrames);
      content.push({
        type: 'image',
        data: png.toString('base64'),
        mimeType: 'image/png',
      });
    }

    return { content };
  }

  private async handleCompositeManage(args: Record<string, unknown>): Promise<McpToolResponse> {
    const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
    const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
    const action = String(args.action ?? 'place');

    switch (action) {
      case 'place': {
        const res = await this.store.placeInstance(pid, ab.id, {
          sourceArtboardId: String(args.sourceArtboardId ?? ''),
          name: typeof args.name === 'string' ? args.name : undefined,
          x: typeof args.x === 'number' ? args.x : undefined,
          y: typeof args.y === 'number' ? args.y : undefined,
          scale: typeof args.scale === 'number' ? args.scale : undefined,
          flipX: typeof args.flipX === 'boolean' ? args.flipX : undefined,
          flipY: typeof args.flipY === 'boolean' ? args.flipY : undefined,
          rotation: typeof args.rotation === 'number' ? (args.rotation as any) : undefined,
          opacity: typeof args.opacity === 'number' ? args.opacity : undefined,
          zIndex: typeof args.zIndex === 'number' ? args.zIndex : undefined,
          frameMode: args.frameMode === 'fixed' || args.frameMode === 'animate' ? args.frameMode : undefined,
          frameIndex: typeof args.frameIndex === 'number' ? args.frameIndex : undefined,
        });
        return jsonContent({ instance: res.instance, instanceCount: res.artboard.instances.length });
      }
      case 'batch_place': {
        const items = Array.isArray(args.instances) ? (args.instances as any[]) : [];
        const res = await this.store.batchPlaceInstances(pid, ab.id, items);
        return jsonContent({ instances: res.instances, instanceCount: res.artboard.instances.length });
      }
      case 'update': {
        const updated = await this.store.updateInstance(pid, ab.id, String(args.instanceId ?? ''), {
          name: typeof args.name === 'string' ? args.name : undefined,
          x: typeof args.x === 'number' ? args.x : undefined,
          y: typeof args.y === 'number' ? args.y : undefined,
          scale: typeof args.scale === 'number' ? args.scale : undefined,
          flipX: typeof args.flipX === 'boolean' ? args.flipX : undefined,
          flipY: typeof args.flipY === 'boolean' ? args.flipY : undefined,
          rotation: typeof args.rotation === 'number' ? (args.rotation as any) : undefined,
          opacity: typeof args.opacity === 'number' ? args.opacity : undefined,
          visible: typeof args.visible === 'boolean' ? args.visible : undefined,
          locked: typeof args.locked === 'boolean' ? args.locked : undefined,
          zIndex: typeof args.zIndex === 'number' ? args.zIndex : undefined,
          frameMode: args.frameMode === 'fixed' || args.frameMode === 'animate' ? args.frameMode : undefined,
          frameIndex: typeof args.frameIndex === 'number' ? args.frameIndex : undefined,
        });
        return jsonContent({ instances: updated.instances });
      }
      case 'remove': {
        const updated = await this.store.removeInstance(pid, ab.id, String(args.instanceId ?? ''));
        return jsonContent({ instances: updated.instances });
      }
      case 'layout': {
        const updated = await this.store.layoutInstances(pid, ab.id, {
          mode: (args.layoutMode as any) ?? 'grid',
          instanceIds: Array.isArray(args.instanceIds) ? args.instanceIds.map(String) : undefined,
          sourceArtboardId: typeof args.sourceArtboardId === 'string' ? args.sourceArtboardId : undefined,
          startX: typeof args.startX === 'number' ? args.startX : undefined,
          startY: typeof args.startY === 'number' ? args.startY : undefined,
          gapX: typeof args.gapX === 'number' ? args.gapX : undefined,
          gapY: typeof args.gapY === 'number' ? args.gapY : undefined,
          columns: typeof args.columns === 'number' ? args.columns : undefined,
          scale: typeof args.scale === 'number' ? args.scale : undefined,
        });
        return jsonContent({ instanceCount: updated.instances.length, instances: updated.instances });
      }
      case 'flatten': {
        const updated = await this.store.flattenComposite(
          pid,
          ab.id,
          typeof args.frameIndex === 'number' ? args.frameIndex : 0,
          Boolean(args.keepInstances),
        );
        return jsonContent({ artboard: compactArtboardSummary(updated) });
      }
      default:
        return errorContent(`Unsupported composite_manage action: ${action}`);
    }
  }

  private async handleInspectArtboard(args: Record<string, unknown>): Promise<McpToolResponse> {
    const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
    const proj = this.store.requireProject(pid);
    const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
    const mode = String(args.mode ?? 'summary');
    const frameIndex = typeof args.frameIndex === 'number' ? args.frameIndex : 0;

    if (mode === 'summary') {
      const buf = this.store.getCompositeBuffer(pid, ab.id, frameIndex);
      return jsonContent({
        artboard: compactArtboardSummary(ab),
        bbox: buf.getBoundingBox(),
        topColors: buf.colorHistogram(12),
      });
    }

    if (mode === 'ascii') {
      let buf: PixelBuffer;
      if (typeof args.layerId === 'string') {
        const frame = ab.frames[Math.max(0, Math.min(ab.frames.length - 1, frameIndex))];
        const layer = frame?.layers.find((l) => l.id === args.layerId);
        if (!layer) throw new Error(`Layer not found: ${args.layerId}`);
        buf = PixelBuffer.fromEncoded(ab.width, ab.height, layer.pixels);
      } else {
        buf = this.store.getCompositeBuffer(pid, ab.id, frameIndex);
      }
      const ascii = bufferToAscii(buf, {
        palette: proj.palette,
        crop: args.crop !== false,
        region: args.region as any,
        rle: args.rle !== false,
      });
      return jsonContent({ artboardId: ab.id, frameIndex, ...ascii });
    }

    if (mode === 'image') {
      const buf = this.store.getCompositeBuffer(pid, ab.id, frameIndex);
      const scale =
        typeof args.scale === 'number'
          ? args.scale
          : buf.width <= 32
            ? 10
            : buf.width <= 96
              ? 4
              : 2;
      const png = await encodeBufferToPng(buf, {
        scale,
        showGrid: args.showGrid !== false,
      });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              artboardId: ab.id,
              width: ab.width,
              height: ab.height,
              frameIndex,
              scale,
              bbox: buf.getBoundingBox(),
            }),
          },
          { type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
        ],
      };
    }

    if (mode === 'contact_sheet') {
      const abMap = this.store.getArtboardMap(pid);
      const frames =
        ab.kind === 'composite' && ab.frames.length <= 1
          ? computeCompositeTimeline(ab, (id) => abMap.get(id), 16).map((t, i) => ({
              index: i,
              durationMs: t.durationMs,
              buffer: compositeArtboardFrame(ab, t.frameIndex, (id) => abMap.get(id), {
                timeMs: t.timeMs,
              }),
            }))
          : ab.frames.map((f, index) => ({
              index,
              durationMs: f.durationMs,
              buffer: compositeArtboardFrame(ab, index, (id) => abMap.get(id)),
            }));
      const png = await renderContactSheetPng(frames, {
        scale: typeof args.scale === 'number' ? args.scale : undefined,
      });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              artboardId: ab.id,
              frameCount: frames.length,
              width: ab.width,
              height: ab.height,
            }),
          },
          { type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
        ],
      };
    }

    return errorContent(`Unknown inspect_artboard mode: ${mode}`);
  }

  private async handleImportImage(args: Record<string, unknown>): Promise<McpToolResponse> {
    const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
    const proj = this.store.requireProject(pid);

    const srcBuf = await decodeImageToBuffer({
      filePath: typeof args.filePath === 'string' ? args.filePath : undefined,
      url: typeof args.url === 'string' ? args.url : undefined,
      base64: typeof args.base64 === 'string' ? args.base64 : undefined,
    });

    const removeBgMode = typeof args.removeBg === 'string' ? args.removeBg : 'auto';
    const removeBg: BgRemovalOptions | undefined =
      removeBgMode !== 'none' && removeBgMode !== 'ai'
        ? {
            mode: removeBgMode as BgRemovalOptions['mode'],
            tolerance: typeof args.bgTolerance === 'number' ? args.bgTolerance : 24,
            keyColor: typeof args.bgColor === 'string' ? args.bgColor : undefined,
            removeInteriorHoles:
              typeof args.removeInteriorHoles === 'boolean'
                ? args.removeInteriorHoles
                : true,
            defringe: typeof args.defringe === 'boolean' ? args.defringe : true,
          }
        : undefined;

    let snapPalette: RGBA[] | undefined;
    if (args.snapToPalette) {
      snapPalette = proj.palette
        .map((c) => parseColor(c.hex))
        .filter((c): c is RGBA => c !== null);
    }

    const quantized = pixelateAndQuantize(srcBuf, {
      targetWidth: typeof args.targetWidth === 'number' ? args.targetWidth : undefined,
      targetHeight: typeof args.targetHeight === 'number' ? args.targetHeight : undefined,
      keepAspect: typeof args.keepAspect === 'boolean' ? args.keepAspect : true,
      fit: (args.fit as any) ?? 'contain',
      downscaleMode: (args.downscaleMode as any) ?? 'area',
      maxColors: typeof args.maxColors === 'number' ? args.maxColors : undefined,
      snapPalette,
      dither: (args.dither as any) ?? 'none',
      autoCrop: Boolean(args.autoCrop),
      removeBg,
    });

    let targetAb: Artboard;
    let frameIndex = typeof args.frameIndex === 'number' ? args.frameIndex : 0;
    let layerId: string;

    if (typeof args.targetArtboardId === 'string' && args.targetArtboardId) {
      targetAb = this.resolveArtboard(pid, args.targetArtboardId);
      const added = await this.store.addLayer(pid, targetAb.id, {
        frameIndex,
        name: typeof args.layerName === 'string' ? args.layerName : 'Imported',
      });
      layerId = added.layerId;

      // Fit imported pixels onto existing artboard size
      const fitBuf = PixelBuffer.create(targetAb.width, targetAb.height);
      fitBuf.blit(quantized.buffer, 0, 0, { blend: false });
      targetAb = await this.store.setLayerPixels(
        pid,
        targetAb.id,
        frameIndex,
        layerId,
        fitBuf.toEncoded(),
      );
    } else {
      const nameFromPath =
        typeof args.filePath === 'string'
          ? path.basename(args.filePath, path.extname(args.filePath))
          : 'Imported Sprite';
      const created = await this.store.createArtboard(pid, {
        name: typeof args.artboardName === 'string' ? args.artboardName : nameFromPath,
        kind: 'sprite',
        width: quantized.buffer.width,
        height: quantized.buffer.height,
        initialLayerName: typeof args.layerName === 'string' ? args.layerName : 'Imported',
      });
      layerId = created.frames[0].layers[0].id;
      targetAb = await this.store.setLayerPixels(
        pid,
        created.id,
        0,
        layerId,
        quantized.buffer.toEncoded(),
        { recordHistory: false },
      );
      frameIndex = 0;
    }

    const preview = await this.buildPreviewParts(
      pid,
      targetAb.id,
      frameIndex,
      args.returnPreview as any,
    );

    const payload: Record<string, unknown> = {
      artboard: compactArtboardSummary(targetAb),
      layerId,
      sourceSize: { width: srcBuf.width, height: srcBuf.height },
      bgRemovedPixels: quantized.bgRemovedPixels,
      extractedPalette: quantized.extractedPalette,
    };
    if (preview.ascii) payload.ascii = preview.ascii;

    const content: McpToolResponse['content'] = [
      { type: 'text', text: JSON.stringify(payload) },
    ];
    if (preview.imagePart) content.push(preview.imagePart as any);
    return { content };
  }

  private async handleRemoveBackground(args: Record<string, unknown>): Promise<McpToolResponse> {
    const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
    const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
    const frameIndex = typeof args.frameIndex === 'number' ? args.frameIndex : 0;
    const mode = String(args.mode ?? 'auto');
    if (mode === 'none' || mode === 'ai') {
      return errorContent(
        `Mode '${mode}' is for import UI; use auto, color-key, magic-wand, checkerboard, or saliency on server.`,
      );
    }

    const res = await this.store.removeBackground(pid, ab.id, {
      frameIndex,
      layerId: typeof args.layerId === 'string' ? args.layerId : undefined,
      allFrames: Boolean(args.allFrames),
      bgOptions: {
        mode: mode as BgRemovalOptions['mode'],
        tolerance: typeof args.tolerance === 'number' ? args.tolerance : 24,
        keyColor: typeof args.keyColor === 'string' ? args.keyColor : undefined,
        seedPoints: Array.isArray(args.seedPoints) ? (args.seedPoints as any) : undefined,
        contiguous: typeof args.contiguous === 'boolean' ? args.contiguous : true,
        removeInteriorHoles:
          typeof args.removeInteriorHoles === 'boolean'
            ? args.removeInteriorHoles
            : true,
        defringe: typeof args.defringe === 'boolean' ? args.defringe : true,
        erodeEdges: typeof args.erodeEdges === 'number' ? args.erodeEdges : 0,
      },
    });

    const preview = await this.buildPreviewParts(
      pid,
      ab.id,
      frameIndex,
      args.returnPreview as any,
    );
    const payload: Record<string, unknown> = {
      artboardId: ab.id,
      removedPixels: res.removedPixels,
      detectedColors: res.detectedColors,
    };
    if (preview.ascii) payload.ascii = preview.ascii;

    const content: McpToolResponse['content'] = [
      { type: 'text', text: JSON.stringify(payload) },
    ];
    if (preview.imagePart) content.push(preview.imagePart as any);
    return { content };
  }

  private async handleExportArtboard(args: Record<string, unknown>): Promise<McpToolResponse> {
    const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
    const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
    const abMap = this.store.getArtboardMap(pid);
    const format = String(args.format ?? 'png').toLowerCase();
    const scale = Math.max(1, Math.min(32, Math.round(Number(args.scale ?? 1))));
    const backgroundColor =
      typeof args.backgroundColor === 'string' ? args.backgroundColor : undefined;
    const outputPath = typeof args.outputPath === 'string' ? args.outputPath : undefined;

    if (format === 'png') {
      const fi = typeof args.frameIndex === 'number' ? args.frameIndex : 0;
      const buf = this.store.getCompositeBuffer(pid, ab.id, fi, {
        backgroundColor,
        includeBackgroundColor: true,
      });
      const png = await encodeBufferToPng(buf, { scale, backgroundColor });
      const filename = `${ab.name.replace(/\s+/g, '_')}_${ab.id}_f${fi}_${scale}x.png`;
      const saved = await saveExportFile(this.store.exportsDir, filename, png, outputPath);
      const url = `${this.baseUrl ?? ''}/api/exports/${path.basename(saved.exportFile)}`;
      const content: McpToolResponse['content'] = [
        {
          type: 'text',
          text: JSON.stringify({
            format: 'png',
            width: buf.width * scale,
            height: buf.height * scale,
            filePath: saved.extraPath ?? saved.exportFile,
            downloadUrl: url,
          }),
        },
      ];
      if (args.includeImage) {
        content.push({
          type: 'image',
          data: png.toString('base64'),
          mimeType: 'image/png',
        });
      }
      return { content };
    }

    const resolveSequence = (): Array<{
      buffer: PixelBuffer;
      name: string;
      durationMs: number;
    }> => {
      if (ab.kind === 'composite' && ab.frames.length <= 1) {
        const timeline = computeCompositeTimeline(ab, (id) => abMap.get(id), 60);
        return timeline.map((t, i) => ({
          name: `frame_${i}`,
          durationMs: t.durationMs,
          buffer: compositeArtboardFrame(ab, t.frameIndex, (id) => abMap.get(id), {
            timeMs: t.timeMs,
            backgroundColor,
            includeBackgroundColor: true,
          }),
        }));
      }

      let indices = ab.frames.map((_, i) => i);
      if (typeof args.tag === 'string') {
        const tag = ab.tags.find(
          (t) => t.name.toLowerCase() === args.tag!.toString().toLowerCase(),
        );
        if (!tag) throw new Error(`Animation tag not found: ${args.tag}`);
        indices = [];
        for (let i = tag.fromFrame; i <= tag.toFrame; i++) indices.push(i);
        if (tag.direction === 'reverse') indices.reverse();
        else if (tag.direction === 'pingpong' && indices.length > 2) {
          indices.push(...indices.slice(1, -1).reverse());
        }
      }

      return indices.map((i) => ({
        name: ab.frames[i]?.name ?? `frame_${i}`,
        durationMs: ab.frames[i]?.durationMs ?? 120,
        buffer: compositeArtboardFrame(ab, i, (id) => abMap.get(id), {
          backgroundColor,
          includeBackgroundColor: true,
        }),
      }));
    };

    if (format === 'gif') {
      const seq = resolveSequence();
      const gifBytes = encodeAnimatedGif(seq, { scale, backgroundColor });
      const filename = `${ab.name.replace(/\s+/g, '_')}_${ab.id}_${scale}x.gif`;
      const saved = await saveExportFile(this.store.exportsDir, filename, gifBytes, outputPath);
      const url = `${this.baseUrl ?? ''}/api/exports/${path.basename(saved.exportFile)}`;
      return jsonContent({
        format: 'gif',
        frameCount: seq.length,
        width: ab.width * scale,
        height: ab.height * scale,
        bytes: gifBytes.byteLength,
        filePath: saved.extraPath ?? saved.exportFile,
        downloadUrl: url,
      });
    }

    if (format === 'spritesheet') {
      const seq = resolveSequence();
      const packed = packSpriteSheet(seq, {
        artboardId: ab.id,
        artboardName: ab.name,
        columns: typeof args.columns === 'number' ? args.columns : seq.length,
        padding: typeof args.padding === 'number' ? args.padding : 0,
        scale,
        tags: ab.tags,
      });
      const png = await encodeBufferToPng(packed.buffer, { scale: 1 });
      const filename = `${ab.name.replace(/\s+/g, '_')}_${ab.id}_sheet_${scale}x.png`;
      const saved = await saveExportFile(this.store.exportsDir, filename, png, outputPath);
      const jsonFilename = filename.replace(/\.png$/, '.json');
      const extraJson = outputPath ? outputPath.replace(/\.png$/i, '.json') : undefined;
      await saveExportFile(
        this.store.exportsDir,
        jsonFilename,
        Buffer.from(JSON.stringify(packed.metadata, null, 2)),
        extraJson,
      );
      const url = `${this.baseUrl ?? ''}/api/exports/${path.basename(saved.exportFile)}`;
      const content: McpToolResponse['content'] = [
        {
          type: 'text',
          text: JSON.stringify({
            format: 'spritesheet',
            filePath: saved.extraPath ?? saved.exportFile,
            downloadUrl: url,
            metadata: packed.metadata,
          }),
        },
      ];
      if (args.includeImage) {
        content.push({
          type: 'image',
          data: png.toString('base64'),
          mimeType: 'image/png',
        });
      }
      return { content };
    }

    return errorContent(`Unsupported export format: ${format}`);
  }

  private async handleHistoryManage(args: Record<string, unknown>): Promise<McpToolResponse> {
    const pid = this.resolveProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
    const ab = this.resolveArtboard(pid, String(args.artboardId ?? ''));
    const action = String(args.action ?? 'undo');
    const updated =
      action === 'redo'
        ? await this.store.redo(pid, ab.id)
        : await this.store.undo(pid, ab.id);
    return jsonContent({
      action,
      artboard: compactArtboardSummary(updated),
      history: this.store.getHistoryState(ab.id),
    });
  }
}

export function createSpriteMcpServer(executor: ToolExecutor): McpServer {
  const server = new McpServer({
    name: 'sprite-maker',
    version: '1.0.0',
  });

  const reg = <T extends Record<string, z.ZodTypeAny>>(
    name: string,
    description: string,
    inputSchema: T,
  ) => {
    server.registerTool(
      name,
      { description, inputSchema },
      ((args: unknown) =>
        executor.execute(name, (args ?? {}) as Record<string, unknown>)) as any,
    );
  };

  reg(
    'project_manage',
    'Manage pixel-art projects and shared palettes. Actions: list, create, get, update, delete, set_palette, apply_preset_palette (presets: pico8, sweetie16, endesga32, dawnbringer16, gameboy, nes, apollo, pastel16).',
    {
      action: z.enum(['list', 'create', 'get', 'update', 'delete', 'set_palette', 'apply_preset_palette']),
      projectId: z.string().optional(),
      name: z.string().optional(),
      description: z.string().optional(),
      defaultWidth: z.number().int().min(1).max(1024).optional(),
      defaultHeight: z.number().int().min(1).max(1024).optional(),
      gridSize: z.number().int().min(1).max(64).optional(),
      presetPalette: z.string().optional(),
      palette: z.array(z.union([z.string(), z.record(z.string(), z.unknown())])).optional(),
    },
  );

  reg(
    'artboard_manage',
    'Create, inspect, resize, duplicate, or delete sprite or composite artboards in a project.',
    {
      action: z.enum(['create', 'get', 'update', 'resize', 'duplicate', 'delete']),
      projectId: z.string().optional(),
      artboardId: z.string().optional().describe('Artboard ID or exact name'),
      name: z.string().optional(),
      kind: z.enum(['sprite', 'composite']).optional(),
      width: z.number().int().min(1).max(2048).optional(),
      height: z.number().int().min(1).max(2048).optional(),
      anchor: z.enum(['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right']).optional(),
      folder: z.string().optional(),
      backgroundColor: z.string().optional(),
    },
  );

  reg(
    'layer_manage',
    'Manage artboard layers (including aboveInstances foreground flag on composite artboards).',
    {
      action: z.enum(['add', 'update', 'delete', 'reorder', 'duplicate', 'merge_down', 'flatten']),
      projectId: z.string().optional(),
      artboardId: z.string(),
      frameIndex: z.number().int().min(0).optional(),
      layerId: z.string().optional(),
      name: z.string().optional(),
      visible: z.boolean().optional(),
      locked: z.boolean().optional(),
      opacity: z.number().min(0).max(1).optional(),
      aboveInstances: z.boolean().optional(),
      allFrames: z.boolean().optional(),
      orderIds: z.array(z.string()).optional(),
    },
  );

  reg(
    'frame_manage',
    'Manage animation frames, tags, and procedural animation generators (bob, shake, blink, scroll, palette_cycle, fade, rotate_90).',
    {
      action: z.enum(['add', 'duplicate', 'delete', 'reorder', 'update', 'set_tags', 'generate_animation']),
      projectId: z.string().optional(),
      artboardId: z.string(),
      frameIndex: z.number().int().min(0).optional(),
      insertAt: z.number().int().min(0).optional(),
      cloneFromIndex: z.number().int().min(0).optional(),
      fromIndex: z.number().int().min(0).optional(),
      toIndex: z.number().int().min(0).optional(),
      name: z.string().optional(),
      durationMs: z.number().int().min(20).optional(),
      tags: z.array(z.record(z.string(), z.unknown())).optional(),
      baseFrameIndex: z.number().int().min(0).optional(),
      replaceAll: z.boolean().optional(),
      tagName: z.string().optional(),
      effect: z.record(z.string(), z.unknown()).optional(),
    },
  );

  reg(
    'draw_batch',
    'Execute an atomic batch of low-token drawing ops on a layer. Ops: clear, pixels, line, rect, ellipse, polygon, bezier, fill, ascii (supports rle & mirrorX), gradient, dither_fill, outline, shade, replace_color, mirror, shift, flip, rotate90, copy_region, text, remove_bg.',
    {
      projectId: z.string().optional(),
      artboardId: z.string(),
      frameIndex: z.union([z.number().int().min(0), z.literal('new')]).optional(),
      layerId: z.string().optional(),
      layerName: z.string().optional(),
      createLayerIfMissing: z.boolean().optional(),
      palette: z.record(z.string(), z.string()).optional().describe('Local 1-char legend e.g. {"g":"#00e436","k":"#000"}'),
      ops: z.array(z.record(z.string(), z.unknown())),
      returnPreview: z.enum(['none', 'ascii', 'image']).optional(),
    },
  );

  reg(
    'paint_ascii',
    'Ultra-compact token-minimal ASCII sprite painter with optional RLE ("4.3a"), horizontal symmetry (mirrorX), autoOutlineColor, and autoShade ("top-left"). "." skips, "!" erases.',
    {
      projectId: z.string().optional(),
      artboardId: z.string(),
      frameIndex: z.union([z.number().int().min(0), z.literal('new')]).optional(),
      layerId: z.string().optional(),
      layerName: z.string().optional(),
      x: z.number().int().optional(),
      y: z.number().int().optional(),
      legend: z.record(z.string(), z.string()),
      rows: z.array(z.string()),
      rle: z.boolean().optional(),
      mirrorX: z.boolean().optional(),
      mirrorCenter: z.enum(['even', 'odd']).optional(),
      clearFirst: z.boolean().optional(),
      autoOutlineColor: z.string().optional(),
      autoShade: z.union([z.boolean(), z.enum(['top-left', 'top', 'top-right', 'left', 'right'])]).optional(),
      returnPreview: z.enum(['none', 'ascii', 'image']).optional(),
    },
  );

  reg(
    'batch_frames_draw',
    'Create/clone/draw multiple animation frames in one round-trip for ultra-fast animation authoring.',
    {
      projectId: z.string().optional(),
      artboardId: z.string(),
      palette: z.record(z.string(), z.string()).optional(),
      frames: z.array(
        z.object({
          frameIndex: z.number().int().min(0).optional(),
          cloneFrom: z.number().int().min(0).optional(),
          durationMs: z.number().int().min(20).optional(),
          layerId: z.string().optional(),
          layerName: z.string().optional(),
          ops: z.array(z.record(z.string(), z.unknown())),
        }),
      ),
      returnPreview: z.enum(['none', 'image']).optional(),
    },
  );

  reg(
    'composite_manage',
    'Place, batch-place, transform, arrange (grid/row/column/tile), or flatten other artboards inside a composite scene artboard.',
    {
      action: z.enum(['place', 'batch_place', 'update', 'remove', 'layout', 'flatten']),
      projectId: z.string().optional(),
      artboardId: z.string().describe('Target composite artboard ID or name'),
      sourceArtboardId: z.string().optional().describe('Child artboard ID or name'),
      instanceId: z.string().optional(),
      name: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      scale: z.number().int().min(1).optional(),
      flipX: z.boolean().optional(),
      flipY: z.boolean().optional(),
      rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
      opacity: z.number().min(0).max(1).optional(),
      visible: z.boolean().optional(),
      locked: z.boolean().optional(),
      zIndex: z.number().int().optional(),
      frameMode: z.enum(['fixed', 'animate']).optional(),
      frameIndex: z.number().int().min(0).optional(),
      instances: z.array(z.record(z.string(), z.unknown())).optional(),
      layoutMode: z.enum(['grid', 'row', 'column', 'tile']).optional(),
      instanceIds: z.array(z.string()).optional(),
      startX: z.number().optional(),
      startY: z.number().optional(),
      gapX: z.number().optional(),
      gapY: z.number().optional(),
      columns: z.number().int().min(1).optional(),
      keepInstances: z.boolean().optional(),
    },
  );

  reg(
    'inspect_artboard',
    'Inspect an artboard as compact summary, cropped RLE ASCII grid, upscaled PNG with coordinate ruler grid, or multi-frame contact_sheet.',
    {
      projectId: z.string().optional(),
      artboardId: z.string(),
      mode: z.enum(['summary', 'ascii', 'image', 'contact_sheet']).optional(),
      frameIndex: z.number().int().min(0).optional(),
      layerId: z.string().optional(),
      showGrid: z.boolean().optional(),
      scale: z.number().int().min(1).max(32).optional(),
      crop: z.boolean().optional(),
      rle: z.boolean().optional(),
      region: z
        .object({
          x: z.number().int().min(0),
          y: z.number().int().min(0),
          w: z.number().int().min(1),
          h: z.number().int().min(1),
        })
        .optional(),
    },
  );

  reg(
    'import_image',
    'Import PNG/JPEG/WebP from filePath, url, or base64 with optional background removal (auto, color-key, checkerboard, saliency), pixel-art downscaling, quantization, and dithering.',
    {
      projectId: z.string().optional(),
      filePath: z.string().optional(),
      url: z.string().optional(),
      base64: z.string().optional(),
      targetArtboardId: z.string().optional(),
      artboardName: z.string().optional(),
      layerName: z.string().optional(),
      frameIndex: z.number().int().min(0).optional(),
      removeBg: z.enum(['none', 'auto', 'color-key', 'checkerboard', 'saliency']).optional(),
      bgTolerance: z.number().min(1).max(100).optional(),
      bgColor: z.string().optional(),
      removeInteriorHoles: z.boolean().optional(),
      defringe: z.boolean().optional(),
      targetWidth: z.number().int().min(1).max(1024).optional(),
      targetHeight: z.number().int().min(1).max(1024).optional(),
      keepAspect: z.boolean().optional(),
      fit: z.enum(['contain', 'cover', 'stretch']).optional(),
      downscaleMode: z.enum(['area', 'nearest', 'mode']).optional(),
      maxColors: z.number().int().min(2).max(256).optional(),
      snapToPalette: z.boolean().optional(),
      dither: z.enum(['none', 'bayer', 'floyd-steinberg']).optional(),
      autoCrop: z.boolean().optional(),
      returnPreview: z.enum(['none', 'ascii', 'image']).optional(),
    },
  );

  reg(
    'remove_background',
    'Remove background from an existing artboard layer or all frames using auto, color-key, magic-wand, checkerboard, or saliency mode.',
    {
      projectId: z.string().optional(),
      artboardId: z.string(),
      frameIndex: z.number().int().min(0).optional(),
      layerId: z.string().optional(),
      allFrames: z.boolean().optional(),
      mode: z.enum(['auto', 'color-key', 'magic-wand', 'checkerboard', 'saliency']).optional(),
      tolerance: z.number().min(1).max(100).optional(),
      keyColor: z.string().optional(),
      seedPoints: z.array(z.tuple([z.number(), z.number()])).optional(),
      contiguous: z.boolean().optional(),
      removeInteriorHoles: z.boolean().optional(),
      defringe: z.boolean().optional(),
      erodeEdges: z.number().int().min(0).max(3).optional(),
      returnPreview: z.enum(['none', 'ascii', 'image']).optional(),
    },
  );

  reg(
    'export_artboard',
    'Export artboard or animation as PNG, Animated GIF, or Sprite Sheet (PNG + JSON). Saves to exports/ and optional outputPath.',
    {
      projectId: z.string().optional(),
      artboardId: z.string(),
      format: z.enum(['png', 'gif', 'spritesheet']).optional(),
      scale: z.number().int().min(1).max(32).optional(),
      frameIndex: z.number().int().min(0).optional(),
      tag: z.string().optional(),
      columns: z.number().int().min(1).optional(),
      padding: z.number().int().min(0).max(64).optional(),
      backgroundColor: z.string().optional(),
      outputPath: z.string().optional(),
      includeImage: z.boolean().optional(),
    },
  );

  reg(
    'history_manage',
    'Undo or redo the last change on an artboard.',
    {
      action: z.enum(['undo', 'redo']),
      projectId: z.string().optional(),
      artboardId: z.string(),
    },
  );

  server.registerResource(
    'sprite-maker-guide',
    'sprite-maker://guide',
    {
      title: 'SpriteForge AI Pixel Art Guide',
      description: 'Low-token workflows and conventions for drawing pixel art via MCP.',
      mimeType: 'text/markdown',
    },
    async () => ({
      contents: [
        {
          uri: 'sprite-maker://guide',
          text: `# SpriteForge Low-Token Pixel Art Guide
1. Reuse project palette keys or pass a compact 1-char legend in \`paint_ascii\` / \`draw_batch\`.
2. For symmetric characters, pass \`mirrorX: true\` + only the left half rows (+ \`rle: true\` like \`"4.3g"\`).
3. Use \`autoOutlineColor: "#140c1c"\` and \`autoShade: "top-left"\` inside \`paint_ascii\` or \`draw_batch\` so you don't paint shading/outlines manually.
4. Use \`batch_frames_draw\` with \`cloneFrom: 0\` + \`shift\`/\`pixels\` patches for smooth multi-frame animations in 1 call.
5. Use \`composite_manage\` to place multiple sprites onto a larger scene artboard (\`scale\`, \`flipX\`, \`rotation\`, \`frameMode: "animate"\`).
6. Inspect with \`inspect_artboard(mode: "ascii")\` for minimal tokens or \`mode: "image", showGrid: true\` / \`mode: "contact_sheet"\` for visual verification.`,
        },
      ],
    }),
  );

  server.registerPrompt(
    'pixel_art_workflow',
    {
      title: 'Low-Token Pixel Art Creation Workflow',
      description: 'Best-practice prompt template for drawing sprites, animations, and composite scenes.',
      argsSchema: {
        subject: z.string().describe('What sprite or scene to create'),
      },
    },
    async ({ subject }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Create pixel art for: ${subject}. Use project_manage to inspect palette, artboard_manage to create the canvas, paint_ascii (with rle, mirrorX when symmetric, autoOutlineColor, and autoShade) or draw_batch in a single call, batch_frames_draw if animated, and verify via inspect_artboard(mode="image", showGrid=true) or contact_sheet.`,
          },
        },
      ],
    }),
  );

  return server;
}
