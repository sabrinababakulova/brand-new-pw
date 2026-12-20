import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');

test('social profiles include the exact LeetCode account without replacing existing links', () => {
  const nav = html.match(/<nav\b[^>]*aria-label="Social profiles"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
  assert.ok(nav, 'The accessible social profiles navigation exists');
  const links = [...nav.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)];
  const expected = [
    'https://github.com/sabrinababakulova',
    'https://www.linkedin.com/in/sb0304/',
    'https://t.me/toCandyStore',
    'https://www.instagram.com/swagcoder/',
    'https://data.typeracer.com/pit/profile?user=getrektttt',
    'https://leetcode.com/u/SabrinaOmg/',
  ];
  const urls = links.map(([, attributes]) => attributes.match(/\bhref="([^"]+)"/)?.[1]);
  for (const url of expected) assert.ok(urls.includes(url), `Missing social profile: ${url}`);
  assert.equal(links.length, expected.length, 'Each profile appears once');
  for (const [, attributes, content] of links) {
    assert.match(attributes, /\btarget="_blank"/);
    assert.match(attributes, /\brel="noopener noreferrer"/);
    assert.match(attributes, /\baria-label="[^"]+"/);
    assert.match(content, /<svg\b[^>]*aria-hidden="true"/);
  }
  const leetcode = links.find(([, attributes]) => attributes.includes('https://leetcode.com/u/SabrinaOmg/'));
  assert.match(leetcode[1], /aria-label="LeetCode — SabrinaOmg"/);
});
