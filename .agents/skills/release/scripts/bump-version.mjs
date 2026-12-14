#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

const PACKAGE_FILES = [
  'package.json',
  'packages/core/package.json',
  'packages/web/package.json',
];

const SEMVER_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const rawVersion = args.find((a) => !a.startsWith('-'));

  if (!rawVersion) {
    console.error('Usage: node .agents/skills/release/scripts/bump-version.mjs <X.Y.Z> [--dry-run]');
    process.exit(1);
  }

  const version = rawVersion.replace(/^v/i, '').trim();
  if (!SEMVER_RE.test(version)) {
    console.error(`Invalid semver version: "${rawVersion}". Expected X.Y.Z or X.Y.Z-tag.`);
    process.exit(1);
  }

  const results = [];

  const versionPath = path.join(repoRoot, 'VERSION');
  let prevVersionFile = '';
  try {
    prevVersionFile = (await fs.readFile(versionPath, 'utf8')).trim();
  } catch {
    prevVersionFile = '(missing)';
  }
  if (!dryRun) {
    await fs.writeFile(versionPath, `${version}\n`, 'utf8');
  }
  results.push({ file: 'VERSION', from: prevVersionFile, to: version, written: !dryRun });

  for (const rel of PACKAGE_FILES) {
    const abs = path.join(repoRoot, rel);
    const raw = await fs.readFile(abs, 'utf8');
    const pkg = JSON.parse(raw);
    const prev = pkg.version;
    pkg.version = version;
    if (!dryRun) {
      await fs.writeFile(abs, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
    }
    results.push({ file: rel, from: prev, to: version, written: !dryRun });
  }

  console.log(JSON.stringify({ version, dryRun, updated: results }, null, 2));
}

main().catch((err) => {
  console.error('bump-version failed:', err);
  process.exit(1);
});
