import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type Express } from 'express';
import type { WebSocketServer } from 'ws';
import { createSpriteMcpServer, LocalToolExecutor } from './mcp-tools.js';
import { createApiRouter } from './routes.js';
import { removeRuntimeInfo, writeRuntimeInfo } from './runtime.js';
import { ProjectStore } from './store.js';
import { attachWebSocketHub } from './ws.js';

export { createSpriteMcpServer, LocalToolExecutor, createApiRouter, ProjectStore };

function resolveCurrentDir(): string {
  if (typeof __dirname === 'string') return __dirname;
  return path.dirname(fileURLToPath(import.meta.url));
}

export interface SpriteServerHandle {
  port: number;
  host: string;
  baseUrl: string;
  dataDir: string;
  store: ProjectStore;
  app: Express;
  httpServer: http.Server;
  wss: WebSocketServer;
  close: () => Promise<void>;
}

export async function startServer(opts: {
  port?: number;
  host?: string;
  dataDir?: string;
  webDistDir?: string;
  seedDemo?: boolean;
  writeRuntimeFile?: boolean;
} = {}): Promise<SpriteServerHandle> {
  const currentDir = resolveCurrentDir();
  const requestedPort =
    opts.port !== undefined ? opts.port : Number(process.env.PORT ?? 3456);
  const host = opts.host ?? process.env.HOST ?? '127.0.0.1';
  const dataDir =
    opts.dataDir ??
    process.env.SPRITE_MAKER_DATA_DIR ??
    path.resolve(currentDir, '../../../data');

  const store = new ProjectStore(dataDir, { seedDemo: opts.seedDemo });
  await store.init();

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '50mb' }));

  const httpServer = http.createServer(app);
  const wss = attachWebSocketHub(httpServer, store);

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(requestedPort, host, () => {
      httpServer.removeListener('error', reject);
      resolve();
    });
  });

  const addr = httpServer.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  const baseUrl = `http://${host}:${actualPort}`;

  app.use(createApiRouter(store, { baseUrl, port: actualPort }));

  const webDist = opts.webDistDir ?? path.resolve(currentDir, '../../web/dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/mcp') ||
        req.path.startsWith('/ws')
      ) {
        next();
        return;
      }
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  const shouldWriteRuntime = opts.writeRuntimeFile !== false;
  if (shouldWriteRuntime) {
    await writeRuntimeInfo({
      pid: process.pid,
      port: actualPort,
      host,
      url: baseUrl,
      dataDir: store.dataDir,
      startedAt: Date.now(),
    });
  }

  console.error(`SpriteForge server listening on ${baseUrl}`);

  return {
    port: actualPort,
    host,
    baseUrl,
    dataDir: store.dataDir,
    store,
    app,
    httpServer,
    wss,
    close: async () => {
      if (shouldWriteRuntime) {
        await removeRuntimeInfo(store.dataDir, process.pid);
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

const isCliEntry = (() => {
  if (!process.argv[1]) return false;
  const base = path.basename(process.argv[1]);
  return base === 'index.js' || base === 'index.ts';
})();

if (isCliEntry) {
  startServer().catch((err) => {
    console.error('Failed starting SpriteForge server:', err);
    process.exit(1);
  });
}
