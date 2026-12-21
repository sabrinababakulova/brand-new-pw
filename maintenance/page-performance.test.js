import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('./bubblegum.css', import.meta.url), 'utf8');

test('critical WOFF2 fonts are discovered in HTML without a CSS import waterfall', () => {
  const links = [...html.matchAll(/<link\b([^>]*)>/g)].map(([, attributes]) => attributes);
  for (const font of ['space-medium.woff2', 'space-bold.woff2']) {
    const preload = links.find(attributes => attributes.includes(`href="/_wip/${font}"`));
    assert.ok(preload, `Missing critical font preload: ${font}`);
    assert.match(preload, /rel="preload"/);
    assert.match(preload, /as="font"/);
    assert.match(preload, /type="font\/woff2"/);
    assert.match(preload, /crossorigin="anonymous"/);
  }
  assert.ok(links.some(attributes => attributes.includes('href="/_wip/fonts.css"') && attributes.includes('rel="stylesheet"')));
  assert.doesNotMatch(css, /@import\s/i);
});

test('HTML boots the tiny deferred loader instead of eagerly executing the scene', () => {
  assert.match(html, /<script\b[^>]*type="module"[^>]*src="\/_wip\/scene-loader\.js"/);
  assert.doesNotMatch(html, /<script\b[^>]*src="[^"]*bubblegum-contact/);
});
