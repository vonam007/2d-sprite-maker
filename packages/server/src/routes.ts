import path from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  compositeArtboardFrame,
  computeCompositeTimeline,
  encodeAnimatedGif,
  packSpriteSheet,
  parseColor,
  PixelBuffer,
  pixelateAndQuantize,
  PRESET_PALETTES,
  type BgRemovalOptions,
  type PaletteColor,
  type ProjectBundle,
  type RGBA,
} from '@sprite-maker/core';
import express, { type Router } from 'express';
import { decodeImageToBuffer, encodeBufferToPng } from './image-io.js';
import {
  createSpriteMcpServer,
  LocalToolExecutor,
} from './mcp-tools.js';
import type { ProjectStore } from './store.js';

export function createApiRouter(
  store: ProjectStore,
  opts?: string | { baseUrl?: string; port?: number },
): Router {
  const resolved = typeof opts === 'string' ? { baseUrl: opts } : (opts ?? {});
  const router = express.Router();
  const executor = new LocalToolExecutor(store, resolved.baseUrl);

  router.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      projects: store.listProjects().length,
      port: resolved.port,
      timestamp: Date.now(),
    });
  });

  router.get('/api/runtime', (_req, res) => {
    res.json({
      dataDir: store.dataDir,
      port: resolved.port,
      baseUrl: resolved.baseUrl,
      mode: 'stdio-primary',
    });
  });

  router.get('/api/palettes/presets', (_req, res) => {
    res.json({ presets: PRESET_PALETTES });
  });

  router.get('/api/mcp/activity', (_req, res) => {
    res.json({ activity: store.getMcpActivity() });
  });

  // Live bridge endpoint used by stdio MCP server when server is running
  router.post('/api/mcp/exec', async (req, res) => {
    try {
      const { toolName, args } = req.body ?? {};
      if (!toolName || typeof toolName !== 'string') {
        res.status(400).json({ error: 'toolName is required' });
        return;
      }
      const result = await executor.execute(toolName, args ?? {});
      res.json(result);
    } catch (err) {
      res.status(500).json({
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: err instanceof Error ? err.message : String(err),
            }),
          },
        ],
      });
    }
  });

  // Streamable HTTP MCP Endpoint (stateless per request)
  router.post('/mcp', async (req, res) => {
    const mcpServer = createSpriteMcpServer(executor);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    res.on('close', () => {
      void transport.close();
      void mcpServer.close();
    });
    await mcpServer.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  router.get('/mcp', (_req, res) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed; use POST /mcp' },
      id: null,
    });
  });

  router.delete('/mcp', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  // ---- Projects ----

  router.get('/api/projects', (_req, res) => {
    res.json({ projects: store.listProjects() });
  });

  router.post('/api/projects', async (req, res) => {
    try {
      const project = await store.createProject(req.body ?? {});
      res.status(201).json({ project });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.get('/api/projects/:pid', (req, res) => {
    try {
      const project = store.requireProject(req.params.pid);
      const artboards = store.listArtboards(req.params.pid);
      res.json({ project, artboards });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  router.patch('/api/projects/:pid', async (req, res) => {
    try {
      const project = await store.updateProject(req.params.pid, req.body ?? {});
      res.json({ project });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.delete('/api/projects/:pid', async (req, res) => {
    try {
      await store.deleteProject(req.params.pid);
      res.json({ ok: true });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  router.put('/api/projects/:pid/palette', async (req, res) => {
    try {
      const { palette, preset } = req.body ?? {};
      const project = preset
        ? await store.applyPresetPalette(req.params.pid, String(preset))
        : await store.setProjectPalette(req.params.pid, palette as PaletteColor[]);
      res.json({ project });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.get('/api/projects/:pid/export-bundle', (req, res) => {
    try {
      const bundle = store.exportProjectBundle(req.params.pid);
      res.setHeader('Content-Type', 'application/json');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${bundle.project.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.spriteproj.json"`,
      );
      res.send(JSON.stringify(bundle, null, 2));
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/import-bundle', async (req, res) => {
    try {
      const project = await store.importProjectBundle(req.body as ProjectBundle);
      res.status(201).json({ project });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---- Artboards ----

  router.post('/api/projects/:pid/artboards', async (req, res) => {
    try {
      const artboard = await store.createArtboard(req.params.pid, req.body ?? {});
      res.status(201).json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.patch('/api/projects/:pid/artboards/:aid', async (req, res) => {
    try {
      const artboard = await store.updateArtboard(
        req.params.pid,
        req.params.aid,
        req.body ?? {},
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/resize', async (req, res) => {
    try {
      const { width, height, anchor } = req.body ?? {};
      const artboard = await store.resizeArtboard(
        req.params.pid,
        req.params.aid,
        Number(width),
        Number(height),
        anchor,
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/duplicate', async (req, res) => {
    try {
      const artboard = await store.duplicateArtboard(
        req.params.pid,
        req.params.aid,
        req.body?.name,
      );
      res.status(201).json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.delete('/api/projects/:pid/artboards/:aid', async (req, res) => {
    try {
      await store.deleteArtboard(req.params.pid, req.params.aid);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---- History ----

  router.post('/api/projects/:pid/artboards/:aid/undo', async (req, res) => {
    try {
      const artboard = await store.undo(req.params.pid, req.params.aid);
      res.json({ artboard, history: store.getHistoryState(req.params.aid) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/redo', async (req, res) => {
    try {
      const artboard = await store.redo(req.params.pid, req.params.aid);
      res.json({ artboard, history: store.getHistoryState(req.params.aid) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---- Layers & Drawing ----

  router.post('/api/projects/:pid/artboards/:aid/layers', async (req, res) => {
    try {
      const result = await store.addLayer(req.params.pid, req.params.aid, req.body ?? {});
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.patch('/api/projects/:pid/artboards/:aid/frames/:fi/layers/:lid', async (req, res) => {
    try {
      const artboard = await store.updateLayer(
        req.params.pid,
        req.params.aid,
        Number(req.params.fi),
        req.params.lid,
        req.body ?? {},
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.put('/api/projects/:pid/artboards/:aid/frames/:fi/layers/:lid/pixels', async (req, res) => {
    try {
      const artboard = await store.setLayerPixels(
        req.params.pid,
        req.params.aid,
        Number(req.params.fi),
        req.params.lid,
        String(req.body?.pixels ?? ''),
        { recordHistory: req.body?.recordHistory !== false },
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.delete('/api/projects/:pid/artboards/:aid/frames/:fi/layers/:lid', async (req, res) => {
    try {
      const artboard = await store.deleteLayer(
        req.params.pid,
        req.params.aid,
        Number(req.params.fi),
        req.params.lid,
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/frames/:fi/layers/reorder', async (req, res) => {
    try {
      const artboard = await store.reorderLayers(
        req.params.pid,
        req.params.aid,
        Number(req.params.fi),
        Array.isArray(req.body?.orderIds) ? req.body.orderIds : [],
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/frames/:fi/layers/:lid/duplicate', async (req, res) => {
    try {
      const artboard = await store.duplicateLayer(
        req.params.pid,
        req.params.aid,
        Number(req.params.fi),
        req.params.lid,
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/frames/:fi/layers/:lid/merge-down', async (req, res) => {
    try {
      const artboard = await store.mergeLayerDown(
        req.params.pid,
        req.params.aid,
        Number(req.params.fi),
        req.params.lid,
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/draw-batch', async (req, res) => {
    try {
      const result = await store.drawBatch(req.params.pid, req.params.aid, req.body ?? {});
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---- Frames & Animation ----

  router.post('/api/projects/:pid/artboards/:aid/frames', async (req, res) => {
    try {
      const result = await store.addFrame(req.params.pid, req.params.aid, req.body ?? {});
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/frames/:fi/duplicate', async (req, res) => {
    try {
      const result = await store.duplicateFrame(
        req.params.pid,
        req.params.aid,
        Number(req.params.fi),
      );
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.patch('/api/projects/:pid/artboards/:aid/frames/:fi', async (req, res) => {
    try {
      const artboard = await store.updateFrame(
        req.params.pid,
        req.params.aid,
        Number(req.params.fi),
        req.body ?? {},
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.delete('/api/projects/:pid/artboards/:aid/frames/:fi', async (req, res) => {
    try {
      const artboard = await store.deleteFrame(
        req.params.pid,
        req.params.aid,
        Number(req.params.fi),
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/frames/reorder', async (req, res) => {
    try {
      const artboard = await store.reorderFrames(
        req.params.pid,
        req.params.aid,
        Number(req.body?.fromIndex),
        Number(req.body?.toIndex),
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.put('/api/projects/:pid/artboards/:aid/tags', async (req, res) => {
    try {
      const artboard = await store.setAnimationTags(
        req.params.pid,
        req.params.aid,
        Array.isArray(req.body?.tags) ? req.body.tags : [],
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/generate-animation', async (req, res) => {
    try {
      const artboard = await store.generateAnimation(
        req.params.pid,
        req.params.aid,
        req.body ?? {},
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---- Composite Instances ----

  router.post('/api/projects/:pid/artboards/:aid/instances', async (req, res) => {
    try {
      const result = await store.placeInstance(
        req.params.pid,
        req.params.aid,
        req.body ?? {},
      );
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.patch('/api/projects/:pid/artboards/:aid/instances/:iid', async (req, res) => {
    try {
      const artboard = await store.updateInstance(
        req.params.pid,
        req.params.aid,
        req.params.iid,
        req.body ?? {},
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.delete('/api/projects/:pid/artboards/:aid/instances/:iid', async (req, res) => {
    try {
      const artboard = await store.removeInstance(
        req.params.pid,
        req.params.aid,
        req.params.iid,
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/instances/layout', async (req, res) => {
    try {
      const artboard = await store.layoutInstances(
        req.params.pid,
        req.params.aid,
        req.body ?? {},
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/flatten-composite', async (req, res) => {
    try {
      const artboard = await store.flattenComposite(
        req.params.pid,
        req.params.aid,
        Number(req.body?.frameIndex ?? 0),
        Boolean(req.body?.keepInstances),
      );
      res.json({ artboard });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---- Image Import & Background Removal ----

  router.post('/api/projects/:pid/import-image/preview', async (req, res) => {
    try {
      const proj = store.requireProject(req.params.pid);
      const {
        base64,
        url,
        filePath,
        removeBg,
        bgTolerance,
        bgColor,
        removeInteriorHoles,
        defringe,
        erodeEdges,
        targetWidth,
        targetHeight,
        keepAspect,
        fit,
        downscaleMode,
        maxColors,
        snapToPalette,
        customPaletteHexes,
        dither,
        autoCrop,
      } = req.body ?? {};

      const srcBuf = await decodeImageToBuffer({ base64, url, filePath });
      const bgMode = removeBg ?? 'none';
      const bgOpts: BgRemovalOptions | undefined =
        bgMode !== 'none' && bgMode !== 'ai'
          ? {
              mode: bgMode,
              tolerance: typeof bgTolerance === 'number' ? bgTolerance : 24,
              keyColor: bgColor || undefined,
              removeInteriorHoles: removeInteriorHoles !== false,
              defringe: defringe !== false,
              erodeEdges: typeof erodeEdges === 'number' ? erodeEdges : 0,
            }
          : undefined;

      let snapPalette: RGBA[] | undefined;
      if (Array.isArray(customPaletteHexes) && customPaletteHexes.length > 0) {
        snapPalette = customPaletteHexes
          .map((h: string) => parseColor(h))
          .filter((c): c is RGBA => c !== null);
      } else if (snapToPalette) {
        snapPalette = proj.palette
          .map((c) => parseColor(c.hex))
          .filter((c): c is RGBA => c !== null);
      }

      const result = pixelateAndQuantize(srcBuf, {
        targetWidth: typeof targetWidth === 'number' ? targetWidth : undefined,
        targetHeight: typeof targetHeight === 'number' ? targetHeight : undefined,
        keepAspect: keepAspect !== false,
        fit: fit ?? 'contain',
        downscaleMode: downscaleMode ?? 'area',
        maxColors: typeof maxColors === 'number' ? maxColors : undefined,
        snapPalette,
        dither: dither ?? 'none',
        autoCrop: Boolean(autoCrop),
        removeBg: bgOpts,
      });

      res.json({
        width: result.buffer.width,
        height: result.buffer.height,
        sourceWidth: srcBuf.width,
        sourceHeight: srcBuf.height,
        pixels: result.buffer.toEncoded(),
        extractedPalette: result.extractedPalette,
        bgRemovedPixels: result.bgRemovedPixels,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/import-image/commit', async (req, res) => {
    try {
      const {
        width,
        height,
        pixels,
        targetArtboardId,
        artboardName,
        layerName,
        frameIndex,
      } = req.body ?? {};

      if (targetArtboardId) {
        const ab = store.requireArtboard(req.params.pid, targetArtboardId);
        const fi = Number(frameIndex ?? 0);
        const added = await store.addLayer(req.params.pid, ab.id, {
          frameIndex: fi,
          name: layerName || 'Imported',
        });
        const srcBuf = PixelBuffer.fromEncoded(Number(width), Number(height), String(pixels ?? ''));
        const fitBuf = PixelBuffer.create(ab.width, ab.height);
        fitBuf.blit(srcBuf, 0, 0, { blend: false });
        const updated = await store.setLayerPixels(
          req.params.pid,
          ab.id,
          fi,
          added.layerId,
          fitBuf.toEncoded(),
        );
        res.status(201).json({ artboard: updated, layerId: added.layerId });
      } else {
        const created = await store.createArtboard(req.params.pid, {
          name: artboardName || 'Imported Sprite',
          kind: 'sprite',
          width: Number(width),
          height: Number(height),
          initialLayerName: layerName || 'Imported',
        });
        const lid = created.frames[0].layers[0].id;
        const updated = await store.setLayerPixels(
          req.params.pid,
          created.id,
          0,
          lid,
          String(pixels ?? ''),
          { recordHistory: false },
        );
        res.status(201).json({ artboard: updated, layerId: lid });
      }
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/api/projects/:pid/artboards/:aid/remove-background', async (req, res) => {
    try {
      const {
        frameIndex,
        layerId,
        allFrames,
        mode,
        tolerance,
        keyColor,
        seedPoints,
        contiguous,
        removeInteriorHoles,
        defringe,
        erodeEdges,
      } = req.body ?? {};

      const result = await store.removeBackground(req.params.pid, req.params.aid, {
        frameIndex: typeof frameIndex === 'number' ? frameIndex : 0,
        layerId,
        allFrames: Boolean(allFrames),
        bgOptions: {
          mode: mode ?? 'auto',
          tolerance: typeof tolerance === 'number' ? tolerance : 24,
          keyColor,
          seedPoints,
          contiguous: contiguous !== false,
          removeInteriorHoles: removeInteriorHoles !== false,
          defringe: defringe !== false,
          erodeEdges: typeof erodeEdges === 'number' ? erodeEdges : 0,
        },
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---- Exports ----

  router.get('/api/projects/:pid/artboards/:aid/export', async (req, res) => {
    try {
      const pid = req.params.pid;
      const aid = req.params.aid;
      const ab = store.requireArtboard(pid, aid);
      const abMap = store.getArtboardMap(pid);
      const format = String(req.query.format ?? 'png').toLowerCase();
      const scale = Math.max(1, Math.min(32, Math.round(Number(req.query.scale ?? 1))));
      const bgColor = typeof req.query.bg === 'string' && req.query.bg ? req.query.bg : undefined;
      const frameIndex = Number(req.query.frameIndex ?? 0);
      const safeName = ab.name.replace(/[^a-zA-Z0-9_-]/g, '_');

      if (format === 'png') {
        const buf = store.getCompositeBuffer(pid, aid, frameIndex, {
          backgroundColor: bgColor,
          includeBackgroundColor: true,
        });
        const png = await encodeBufferToPng(buf, { scale, backgroundColor: bgColor });
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}_${scale}x.png"`);
        res.send(png);
        return;
      }

      const seq =
        ab.kind === 'composite' && ab.frames.length <= 1
          ? computeCompositeTimeline(ab, (id) => abMap.get(id), 60).map((t, i) => ({
              name: `frame_${i}`,
              durationMs: t.durationMs,
              buffer: compositeArtboardFrame(ab, t.frameIndex, (id) => abMap.get(id), {
                timeMs: t.timeMs,
                backgroundColor: bgColor,
                includeBackgroundColor: true,
              }),
            }))
          : ab.frames.map((f, i) => ({
              name: f.name ?? `frame_${i}`,
              durationMs: f.durationMs,
              buffer: compositeArtboardFrame(ab, i, (id) => abMap.get(id), {
                backgroundColor: bgColor,
                includeBackgroundColor: true,
              }),
            }));

      if (format === 'gif') {
        const gif = encodeAnimatedGif(seq, { scale, backgroundColor: bgColor });
        res.setHeader('Content-Type', 'image/gif');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}_${scale}x.gif"`);
        res.send(Buffer.from(gif));
        return;
      }

      if (format === 'spritesheet' || format === 'spritesheet-json') {
        const columns = Number(req.query.columns ?? seq.length);
        const padding = Number(req.query.padding ?? 0);
        const packed = packSpriteSheet(seq, {
          artboardId: ab.id,
          artboardName: ab.name,
          columns,
          padding,
          scale,
          tags: ab.tags,
        });
        if (format === 'spritesheet-json') {
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Content-Disposition', `attachment; filename="${safeName}_sheet.json"`);
          res.send(JSON.stringify(packed.metadata, null, 2));
          return;
        }
        const png = await encodeBufferToPng(packed.buffer, { scale: 1 });
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}_sheet_${scale}x.png"`);
        res.send(png);
        return;
      }

      res.status(400).json({ error: `Unsupported format: ${format}` });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.get('/api/exports/:filename', (req, res) => {
    const safe = path.basename(req.params.filename);
    res.sendFile(path.join(store.exportsDir, safe));
  });

  return router;
}
