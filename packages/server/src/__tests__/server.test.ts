import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from '../index.js';
import { LocalToolExecutor } from '../mcp-tools.js';
import { ProjectStore } from '../store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverPkgRoot = path.resolve(__dirname, '../..');

function parseTextResult(res: { content: Array<{ type: string; text?: string }> }) {
  const txt = res.content.find((c) => c.type === 'text')?.text ?? '{}';
  return JSON.parse(txt);
}

describe('@sprite-maker/server', () => {
  let tmpDir: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sprite-maker-test-'));
  });

  afterAll(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('persists projects and artboards to disk and reloads cleanly with undo/redo', async () => {
    const dataDir = path.join(tmpDir, 'store-persist');
    const store1 = new ProjectStore(dataDir, { seedDemo: true });
    await store1.init();

    const projects = store1.listProjects();
    expect(projects.length).toBe(1);
    const starter = projects[0];
    const abs = store1.listArtboards(starter.id);
    expect(abs.length).toBe(4); // Slime, Pine Tree, Gold Coin, Meadow Scene

    const hero = await store1.createArtboard(starter.id, {
      name: 'Hero',
      kind: 'sprite',
      width: 16,
      height: 16,
    });
    await store1.drawBatch(starter.id, hero.id, {
      ops: [{ op: 'rect', x: 2, y: 2, w: 4, h: 4, color: '#ff004d', fill: true }],
    });

    // Reload from fresh ProjectStore instance
    const store2 = new ProjectStore(dataDir, { seedDemo: false });
    await store2.init();
    const reloadedHero = store2.requireArtboard(starter.id, hero.id);
    expect(reloadedHero.name).toBe('Hero');
    expect(reloadedHero.frames[0].layers[0].pixels.startsWith('rle1:')).toBe(true);

    // Undo / Redo on store1
    const undone = await store1.undo(starter.id, hero.id);
    expect(undone.frames[0].layers[0].pixels).toBe('');
    const redone = await store1.redo(starter.id, hero.id);
    expect(redone.frames[0].layers[0].pixels.startsWith('rle1:')).toBe(true);
  });

  it('runs complete MCP workflow: paint_ascii, animation, composite, image import + BG removal, and exports', async () => {
    const dataDir = path.join(tmpDir, 'mcp-workflow');
    const store = new ProjectStore(dataDir, { seedDemo: false });
    await store.init();
    const exec = new LocalToolExecutor(store, 'http://localhost:3456');

    const projRes = parseTextResult(
      await exec.execute('project_manage', {
        action: 'create',
        name: 'Dungeon Pack',
        presetPalette: 'sweetie16',
      }),
    );
    const pid = projRes.project.id as string;

    const knightRes = parseTextResult(
      await exec.execute('artboard_manage', {
        action: 'create',
        projectId: pid,
        name: 'Knight',
        kind: 'sprite',
        width: 16,
        height: 16,
      }),
    );
    const knightId = knightRes.artboard.id as string;

    // Paint symmetric sprite with RLE + autoOutline + autoShade
    const paintRes = parseTextResult(
      await exec.execute('paint_ascii', {
        projectId: pid,
        artboardId: knightId,
        x: 3,
        y: 2,
        rle: true,
        mirrorX: true,
        mirrorCenter: 'even',
        legend: { s: '#94b0c2', f: '#ffcd75', e: '#1a1c2c' },
        rows: ['2.3s', '1.4s', '1.sfsfe', '1.4s', '2.3s', '2.s.2s'],
        autoOutlineColor: '#1a1c2c',
        autoShade: 'top-left',
        returnPreview: 'ascii',
      }),
    );
    expect(paintRes.changedPixels).toBeGreaterThan(20);
    expect(paintRes.ascii.rows.length).toBeGreaterThan(4);

    // Batch draw multiple animation frames
    const animRes = parseTextResult(
      await exec.execute('batch_frames_draw', {
        projectId: pid,
        artboardId: knightId,
        frames: [
          { frameIndex: 1, cloneFrom: 0, durationMs: 120, ops: [{ op: 'shift', dx: 0, dy: -1 }] },
          { frameIndex: 2, cloneFrom: 0, durationMs: 120, ops: [{ op: 'shift', dx: 0, dy: 1 }] },
        ],
        returnPreview: 'image',
      }),
    );
    expect(animRes.frameCount).toBe(3);

    // Inspect PNG with coordinate grid + contact sheet
    const imgInspect = await exec.execute('inspect_artboard', {
      projectId: pid,
      artboardId: knightId,
      mode: 'image',
      showGrid: true,
    });
    expect(imgInspect.content.some((c) => c.type === 'image')).toBe(true);

    // Create composite scene + place instances + check cycle guard
    const sceneRes = parseTextResult(
      await exec.execute('artboard_manage', {
        action: 'create',
        projectId: pid,
        name: 'Battlefield',
        kind: 'composite',
        width: 64,
        height: 48,
      }),
    );
    const sceneId = sceneRes.artboard.id as string;

    const placed = parseTextResult(
      await exec.execute('composite_manage', {
        action: 'batch_place',
        projectId: pid,
        artboardId: sceneId,
        instances: [
          { sourceArtboardId: knightId, x: 8, y: 12, scale: 2, frameMode: 'animate' },
          { sourceArtboardId: knightId, x: 36, y: 12, scale: 2, flipX: true, frameMode: 'animate' },
        ],
      }),
    );
    expect(placed.instanceCount).toBe(2);

    // Cycle detection check
    const cycleErr = await exec.execute('composite_manage', {
      action: 'place',
      projectId: pid,
      artboardId: knightId,
      sourceArtboardId: sceneId,
    });
    expect(cycleErr.isError).toBe(true);

    // Create synthetic JPEG with solid white background & red center icon, then import with BG removal
    const imgW = 48;
    const imgH = 48;
    const raw = Buffer.alloc(imgW * imgH * 4);
    for (let y = 0; y < imgH; y++) {
      for (let x = 0; x < imgW; x++) {
        const o = (y * imgW + x) * 4;
        const inBox = x >= 12 && x < 36 && y >= 12 && y < 36;
        raw[o] = inBox ? 220 : 250;
        raw[o + 1] = inBox ? 45 : 250;
        raw[o + 2] = inBox ? 60 : 250;
        raw[o + 3] = 255;
      }
    }
    const jpgPath = path.join(tmpDir, 'badge.jpg');
    const encodedJpg = jpeg.encode({ data: raw, width: imgW, height: imgH }, 90);
    await fs.writeFile(jpgPath, encodedJpg.data);

    const impRes = parseTextResult(
      await exec.execute('import_image', {
        projectId: pid,
        filePath: jpgPath,
        removeBg: 'auto',
        bgTolerance: 24,
        targetWidth: 16,
        targetHeight: 16,
        maxColors: 8,
        artboardName: 'Badge',
        returnPreview: 'ascii',
      }),
    );
    expect(impRes.artboard.width).toBe(16);
    expect(impRes.bgRemovedPixels).toBeGreaterThan(100);

    // Exports: PNG, GIF, Spritesheet
    const pngExp = parseTextResult(
      await exec.execute('export_artboard', {
        projectId: pid,
        artboardId: knightId,
        format: 'png',
        scale: 4,
      }),
    );
    const pngBytes = await fs.readFile(pngExp.filePath);
    expect(pngBytes.slice(0, 4).toString('hex')).toBe('89504e47');

    const gifExp = parseTextResult(
      await exec.execute('export_artboard', {
        projectId: pid,
        artboardId: knightId,
        format: 'gif',
        scale: 2,
      }),
    );
    const gifBytes = await fs.readFile(gifExp.filePath);
    expect(gifBytes.slice(0, 6).toString('ascii')).toBe('GIF89a');

    const sheetExp = parseTextResult(
      await exec.execute('export_artboard', {
        projectId: pid,
        artboardId: knightId,
        format: 'spritesheet',
        columns: 3,
        padding: 2,
        scale: 2,
      }),
    );
    expect(sheetExp.metadata.frames.length).toBe(3);
  });

  it('serves REST + Streamable HTTP /mcp endpoints cleanly', async () => {
    const dataDir = path.join(tmpDir, 'http-server');
    const srv = await startServer({ port: 0, dataDir, seedDemo: true });
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const health = await fetch(`${base}/api/health`).then((r) => r.json());
      expect(health.ok).toBe(true);

      const initResp = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'vitest', version: '1.0' },
          },
        }),
      });
      expect(initResp.ok).toBe(true);

      const listResp = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/list',
          params: {},
        }),
      });
      const listText = await listResp.text();
      expect(listText).toContain('draw_batch');
      expect(listText).toContain('paint_ascii');
      expect(listText).toContain('import_image');
      expect(listText).toContain('remove_background');
    } finally {
      await srv.close();
    }
  });

  it('speaks valid MCP JSON-RPC over stdio transport and exposes all 13 tools', async () => {
    const dataDir = path.join(tmpDir, 'stdio-mcp');
    const tsxBin = path.resolve(serverPkgRoot, '../../node_modules/.bin/tsx');
    const entry = path.resolve(serverPkgRoot, 'src/mcp-stdio.ts');

    const child = spawn(tsxBin, [entry], {
      cwd: serverPkgRoot,
      env: {
        ...process.env,
        SPRITE_MAKER_DATA_DIR: dataDir,
        SPRITE_MAKER_SERVER_URL: 'http://127.0.0.1:59999', // force local fallback
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const responses = new Map<number, any>();
    let buffer = '';
    const waiters = new Map<number, (msg: any) => void>();

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const msg = JSON.parse(trimmed);
        if (typeof msg.id === 'number') {
          responses.set(msg.id, msg);
          waiters.get(msg.id)?.(msg);
        }
      }
    });

    const sendRpc = (id: number | null, method: string, params: unknown) => {
      const payload =
        id === null
          ? { jsonrpc: '2.0', method, params }
          : { jsonrpc: '2.0', id, method, params };
      child.stdin.write(JSON.stringify(payload) + '\n');
    };

    const waitFor = (id: number) =>
      new Promise<any>((resolve, reject) => {
        if (responses.has(id)) return resolve(responses.get(id));
        const timer = setTimeout(() => reject(new Error(`Timeout waiting for rpc id ${id}`)), 10000);
        waiters.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
      });

    try {
      sendRpc(1, 'initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'vitest-stdio', version: '1.0' },
      });
      const initRes = await waitFor(1);
      expect(initRes.result.serverInfo.name).toBe('sprite-maker');

      sendRpc(null, 'notifications/initialized', {});
      sendRpc(2, 'tools/list', {});
      const listRes = await waitFor(2);
      expect(listRes.result.tools.length).toBe(13);

      sendRpc(3, 'tools/call', {
        name: 'project_manage',
        arguments: { action: 'list' },
      });
      const callRes = await waitFor(3);
      const parsed = JSON.parse(callRes.result.content[0].text);
      expect(parsed.projects.length).toBe(1);
    } finally {
      child.kill();
    }
  }, 15000);

  it('auto-discovers ephemeral port server via .runtime.json in stdio MCP without fixed ports', async () => {
    const dataDir = path.join(tmpDir, 'runtime-bridge');
    const srv = await startServer({ port: 0, dataDir, seedDemo: false });
    const runtimeFile = path.join(dataDir, '.runtime.json');

    const runtimeJson = JSON.parse(await fs.readFile(runtimeFile, 'utf8'));
    expect(runtimeJson.port).toBe(srv.port);
    expect(runtimeJson.url).toBe(`http://127.0.0.1:${srv.port}`);

    const tsxBin = path.resolve(serverPkgRoot, '../../node_modules/.bin/tsx');
    const entry = path.resolve(serverPkgRoot, 'src/mcp-stdio.ts');
    const env: NodeJS.ProcessEnv = { ...process.env, SPRITE_MAKER_DATA_DIR: dataDir };
    delete env.SPRITE_MAKER_SERVER_URL;

    const child = spawn(tsxBin, [entry], {
      cwd: serverPkgRoot,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const responses = new Map<number, any>();
    let buffer = '';
    const waiters = new Map<number, (msg: any) => void>();

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const msg = JSON.parse(trimmed);
        if (typeof msg.id === 'number') {
          responses.set(msg.id, msg);
          waiters.get(msg.id)?.(msg);
        }
      }
    });

    const sendRpc = (id: number | null, method: string, params: unknown) => {
      const payload =
        id === null
          ? { jsonrpc: '2.0', method, params }
          : { jsonrpc: '2.0', id, method, params };
      child.stdin.write(JSON.stringify(payload) + '\n');
    };

    const waitFor = (id: number) =>
      new Promise<any>((resolve, reject) => {
        if (responses.has(id)) return resolve(responses.get(id));
        const timer = setTimeout(() => reject(new Error(`Timeout waiting for rpc id ${id}`)), 10000);
        waiters.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
      });

    try {
      sendRpc(1, 'initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'vitest-bridge', version: '1.0' },
      });
      await waitFor(1);
      sendRpc(null, 'notifications/initialized', {});
      sendRpc(2, 'tools/call', {
        name: 'project_manage',
        arguments: { action: 'create', name: 'Live Bridged Project' },
      });
      const callRes = await waitFor(2);
      const parsed = JSON.parse(callRes.result.content[0].text);
      expect(parsed.project.name).toBe('Live Bridged Project');

      // Live running server in-memory store received it immediately!
      const apiProjects = await fetch(`http://127.0.0.1:${srv.port}/api/projects`).then((r) => r.json());
      expect(apiProjects.projects.some((p: any) => p.name === 'Live Bridged Project')).toBe(true);
    } finally {
      child.kill();
      await srv.close();
      await expect(fs.stat(runtimeFile)).rejects.toThrow();
    }
  }, 15000);
});
