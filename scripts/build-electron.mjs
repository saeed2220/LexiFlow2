import {build} from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT_DIR, 'dist-electron');

fs.mkdirSync(OUT_DIR, {recursive: true});

await build({
  entryPoints: [path.join(ROOT_DIR, 'electron', 'main.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: path.join(OUT_DIR, 'main.cjs'),
  external: ['electron'],
  sourcemap: false,
  minify: true,
  logLevel: 'info',
});
