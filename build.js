import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { labels } from './core.js';
import { vectorBadge } from './badges.js';

const publicBuild = process.argv.includes('--public');
const target = publicBuild ? 'dist/extension' : 'extension';
const extensionFiles = [
  'appearance.js',
  'background.js',
  'bridge.js',
  'manifest.json',
  'settings.html',
  'settings.js',
];

if (publicBuild) {
  await mkdir(target, { recursive: true });
  const allowedFiles = new Set([
    ...extensionFiles, 'LICENSE', 'badges.json', 'chess-license.txt', 'review.js',
  ]);
  for (const entry of await readdir(target, { withFileTypes: true })) {
    if (!entry.isFile() || !allowedFiles.has(entry.name)) {
      throw new Error(`Unexpected release file: ${entry.name}`);
    }
  }
  for (const file of extensionFiles) {
    await copyFile(join('extension', file), join(target, file));
  }
  await copyFile('LICENSE', join(target, 'LICENSE'));
}

const icons = Object.fromEntries(Object.keys(labels).map(name => [name, vectorBadge(name)]));
await writeFile(join(target, 'badges.json'), JSON.stringify({ labels, icons }));
await copyFile('node_modules/chess.js/LICENSE', join(target, 'chess-license.txt'));
await build({
  entryPoints: ['review.js'],
  bundle: true,
  outfile: join(target, 'review.js'),
  define: { BADGES: JSON.stringify(icons) },
  loader: { '.css': 'text' },
});
