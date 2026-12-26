import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');

test('social profiles include the exact LeetCode account without replacing existing links', () => {
  const nav = html.match(/<nav\b[^>]*aria-label="Social profiles and wishlist"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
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
  assert.equal(links.length, expected.length + 1, 'Each profile and the wishlist appear once');
  for (const [, attributes, content] of links.filter(([, attributes]) => attributes.includes('href="https://'))) {
    assert.match(attributes, /\btarget="_blank"/);
    assert.match(attributes, /\brel="noopener noreferrer"/);
    assert.match(attributes, /\baria-label="[^"]+"/);
    assert.match(content, /<svg\b[^>]*aria-hidden="true"/);
  }
  const leetcode = links.find(([, attributes]) => attributes.includes('https://leetcode.com/u/SabrinaOmg/'));
  assert.match(leetcode[1], /aria-label="LeetCode — SabrinaOmg"/);
  const wishlist = links.find(([, attributes]) => attributes.includes('href="/wishlist"'));
  assert.ok(wishlist, 'A real internal wishlist navigation link exists');
  assert.match(wishlist[1], /aria-label="Wishlist"/);
  assert.doesNotMatch(wishlist[1], /target=/, 'Internal navigation remains in the same tab');
  assert.match(wishlist[2], /<svg\b[^>]*aria-hidden="true"/);
});
