import { cp, mkdir } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const publicDir = path.join(root, 'public');

await mkdir(publicDir, { recursive: true });
await cp(distDir, publicDir, { recursive: true, force: true });
console.log('Copied Vite production assets from dist/ to public/ for Vercel CDN hosting.');
