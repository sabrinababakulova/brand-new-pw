import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, copyFileSync, symlinkSync, renameSync, utimesSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const assets = ['bubblegum.css', 'fonts.css', 'favicon.svg', 'scene-loader.js', 'bubblegum-contact.js', 'gum-contact.js', 'gum-layout.js', 'gum-idle.js', 'wishlist.css', 'wishlist.js', 'wishlist-model.js', 'vendor/three.module.min.js', 'vendor/three.core.min.js', 'vendor/space-medium.woff2', 'vendor/space-bold.woff2', 'vendor/three-LICENSE.txt', 'vendor/SpaceGrotesk-OFL.txt'];
async function fixture(t) {
  const root = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'wip-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['index.html', 'wishlist.html', ...assets]) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), name.endsWith('.html') ? '<link href="/_wip/fonts.css"><script src="/_wip/scene-loader.js"></script>' : `fixture ${name}`);
  }
  copyFileSync(new URL('./build.mjs', import.meta.url), join(root, 'build.mjs'));
  const module = await import(pathToFileURL(join(root, 'build.mjs')));
  assert.equal(typeof module.build, 'function', 'build must expose a configurable API without running on import');
  return { root, output: join(root, '.site'), build: module.build };
}
test('rewrites nested HTML CSS JS URLs; packages only current allowlisted assets', async t => {
  const { root, output, build } = await fixture(t);
  writeFileSync(join(root, 'fonts.css'), '@font-face{src:url(/_wip/space-medium.woff2)}');
  writeFileSync(join(root, 'scene-loader.js'), 'import("/_wip/bubblegum-contact.js")');
  writeFileSync(join(root, 'bubblegum-contact.js'), 'import "/_wip/three.module.min.js"; import "/_wip/gum-idle.js"');
  writeFileSync(join(root, 'vendor/three.module.min.js'), 'import "/_wip/three.core.min.js"');
  writeFileSync(join(root, 'private.env'), 'DO NOT PUBLISH');
  writeFileSync(join(root, 'vendor/space-medium.ttf'), 'old font');
  mkdirSync(join(output, '_wip/stale'), { recursive: true });
  writeFileSync(join(output, '_wip/stale/private.txt'), 'stale');
  const { release } = build({ root, output, log() {} });
  const entries = snapshot(output);
  assert.deepEqual(entries.map(([name]) => name).sort(), ['index.html', 'wishlist.html', ...assets.map(name => `_wip/${release}/${name.split('/').at(-1)}`)].sort());
  for (const [name, encoded] of entries.filter(([name]) => /\.(html|css|js)$/.test(name))) {
    const text = Buffer.from(encoded, 'base64').toString();
    for (const [url] of text.matchAll(/\/_wip\/[^\s"'<>)};]+/g)) {
      assert.ok(url.startsWith(`/_wip/${release}/`), `${name}: unversioned ${url}`);
      assert.ok(entries.some(([target]) => target === url.slice(1)), `${name}: unresolved ${url}`);
    }
  }
  for (const license of ['three-LICENSE.txt', 'SpaceGrotesk-OFL.txt']) {
    assert.deepEqual(readFileSync(join(output, '_wip', release, license)), readFileSync(join(root, 'vendor', license)));
  }
});

test('missing allowlisted assets preserve previous output', async t => {
  const { root, output, build } = await fixture(t);
  build({ root, output, log() {} });
  const before = snapshot(output);
  rmSync(join(root, 'vendor/space-bold.woff2'));
  assert.throws(() => build({ root, output, log() {} }), /space-bold\.woff2/);
  assert.deepEqual(snapshot(output), before);
});

test('rejects symlink assets and vendor directories without replacing output', async t => {
  const { root, output, build } = await fixture(t);
  build({ root, output, log() {} });
  const before = snapshot(output);
  renameSync(join(root, 'gum-idle.js'), join(root, 'private.js'));
  symlinkSync(join(root, 'private.js'), join(root, 'gum-idle.js'));
  assert.throws(() => build({ root, output, log() {} }), /symlink|regular file/i);
  assert.deepEqual(snapshot(output), before);
  rmSync(join(root, 'gum-idle.js'));
  renameSync(join(root, 'private.js'), join(root, 'gum-idle.js'));
  renameSync(join(root, 'vendor'), join(root, 'private-vendor'));
  symlinkSync(join(root, 'private-vendor'), join(root, 'vendor'));
  assert.throws(() => build({ root, output, log() {} }), /symlink|directory/i);
  assert.deepEqual(snapshot(output), before);
});

function snapshot(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const name = prefix + entry.name;
    return entry.isDirectory() ? snapshot(join(dir, entry.name), `${name}/`) : [[name, readFileSync(join(dir, entry.name)).toString('base64')]];
  });
}

test('deterministic release derives from asset bytes, not HTML or timestamps', async t => {
  const { root, output, build } = await fixture(t);
  const logs = [];
  const first = build({ root, output, log: message => logs.push(message) });
  assert.match(first.release, /^[0-9a-f]{16}$/);
  const original = snapshot(output);
  for (const name of assets) utimesSync(join(root, name), 1000, 1000);
  assert.deepEqual(build({ root, output, log() {} }), first);
  assert.deepEqual(snapshot(output), original);
  writeFileSync(join(root, 'index.html'), '<p>new social links</p>');
  assert.equal(build({ root, output, log() {} }).release, first.release);
  writeFileSync(join(root, 'wishlist.html'), '<p>new wishlist copy</p>');
  assert.equal(build({ root, output, log() {} }).release, first.release);
  assert.equal(readFileSync(join(output, 'wishlist.html'), 'utf8'), '<p>new wishlist copy</p>');
  writeFileSync(join(root, 'gum-idle.js'), 'changed asset');
  assert.notEqual(build({ root, output, log() {} }).release, first.release);
  assert.equal(first.publicFileCount, assets.length + 2);
  assert.match(logs[0], new RegExp(`${first.release}.*${first.publicFileCount} public files`));
});

test('a symlink wishlist page cannot publish private files or replace a prior build', async t => {
  const { root, output, build } = await fixture(t);
  build({ root, output, log() {} });
  const before = snapshot(output);
  renameSync(join(root, 'wishlist.html'), join(root, 'private-wishlist.html'));
  symlinkSync(join(root, 'private-wishlist.html'), join(root, 'wishlist.html'));
  assert.throws(() => build({ root, output, log() {} }), /symlink|regular file/i);
  assert.deepEqual(snapshot(output), before);
});
