#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  createSpriteMcpServer,
  LocalToolExecutor,
  type McpToolResponse,
  type ToolExecutor,
} from './mcp-tools.js';
import { readRuntimeInfo } from './runtime.js';
import { ProjectStore } from './store.js';

function resolveCurrentDir(): string {
  if (typeof __dirname === 'string') return __dirname;
  return path.dirname(fileURLToPath(import.meta.url));
}

const currentDir = resolveCurrentDir();

const explicitServerUrl = process.env.SPRITE_MAKER_SERVER_URL
  ? process.env.SPRITE_MAKER_SERVER_URL.replace(/\/$/, '')
  : null;

const dataDir =
  process.env.SPRITE_MAKER_DATA_DIR ??
  path.resolve(currentDir, '../../../data');

let localExecutorPromise: Promise<LocalToolExecutor> | null = null;

async function getLocalExecutor(): Promise<LocalToolExecutor> {
  if (!localExecutorPromise) {
    localExecutorPromise = (async () => {
      const store = new ProjectStore(dataDir);
      await store.init();
      return new LocalToolExecutor(store);
    })();
  }
  return localExecutorPromise;
}

async function resolveLiveServerUrl(): Promise<string | null> {
  if (explicitServerUrl) {
    try {
      const resp = await fetch(`${explicitServerUrl}/api/health`, {
        signal: AbortSignal.timeout(400),
      });
      if (resp.ok) return explicitServerUrl;
    } catch {
      return null;
    }
    return null;
  }

  const runtime = await readRuntimeInfo(dataDir);
  if (!runtime?.url) return null;

  try {
    const resp = await fetch(`${runtime.url}/api/health`, {
      signal: AbortSignal.timeout(400),
    });
    if (resp.ok) return runtime.url;
  } catch {
    return null;
  }
  return null;
}

class HybridToolExecutor implements ToolExecutor {
  async execute(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<McpToolResponse> {
    const liveUrl = await resolveLiveServerUrl();
    if (liveUrl) {
      try {
        const resp = await fetch(`${liveUrl}/api/mcp/exec`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ toolName, args }),
          signal: AbortSignal.timeout(30000),
        });
        if (resp.ok) {
          return (await resp.json()) as McpToolResponse;
        }
      } catch (err) {
        console.error('Live server MCP proxy fallback to local store:', err);
      }
    }

    const local = await getLocalExecutor();
    return local.execute(toolName, args);
  }
}

async function main() {
  const executor = new HybridToolExecutor();
  const mcpServer = createSpriteMcpServer(executor);
  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
}

main().catch((err) => {
  console.error('SpriteForge stdio MCP fatal error:', err);
  process.exit(1);
});
