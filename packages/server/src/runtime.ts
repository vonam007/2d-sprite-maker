import fs from 'node:fs/promises';
import path from 'node:path';

export interface RuntimeInfo {
  pid: number;
  port: number;
  host: string;
  url: string;
  dataDir: string;
  startedAt: number;
}

export function runtimeFilePath(dataDir: string): string {
  return path.join(path.resolve(dataDir), '.runtime.json');
}

export async function writeRuntimeInfo(info: RuntimeInfo): Promise<void> {
  const target = runtimeFilePath(info.dataDir);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(info, null, 2), 'utf8');
  await fs.rename(tmp, target);
}

export async function readRuntimeInfo(
  dataDir: string,
): Promise<RuntimeInfo | null> {
  try {
    const raw = await fs.readFile(runtimeFilePath(dataDir), 'utf8');
    const parsed = JSON.parse(raw) as RuntimeInfo;
    if (parsed && typeof parsed.url === 'string' && typeof parsed.port === 'number') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export async function removeRuntimeInfo(
  dataDir: string,
  expectedPid?: number,
): Promise<void> {
  const target = runtimeFilePath(dataDir);
  try {
    if (expectedPid !== undefined) {
      const existing = await readRuntimeInfo(dataDir);
      if (existing && existing.pid !== expectedPid) return;
    }
    await fs.rm(target, { force: true });
  } catch {
    // ignore cleanup failure
  }
}
