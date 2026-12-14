import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const srcDist = path.join(repoRoot, 'packages/web/dist');
const dstDist = path.join(repoRoot, 'internal/webui/dist');

async function copyDir(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      await copyDir(s, d);
    } else {
      await fs.copyFile(s, d);
    }
  }
}

async function main() {
  await fs.rm(dstDist, { recursive: true, force: true });
  await copyDir(srcDist, dstDist);
  await fs.writeFile(path.join(dstDist, '.gitkeep'), '', 'utf8');
  console.error('Synced Web UI assets into', dstDist);
}

main().catch((err) => {
  console.error('sync-webui failed:', err);
  process.exit(1);
});
