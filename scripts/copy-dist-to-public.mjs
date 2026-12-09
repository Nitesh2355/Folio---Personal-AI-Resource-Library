import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const publicDir = path.join(root, 'public');
const publicAssetsDir = path.join(publicDir, 'assets');

async function cleanStalePublishedAssets() {
  if (existsSync(publicAssetsDir)) {
    const assetEntries = await readdir(publicAssetsDir);
    await Promise.all(
      assetEntries
        .filter((entry) => /\.(js|css|map)$/i.test(entry))
        .map((entry) => rm(path.join(publicAssetsDir, entry), { force: true }))
    );
  }
  if (existsSync(publicDir)) {
    const rootEntries = await readdir(publicDir);
    await Promise.all(
      rootEntries
        .filter((entry) =>
          /^(workbox-.*\.js|sw\.js|registerSW\.js|manifest\.webmanifest|index\.html)$/i.test(entry)
        )
        .map((entry) => rm(path.join(publicDir, entry), { force: true }))
    );
  }
}

if (process.argv.includes('--clean')) {
  await cleanStalePublishedAssets();
  process.exit(0);
}

await mkdir(publicDir, { recursive: true });
await cleanStalePublishedAssets();
await cp(distDir, publicDir, {
  recursive: true,
  force: true,
  filter: (src) => !src.includes(`${path.sep}assets${path.sep}aistudio`),
});
console.log('Published Vite build assets to public/ for Vercel Express hosting.');
