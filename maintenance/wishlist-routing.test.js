import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('legacy management paths redirect to public list and internal publishing is never proxied',()=>{
 const config=readFileSync(new URL('./nginx-wishlist.conf',import.meta.url),'utf8');
 const ui=readFileSync(new URL('./wishlist.js',import.meta.url),'utf8');
 assert.doesNotMatch(ui,/Sabrina won’t see your reservation/,'Public reservation status is not hidden from a site owner browsing anonymously');
 for(const path of ['/wishlist/manage','/wishlist/manage/']){
  const start=config.indexOf('location = '+path+' {');assert.notEqual(start,-1);
  const block=config.slice(start,config.indexOf('}',start)+1);
  assert.match(block,/return 303 \/wishlist;/);assert.doesNotMatch(block,/try_files/);
 }
 assert.doesNotMatch(config,/location[^\n]*internal/);
 assert.match(config,/location \^~ \/wishlist\/api\//);
});
