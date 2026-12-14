import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { generateIcon } from './generate-icon.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const distDir = path.join(pkgRoot, 'dist');
const webSrcDist = path.resolve(pkgRoot, '../web/dist');
const webDestDist = path.join(distDir, 'web');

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

async function run() {
  await fs.rm(distDir, { recursive: true, force: true });
  await fs.mkdir(distDir, { recursive: true });

  await generateIcon(path.join(pkgRoot, 'build/icon.png'));

  const alias = {
    '@sprite-maker/core': path.resolve(pkgRoot, '../core/src/index.ts'),
    '@sprite-maker/server': path.resolve(pkgRoot, '../server/src/index.ts'),
  };

  await esbuild.build({
    entryPoints: [path.join(pkgRoot, 'src/main.ts')],
    outfile: path.join(distDir, 'main.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    external: ['electron'],
    alias,
    sourcemap: false,
  });

  await esbuild.build({
    entryPoints: [path.join(pkgRoot, 'src/preload.ts')],
    outfile: path.join(distDir, 'preload.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    external: ['electron'],
    sourcemap: false,
  });

  await esbuild.build({
    entryPoints: [path.resolve(pkgRoot, '../server/src/mcp-stdio.ts')],
    outfile: path.join(distDir, 'mcp-stdio.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    alias,
    sourcemap: false,
  });

  await fs.chmod(path.join(distDir, 'mcp-stdio.cjs'), 0o755);

  try {
    await fs.access(webSrcDist);
    await copyDir(webSrcDist, webDestDist);
  } catch {
    throw new Error(
      `Web build output missing at ${webSrcDist}. Run "pnpm --filter @sprite-maker/web build" first.`,
    );
  }

  console.error('SpriteForge desktop bundle ready at', distDir);
}

run().catch((err) => {
  console.error('Desktop bundle failed:', err);
  process.exit(1);
});
