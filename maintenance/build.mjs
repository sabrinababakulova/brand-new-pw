import { mkdirSync, readFileSync, writeFileSync, rmSync, lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

// Deliberate public allowlist: never walk the source tree or copy configs/reports.
const publicPages = ['index.html', 'wishlist.html'];
const sourceAssets = ['bubblegum.css', 'fonts.css', 'favicon.svg', 'scene-loader.js', 'bubblegum-contact.js', 'gum-contact.js', 'gum-layout.js', 'gum-idle.js', 'wishlist.css', 'wishlist.js', 'wishlist-model.js'];
const vendorAssets = ['three.module.min.js', 'three.core.min.js', 'space-medium.woff2', 'space-bold.woff2', 'three-LICENSE.txt', 'SpaceGrotesk-OFL.txt'];
const publicAssets = [...sourceAssets, ...vendorAssets.map(name => `vendor/${name}`)];
const defaultRoot = dirname(fileURLToPath(import.meta.url));

export function build({ root = defaultRoot, output = join(root, '.site'), log = console.log } = {}) {
  if (!lstatSync(root).isDirectory()) throw new Error('Source must be a real directory, not a symlink');
  if (!lstatSync(join(root, 'vendor')).isDirectory()) throw new Error('Vendor must be a real directory, not a symlink');
  for (const source of [...publicPages, ...publicAssets]) {
    if (!lstatSync(join(root, source)).isFile()) throw new Error(`Not a regular file (symlinks forbidden): ${source}`);
  }
  const assets = publicAssets.map(source => ({ name: basename(source), bytes: readFileSync(join(root, source)) })).sort((a, b) => a.name < b.name ? -1 : 1);
  const hash = createHash('sha256');
  for (const { name, bytes } of assets) {
    hash.update(JSON.stringify([name, bytes.length]) + '\n');
    hash.update(bytes);
  }
  const release = hash.digest('hex').slice(0, 16);
  const prefix = `_wip/${release}`;
  const pages = publicPages.map(name => ({ name, html: readFileSync(join(root, name), 'utf8') }));
  const rewrite = text => text.replaceAll('/_wip/', `/${prefix}/`);
  rmSync(output, { recursive: true, force: true });
  mkdirSync(join(output, prefix), { recursive: true });
  for (const { name, html } of pages) writeFileSync(join(output, name), rewrite(html));
  for (const { name, bytes } of assets) {
    writeFileSync(join(output, prefix, name), /\.(css|js)$/.test(name) ? rewrite(bytes.toString('utf8')) : bytes);
  }
  const publicFileCount = assets.length + pages.length;
  log(`Release ${release}: ${publicFileCount} public files in ${output}`);
  return { release, publicFileCount };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) build();
