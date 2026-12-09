import { cp, mkdir } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const publicDir = path.join(root, 'public');

await mkdir(publicDir, { recursive: true });
await cp(distDir, publicDir, {
  recursive: true,
  force: true,
  filter: (src) => !src.includes(`${path.sep}assets${path.sep}aistudio`),
});
console.log('Published Vite build assets to public/ for Vercel Express hosting.');
