import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,stat,writeFile,readdir} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const tempPrefix=name=>join(process.env.TMPDIR||tmpdir(),name);
import {createWishlistServer,startWishlistService} from './server.mjs';
const origin='https://wishlist.example', key='a-test-only-ingest-secret-0123456789abcdef';
const jpeg=Buffer.from([0xff,0xd8,0xff,0xe0,0,4,0x4a,0x46,0xff,0xd9]).toString('base64');
const day=86400000;
function message(id=1,extra={}){return {message_id:id,from:{id:141023937,is_bot:false},chat:{id:141023937,type:'private'},photo:[{file_id:'telegram-photo',width:10,height:10}],caption:'A book\nRead this\nhttps://shop.example/book',...extra};}
async function fixture(t,options={}){
 const dir=await mkdtemp(tempPrefix('wishlist-test-'));let time=1700000000000;
 const config={dbPath:join(dir,'test.sqlite'),origin,ingestKey:key,now:()=>time,secureCookies:true,...options};
 let app,base;const open=async()=>{app=createWishlistServer(config);await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${app.server.address().port}`;};await open();
 const request=async(path,method='GET',body,cookie='',headers={},serialize=true)=>{
  const requestHeaders={...(method==='GET'?{}:{Origin:origin,'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{}),...headers};
  for(const name of Object.keys(requestHeaders))if(requestHeaders[name]===undefined)delete requestHeaders[name];
  const res=await fetch(base+path,{method,headers:requestHeaders,body:body===undefined?undefined:serialize?JSON.stringify(body):body});
  const bytes=Buffer.from(await res.arrayBuffer());return {status:res.status,body:res.headers.get('content-type')?.includes('json')&&bytes.length?JSON.parse(bytes):null,bytes,headers:res.headers,cookie:res.headers.get('set-cookie')?.split(';')[0]};
 };
 const f={dir,config,advance:n=>time+=n,request:(p,...args)=>request('/wishlist/api'+p,...args),raw:request,ingest:(m=message(),imageBase64=jpeg,headers={})=>request('/internal/telegram','POST',{message:m,...(imageBase64===undefined?{}:{imageBase64})},'',{'X-Wishlist-Ingest-Key':key,...headers}),restart:async()=>{await app.close();await open();}};
 t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});return f;
}
function mergeCookies(existing,...responses){
 const jar=new Map(existing.split(';').filter(Boolean).map(s=>s.trim().split('=')));
 for(const r of responses)for(const value of r.headers.getSetCookie()){
  const [name,token]=value.split(';')[0].split('=');if(/Max-Age=0(?:;|$)/.test(value))jar.delete(name);else jar.set(name,token);
 }
 return [...jar].map(([n,v])=>`${n}=${v}`).join('; ');
}
async function seed(f,id=1,extra={}){const r=await f.ingest(message(id,extra));assert.equal(r.status,200);assert.equal(r.body.status,'created');return r.body.itemId;}
async function text(f,id,value,extra={}){return f.raw('/internal/telegram','POST',{message:message(id,{photo:undefined,caption:undefined,text:value,...extra})},'',{'X-Wishlist-Ingest-Key':key});}
test('plain text and link-only wishes publish without media and replay exactly once',async t=>{
 const f=await fixture(t);
 const created=await text(f,1,'  A pottery class  \n Learn something new ');
 assert.equal(created.body.status,'created');
 const item=(await f.request('/items')).body.items[0];
 assert.equal(item.title,'A pottery class');assert.equal(item.description,'Learn something new');
 assert.equal(item.url,'');assert.equal(item.imageUrl,'');
 await f.restart();assert.equal((await text(f,1,'Edited text')).body.itemId,created.body.itemId);
 const results=await Promise.all([text(f,2,'https://shop.example/gift'),text(f,2,'https://shop.example/gift')]);
 assert.deepEqual(results.map(r=>r.body.status).sort(),['created','duplicate']);
 const items=(await f.request('/items')).body.items;assert.equal(items.length,2);
 assert.equal(items[0].title,'Wishlist item');assert.equal(items[0].imageUrl,'');
 assert.deepEqual(items[1],item);assert.ok(!(await readdir(f.dir)).includes('images'));
});
test('photo caption without a link creates even below the photo high-water mark',async t=>{
 const f=await fixture(t);assert.equal((await f.ingest(message(20,{caption:undefined}))).body.status,'pending');
 const created=await f.ingest(message(10,{caption:'A bicycle\nFor weekends'}));
 assert.equal(created.body.status,'created');
 const item=(await f.request('/items')).body.items[0];assert.equal(item.title,'A bicycle');assert.equal(item.description,'For weekends');assert.equal(item.url,'');
 assert.deepEqual((await f.raw(item.imageUrl)).bytes,Buffer.from(jpeg,'base64'));
 assert.equal((await f.ingest(message(10,{caption:'Changed'}))).body.itemId,created.body.itemId);
 assert.equal((await text(f,21,'https://shop.example/pending')).body.status,'created');
});
test('pending photo is consumed once by plain text without a link after restart',async t=>{
 const f=await fixture(t);assert.equal((await f.ingest(message(1,{caption:undefined}))).body.status,'pending');
 await f.restart();const results=await Promise.all([text(f,2,'A bicycle'),text(f,2,'A bicycle')]);
 assert.deepEqual(results.map(r=>r.body.status).sort(),['created','duplicate']);
 const item=(await f.request('/items')).body.items[0];assert.equal(item.url,'');
 assert.deepEqual((await f.raw(item.imageUrl)).bytes,Buffer.from(jpeg,'base64'));
 assert.equal((await f.ingest(message(1,{caption:undefined}))).body.itemId,item.id);
 await text(f,3,'A second wish');assert.equal((await f.request('/items')).body.items[0].imageUrl,'');
});
test('commands and empty text reject without consuming pending media or message ids',async t=>{
 const f=await fixture(t);assert.equal((await f.ingest(message(1,{caption:undefined}))).body.status,'pending');
 for(const [value,extra] of [['',{}],[' \n\t ',{}],['/start',{}],['  /add https://shop.example/gift',{}],['Gift /add',{entities:[{type:'bot_command',offset:5,length:4}]}]]){
  assert.equal((await text(f,2,value,extra)).status,400,value);
 }
 assert.equal((await f.ingest(message(3,{caption:'/start'}))).status,400);
 assert.equal((await f.ingest(message(3,{caption:'Gift /add',caption_entities:[{type:'bot_command',offset:5,length:4}]}))).status,400);
 assert.deepEqual((await f.request('/items')).body.items,[]);
 const created=await text(f,2,'A valid wish');assert.equal(created.body.status,'created');
 const item=(await f.request('/items')).body.items[0];assert.match(item.imageUrl,/\.jpg$/);
});
test('text-only invalid links and foreign owners cannot consume pending media',async t=>{
 const f=await fixture(t);await f.ingest(message(1,{caption:undefined}));
 for(const value of ['https://','http://shop.example/gift','https://127.0.0.1/gift','https://shop.example/gift https://user:pass@shop.example/other'])assert.equal((await text(f,2,value)).status,400,value);
 assert.equal((await text(f,2,'Gift',{entities:[{type:'text_link',offset:0,length:4,url:'javascript:alert(1)'}]})).status,400);
 assert.equal((await text(f,2,'Gift',{from:{id:123,is_bot:false}})).status,403);
 assert.equal((await text(f,2,'Gift',{chat:{id:141023937,type:'group'}})).status,403);
 assert.deepEqual((await f.request('/items')).body.items,[]);
 assert.equal((await text(f,2,'A valid gift')).body.status,'created');assert.match((await f.request('/items')).body.items[0].imageUrl,/\.jpg$/);
});
test('ingestion bounds decoded JPEG to 5 MiB and JSON body to 8 MiB',async t=>{
 const f=await fixture(t);const image=Buffer.alloc(5*1024*1024,0);image.set([255,216,255]);image.set([255,217],image.length-2);
 const accepted=await f.ingest(message(300),image.toString('base64'));assert.equal(accepted.status,200);assert.equal(accepted.body.status,'created');
 const oversized=Buffer.concat([image,Buffer.from([0])]);assert.equal((await f.ingest(message(301),oversized.toString('base64'))).status,413);
 const tooLarge=await f.raw('/internal/telegram','POST',{message:message(302),imageBase64:jpeg,padding:'x'.repeat(8*1024*1024)},'',{'X-Wishlist-Ingest-Key':key});assert.equal(tooLarge.status,413);
 assert.equal((await f.request('/items')).body.items.length,1);
});
test('ingestion rejects malformed photos and never trusts a provided filename or MIME',async t=>{
 const f=await fixture(t);let id=200;
 for(const [extra,imageBase64] of [
  [{photo:[{}]},jpeg],
  [{photo:[]},jpeg],
  [{photo:undefined},jpeg],
  [{},jpeg.slice(0,4)+'!!!!'+jpeg.slice(4)],
  [{},'data:image/jpeg;base64,'+jpeg],
  [{},Buffer.from('GIF89a malicious').toString('base64')],
  [{},Buffer.from([255,216,255,1,2,3]).toString('base64')],
  [{},null],
 ]){const r=await f.ingest(message(id++,extra),imageBase64);assert.equal(r.status,400,JSON.stringify(extra)+' '+imageBase64);}
 assert.deepEqual((await f.request('/items')).body.items,[]);assert.ok(!(await readdir(f.dir)).includes('images'));
 const r=await f.raw('/internal/telegram','POST',{message:message(id),imageBase64:jpeg,filename:'../../escape.html',mime:'text/html'},'',{'X-Wishlist-Ingest-Key':key});assert.equal(r.body.status,'created');
 const path=(await f.request('/items')).body.items[0].imageUrl;
 const image=await f.raw(path,'GET',undefined,'wishlist_claim_'+'a'.repeat(64)+'='+'b'.repeat(64));assert.equal(image.status,200);assert.equal(image.headers.get('set-cookie'),null);assert.match(image.headers.get('content-disposition'),/^inline; filename="[a-f0-9]{64}\.jpg"$/);assert.equal(image.headers.get('cross-origin-resource-policy'),'same-origin');
 for(const path of ['/images/../../server.mjs','/images/%2e%2e%2fserver.mjs','/images/'+ 'a'.repeat(64)+'.svg','/images/'+ 'a'.repeat(64)+'.jpg/extra','/images/'+ 'A'.repeat(64)+'.jpg'])assert.equal((await f.request(path)).status,404,path);
});
test('factory and production startup fail closed without a strong private ingest key',async t=>{
 const dir=await mkdtemp(tempPrefix('wishlist-service-'));let app;
 t.after(async()=>{if(app)await app.close();await rm(dir,{recursive:true,force:true});});
 for(const ingestKey of [undefined,'short','x'.repeat(64)])assert.throws(()=>createWishlistServer({dbPath:join(dir,'bad.sqlite'),origin,ingestKey}),/ingest key/i);
 await assert.rejects(startWishlistService({dataDir:dir,origin,port:0}),/ingest key/i);
 assert.deepEqual(await readdir(dir),[]);
 await writeFile(join(dir,'ingest-key'),'weak\n');await assert.rejects(startWishlistService({dataDir:dir,origin,port:0}),/ingest key/i);
 await writeFile(join(dir,'ingest-key'),key+'\n');
 app=await startWishlistService({dataDir:dir,origin,port:0});assert.equal(app.server.address().address,'127.0.0.1');
 assert.equal((await stat(dir)).mode&0o777,0o700);assert.equal((await stat(join(dir,'ingest-key'))).mode&0o777,0o600);
 assert.ok(!(await readdir(dir)).includes('owner-setup.json'));assert.ok(!(await readdir(dir)).includes('images'));
 const ingest=async()=>{const r=await fetch(`http://127.0.0.1:${app.server.address().port}/internal/telegram`,{method:'POST',headers:{'Content-Type':'application/json','X-Wishlist-Ingest-Key':key},body:JSON.stringify({message:message(100),imageBase64:jpeg})});return r.json();};
 assert.equal((await ingest()).status,'created');await app.close();app=undefined;
 app=await startWishlistService({dataDir:dir,origin,port:0});assert.equal((await ingest()).status,'duplicate');
});
test('reply photo plus text_link creates directly without consuming an unrelated pending photo',async t=>{
 const f=await fixture(t);await f.ingest(message(29,{caption:undefined}));
 const value='🎁 Gift\nProduct';const r=await f.ingest(message(31,{photo:undefined,caption:undefined,text:value,entities:[{type:'text_link',offset:value.indexOf('Product'),length:7,url:'https://shop.example/reply'}],reply_to_message:message(30,{caption:undefined})}));
 assert.equal(r.status,200);assert.equal(r.body.status,'created');
 const item=(await f.request('/items')).body.items[0];assert.equal(item.title,'🎁 Gift');assert.equal(item.url,'https://shop.example/reply');
 assert.equal((await text(f,32,'https://shop.example/pending')).body.status,'created');
 assert.equal((await f.request('/items')).body.items.length,2);
});
test('Telegram hidden caption links use UTF16 offsets and remove link labels from text',async t=>{
 const f=await fixture(t);const caption='🎁 Lovely book\nRead this\nBuy it';const offset=caption.indexOf('Buy it');
 const r=await f.ingest(message(20,{caption,caption_entities:[{type:'text_link',offset,length:6,url:'https://shop.example/hidden'}]}));
 assert.equal(r.body.status,'created');const item=(await f.request('/items')).body.items[0];assert.equal(item.title,'🎁 Lovely book');assert.equal(item.description,'Read this');assert.equal(item.url,'https://shop.example/hidden');
 const hidden='🔗 Shop';assert.equal((await f.ingest(message(21,{caption:hidden,caption_entities:[{type:'text_link',offset:0,length:hidden.length,url:'https://shop.example/only'}]}))).body.status,'created');
 assert.equal((await f.request('/items')).body.items[0].title,'Wishlist item');
 const long=await f.ingest(message(22,{caption:'x'.repeat(200)+'\n'+'y'.repeat(1200)+'\nhttps://shop.example/long'}));assert.equal(long.body.status,'created');
 const latest=(await f.request('/items')).body.items[0];assert.equal(latest.title.length,160);assert.equal(latest.description.length,1000);
});
test('photo pending survives restart, is consumed once and expires after 24 hours',async t=>{
 const f=await fixture(t);const photo=message(10,{caption:undefined});
 const pending=await f.ingest(photo);assert.equal(pending.status,200);assert.equal(pending.body.status,'pending');assert.deepEqual((await f.request('/items')).body.items,[]);
 await f.restart();assert.equal((await text(f,11,'https://127.0.0.1/a')).status,400);
 const created=await text(f,12,'My present\nhttps://shop.example/gift');assert.equal(created.body.status,'created');assert.equal((await f.request('/items')).body.items[0].title,'My present');
 assert.equal((await f.ingest(photo)).body.status,'duplicate');
 assert.equal((await text(f,13,'https://shop.example/second')).body.status,'created');
 assert.equal((await f.request('/items')).body.items[0].imageUrl,'');
 assert.equal((await text(f,12,'https://shop.example/gift')).body.status,'duplicate');
 assert.equal((await f.request('/items')).body.items.length,2);
 assert.equal((await f.ingest(message(14,{caption:undefined}))).body.status,'pending');f.advance(day);
 await f.restart();assert.equal((await text(f,15,'https://shop.example/expired')).body.status,'created');
 assert.equal((await f.request('/items')).body.items[0].imageUrl,'');
});
test('text before a slow photo publishes once without retroactive attachment across restarts',async t=>{
 const f=await fixture(t),url='https://shop.example/delayed';
 const created=await text(f,101,url);assert.equal(created.body.status,'created');
 const item=(await f.request('/items')).body.items[0];assert.equal(item.imageUrl,'');
 await f.restart();assert.equal((await text(f,101,url)).body.status,'duplicate');
 assert.equal((await f.ingest(message(100,{caption:undefined}))).body.status,'pending');
 await f.restart();
 const retries=await Promise.all([text(f,101,url),text(f,101,url)]);
 assert.ok(retries.every(r=>r.status===200&&r.body.status==='duplicate'&&r.body.itemId===created.body.itemId));
 assert.deepEqual((await f.request('/items')).body.items,[item]);
 const next=await text(f,102,'Next wish');assert.equal(next.body.status,'created');
 const items=(await f.request('/items')).body.items;assert.equal(items.length,2);
 assert.deepEqual((await f.raw(items[0].imageUrl)).bytes,Buffer.from(jpeg,'base64'));
 assert.deepEqual(items[1],item);
});
test('latest photo sequence survives reversed delivery, consumption and restart',async t=>{
 const f=await fixture(t),newer=Buffer.from([255,216,255,42,255,217]).toString('base64');
 assert.equal((await f.ingest(message(200,{caption:undefined}),newer)).body.status,'pending');
 await f.restart();
 await f.ingest(message(150,{caption:undefined}));
 assert.equal((await text(f,201,'https://shop.example/latest')).body.status,'created');
 const item=(await f.request('/items')).body.items[0];
 assert.deepEqual((await f.raw(item.imageUrl)).bytes,Buffer.from(newer,'base64'));
 await f.restart();
 assert.equal((await f.ingest(message(140,{caption:undefined}))).body.status,'duplicate');
 await f.restart();
 assert.equal((await text(f,202,'https://shop.example/no-stale')).body.status,'created');
 assert.equal((await f.request('/items')).body.items[0].imageUrl,'');
 assert.equal((await f.ingest(message(150,{caption:undefined}))).body.status,'duplicate');
 assert.equal((await f.ingest(message(200,{caption:undefined}),newer)).body.itemId,item.id);
 assert.equal((await f.request('/items')).body.items.length,2);
});
test('earlier text never consumes a later pending photo, including after restart',async t=>{
 const f=await fixture(t);assert.equal((await f.ingest(message(300,{caption:undefined}))).body.status,'pending');
 await f.restart();
 const earlier=await text(f,299,'An earlier wish');assert.equal(earlier.body.status,'created');
 const item=(await f.request('/items')).body.items[0];assert.equal(item.imageUrl,'');
 await f.restart();
 assert.equal((await text(f,299,'An earlier wish')).body.status,'duplicate');
 assert.equal((await text(f,301,'https://shop.example/later')).body.status,'created');
 assert.equal((await text(f,299,'An earlier wish')).body.itemId,earlier.body.itemId);
 const items=(await f.request('/items')).body.items;assert.equal(items.length,2);assert.equal(items[0].url,'https://shop.example/later');
 assert.deepEqual((await f.raw(items[0].imageUrl)).bytes,Buffer.from(jpeg,'base64'));assert.deepEqual(items[1],item);
});
test('reply photo must precede its text and invalid ordering cannot consume a message or pending photo',async t=>{
 const f=await fixture(t);assert.equal((await f.ingest(message(400,{caption:undefined}))).body.status,'pending');
 for(const sourceId of [500,501]){
  const r=await f.ingest(message(500,{photo:undefined,caption:undefined,text:'https://shop.example/reply',reply_to_message:message(sourceId,{caption:undefined})}));
  assert.equal(r.status,400);
 }
 assert.deepEqual((await f.request('/items')).body.items,[]);
 await f.restart();
 const created=await f.ingest(message(500,{photo:undefined,caption:undefined,text:'https://shop.example/reply',reply_to_message:message(399,{caption:undefined})}));
 assert.equal(created.body.status,'created');
 assert.equal((await text(f,502,'https://shop.example/pending')).body.status,'created');
 assert.equal((await f.request('/items')).body.items.length,2);
});
test('explicit reply photo with plain text creates directly without a product link',async t=>{
 const f=await fixture(t);await f.ingest(message(540,{caption:undefined}));
 const created=await f.ingest(message(600,{photo:undefined,caption:undefined,text:'Photo for this wish',reply_to_message:message(550,{caption:undefined})}));
 assert.equal(created.body.status,'created');
 const item=(await f.request('/items')).body.items[0];assert.equal(item.title,'Photo for this wish');assert.equal(item.url,'');
 assert.deepEqual((await f.raw(item.imageUrl)).bytes,Buffer.from(jpeg,'base64'));
 await f.restart();
 assert.equal((await text(f,551,'A separate pending wish')).body.status,'created');
 const items=(await f.request('/items')).body.items;assert.equal(items.length,2);assert.match(items[0].imageUrl,/\.jpg$/);
});
test('pending reply media is sequenced by the photo id rather than its later wrapper',async t=>{
 const f=await fixture(t);
 const pending=await f.ingest(message(600,{photo:undefined,caption:undefined,text:'',reply_to_message:message(550,{caption:undefined})}));
 assert.equal(pending.body.status,'pending');
 await f.restart();assert.equal((await text(f,551,'A source-ordered wish')).body.status,'created');
 const items=(await f.request('/items')).body.items;assert.equal(items.length,1);assert.match(items[0].imageUrl,/\.jpg$/);
});
test('photo high-water survives direct creation, reply creation and pending expiry',async t=>{
 for(const mode of ['caption','reply','expired'])await t.test(mode,async t=>{
  const f=await fixture(t);
  if(mode==='caption')assert.equal((await f.ingest(message(200))).body.status,'created');
  else if(mode==='reply')assert.equal((await f.ingest(message(201,{photo:undefined,caption:undefined,text:'https://shop.example/reply',reply_to_message:message(200,{caption:undefined})}))).body.status,'created');
  else{
   assert.equal((await f.ingest(message(200,{caption:undefined}))).body.status,'pending');
   f.advance(day);assert.equal((await text(f,201,'https://shop.example/expired')).body.status,'created');
   assert.equal((await f.request('/items')).body.items[0].imageUrl,'');
  }
  await f.restart();
  assert.equal((await f.ingest(message(150,{caption:undefined}))).body.status,'duplicate');
  await f.restart();assert.equal((await text(f,202,'https://shop.example/no-stale')).body.status,'created');
  assert.equal((await f.request('/items')).body.items[0].imageUrl,'');
  assert.equal((await f.request('/items')).body.items.length,2);
 });
});
test('additive sequence table initializes from existing pending data without losing it',async t=>{
 const f=await fixture(t),newer=Buffer.from([255,216,255,42,255,217]).toString('base64');
 assert.equal((await f.ingest(message(200,{caption:undefined}),newer)).body.status,'pending');
 // Reproduce the pre-upgrade schema only inside this disposable fixture.
 const db=new DatabaseSync(f.config.dbPath);db.exec('DROP TABLE telegram_photo_sequence');db.close();
 await f.restart();
 assert.equal((await f.ingest(message(150,{caption:undefined}))).body.status,'duplicate');
 const created=await text(f,201,'https://shop.example/upgraded');assert.equal(created.body.status,'created');
 const items=(await f.request('/items')).body.items;assert.equal(items.length,1);
 assert.deepEqual((await f.raw(items[0].imageUrl)).bytes,Buffer.from(newer,'base64'));
 await f.restart();assert.equal((await f.ingest(message(140,{caption:undefined}))).body.status,'duplicate');
 assert.equal((await text(f,202,'https://shop.example/no-stale')).body.status,'created');
 assert.equal((await f.request('/items')).body.items[0].imageUrl,'');
 assert.equal((await text(f,201,'https://shop.example/upgraded')).body.itemId,created.body.itemId);
});
test('Telegram retries race atomically and replay after restart does not create again',async t=>{
 const f=await fixture(t);const results=await Promise.all([f.ingest(),f.ingest(),f.ingest()]);
 assert.ok(results.every(r=>r.status===200));assert.deepEqual(results.map(r=>r.body.status).sort(),['created','duplicate','duplicate']);
 const created=results.find(r=>r.body.status==='created').body.itemId;
 assert.ok(results.every(r=>r.body.itemId===created));assert.equal((await f.request('/items')).body.items.length,1);
 await f.restart();const replay=await f.ingest(message(1),null);assert.equal(replay.body.status,'duplicate');assert.equal(replay.body.itemId,created);
 assert.equal((await f.request('/items')).body.items.length,1);
});
test('browser owner routes are absent and legacy sessions have no reservation privilege',async t=>{
 const f=await fixture(t);const id=await seed(f);
 const token='previously-valid-owner-session',db=new DatabaseSync(f.config.dbPath);
 db.exec('CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,expires INTEGER NOT NULL)');
 db.prepare('INSERT INTO sessions VALUES(?,?)').run(createHash('sha256').update(token).digest('hex'),1900000000000);db.close();
 const owner='wishlist_owner='+token;
 for(const [p,m] of [['/session','GET'],['/setup','POST'],['/login','POST'],['/logout','POST'],['/items','POST'],['/items/'+id,'PATCH'],['/items/'+id,'DELETE']]){
  assert.equal((await f.request(p,m,undefined,owner,{Origin:''})).status,404,p);
 }
 const claim=await f.request('/items/'+id+'/reserve','POST',{},owner);assert.equal(claim.status,200);
 assert.equal((await f.request('/items','GET',undefined,owner)).body.items[0].reservation,'reserved');
 assert.equal((await f.request('/items/'+id+'/reservation','DELETE',{},owner)).status,403);
 assert.equal((await f.request('/items','GET',undefined,claim.cookie+'; '+owner)).body.items[0].reservation,'mine');
 assert.equal((await f.request('/items/'+id+'/reservation','DELETE',{},claim.cookie)).status,204);
});
test('authenticated Telegram photo creates durable public item with local JPEG',async t=>{
 const f=await fixture(t);
 assert.equal((await f.ingest(message(),jpeg,{'X-Wishlist-Ingest-Key':'wrong'})).status,403);
 const result=await f.ingest();assert.equal(result.status,200);assert.equal(result.body.status,'created');assert.match(result.body.message,/https:\/\/wishlist.example\/wishlist/);assert.ok(!result.body.message.includes(key));
 const item=(await f.request('/items')).body.items[0];assert.equal(item.id,result.body.itemId);assert.equal(item.title,'A book');assert.equal(item.description,'Read this');assert.equal(item.url,'https://shop.example/book');assert.equal(item.reservation,'available');
 assert.match(item.imageUrl,/^\/wishlist\/api\/images\/[a-f0-9]{64}\.jpg$/);
 await f.restart();assert.deepEqual((await f.request('/items')).body.items,[item]);
 const image=await f.raw(item.imageUrl);assert.equal(image.status,200);assert.deepEqual(image.bytes,Buffer.from(jpeg,'base64'));assert.equal(image.headers.get('content-type'),'image/jpeg');assert.equal(image.headers.get('cache-control'),'no-store');assert.equal(image.headers.get('x-content-type-options'),'nosniff');
 assert.equal((await stat(join(f.dir,'images'))).mode&0o777,0o700);
 assert.equal((await stat(join(f.dir,'images',item.imageUrl.split('/').pop()))).mode&0o777,0o600);
});
test('same-item guest race has one winner and cancellation requires its exact credential',async t=>{
 const f=await fixture(t),id=await seed(f),path='/items/'+id;
 const results=await Promise.all([f.request(path+'/reserve','POST',{}),f.request(path+'/reserve','POST',{})]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 const winner=results.find(r=>r.status===200),loser=results.find(r=>r.status===409);
 assert.equal(loser.headers.get('set-cookie'),null);
 assert.match(winner.cookie,/^wishlist_claim_[a-f0-9]{64}=[a-f0-9]{64}$/);
 const header=winner.headers.getSetCookie()[0];
 for(const part of ['HttpOnly','Secure','SameSite=Lax','Path=/wishlist','Max-Age=2592000'])assert.ok(header.includes(part),part);
 assert.equal((await f.request('/items')).body.items[0].reservation,'reserved');
 assert.equal((await f.request('/items','GET',undefined,winner.cookie)).body.items[0].reservation,'mine');
 for(const credential of ['',winner.cookie.split('=')[0]+'='+'0'.repeat(64),'wishlist_visitor='+winner.cookie.split('=')[1]]){
  assert.equal((await f.request(path+'/reservation','DELETE',{},credential)).status,403);
 }
 assert.equal((await f.request(path+'/reserve','POST',{},winner.cookie)).status,409);
 const cancel=await f.request(path+'/reservation','DELETE',{},winner.cookie);assert.equal(cancel.status,204);assert.equal(cancel.bytes.length,0);
 assert.match(cancel.headers.getSetCookie()[0],/Max-Age=0(?:;|$)/);
 assert.equal((await f.request('/items')).body.items[0].reservation,'available');
 assert.equal((await f.request(path+'/reservation','DELETE',{},winner.cookie)).status,403);
});
test('concurrent different-item claims retain independent cancellation cookies in either response order',async t=>{
 const f=await fixture(t),ids=[await seed(f,1),await seed(f,2)];
 const results=await Promise.all(ids.map(id=>f.request('/items/'+id+'/reserve','POST',{})));
 assert.ok(results.every(r=>r.status===200));assert.notEqual(results[0].cookie.split('=')[0],results[1].cookie.split('=')[0]);
 for(const order of [results,[...results].reverse()]){
  const jar=mergeCookies('',...order);assert.ok((await f.request('/items','GET',undefined,jar)).body.items.every(i=>i.reservation==='mine'));
 }
 const jar=mergeCookies('',...results);
 const wrong=await f.request('/items/'+ids[1]+'/reservation','DELETE',{},results[0].cookie);assert.equal(wrong.status,403);
 const cancelled=await f.request('/items/'+ids[0]+'/reservation','DELETE',{},jar);assert.equal(cancelled.status,204);
 const remaining=mergeCookies(jar,cancelled);assert.equal(remaining,results[1].cookie);
 assert.equal((await f.request('/items/'+ids[1]+'/reservation','DELETE',{},remaining)).status,204);
});
test('late cancellation and orphan cleanup responses cannot erase a replacement claim cookie',async t=>{
 const f=await fixture(t),id=await seed(f),path='/items/'+id;
 const old=await f.request(path+'/reserve','POST',{});
 const delayedCancel=await f.request(path+'/reservation','DELETE',{},old.cookie);assert.equal(delayedCancel.status,204);
 const fresh=await f.request(path+'/reserve','POST',{});assert.equal(fresh.status,200);assert.notEqual(old.cookie.split('=')[0],fresh.cookie.split('=')[0]);
 const delayedCleanup=await f.request('/items','GET',undefined,old.cookie);
 const staleDelete=await f.request(path+'/reservation','DELETE',{},old.cookie);assert.equal(staleDelete.status,403);
 for(const response of [delayedCancel,delayedCleanup,staleDelete]){
  const jar=mergeCookies(mergeCookies(old.cookie,fresh),response);
  assert.ok(jar.includes(fresh.cookie));assert.equal((await f.request('/items','GET',undefined,jar)).body.items[0].reservation,'mine');
 }
});
test('claims persist across restart and expire exactly after 30 days without extending on reads',async t=>{
 const f=await fixture(t),id=await seed(f),path='/items/'+id;
 const claimed=await f.request(path+'/reserve','POST',{});await f.restart();
 f.advance(30*day-1);assert.equal((await f.request('/items','GET',undefined,claimed.cookie)).body.items[0].reservation,'mine');
 assert.equal((await f.request(path+'/reserve','POST',{})).status,409);
 f.advance(1);await f.restart();
 const expired=await f.request('/items','GET',undefined,claimed.cookie);assert.equal(expired.body.items[0].reservation,'available');
 assert.match(expired.headers.getSetCookie()[0],/Max-Age=0(?:;|$)/);
 assert.equal((await f.request(path+'/reservation','DELETE',{},claimed.cookie)).status,403);
 assert.equal((await f.request(path+'/reserve','POST',{})).status,200);
});
test('reservation mutations enforce exact Origin, JSON object bodies and 32 KiB before changing state',async t=>{
 const f=await fixture(t);let messageId=800;
 for(const [suffix,method] of [['/reserve','POST'],['/reservation','DELETE']]){
  const id=await seed(f,messageId++),path='/items/'+id;
  const claim=method==='DELETE'?await f.request(path+'/reserve','POST',{}):null;
  const cookie=claim?.cookie??'';
  for(const badOrigin of [undefined,'', 'null','http://wishlist.example',origin+'/',origin+'.attacker.example',origin+', https://evil.example']){
   assert.equal((await f.request(path+suffix,method,{},cookie,{Origin:badOrigin})).status,403,badOrigin);
  }
  for(const type of ['', 'text/plain','application/jsonp'])assert.equal((await f.request(path+suffix,method,{},cookie,{'Content-Type':type})).status,415,type);
  for(const body of ['{','', 'null','[]','"text"','1'])assert.equal((await f.raw('/wishlist/api'+path+suffix,method,body,cookie,{},false)).status,400,body);
  const over=JSON.stringify({padding:'x'.repeat(32768)});assert.equal((await f.raw('/wishlist/api'+path+suffix,method,over,cookie,{},false)).status,413);
  assert.equal((await f.request('/items','GET',undefined,cookie)).body.items[0].reservation,claim?'mine':'available');
  const boundary=JSON.stringify({padding:'x'.repeat(32768-14)});assert.equal(Buffer.byteLength(boundary),32768);
  assert.equal((await f.raw('/wishlist/api'+path+suffix,method,boundary,cookie,{'Content-Type':'application/json; charset=utf-8'},false)).status,claim?204:200);
 }
});
test('reservation attempt throttle returns 429 then resets after 15 minutes',async t=>{
 const f=await fixture(t),id=await seed(f),path='/items/'+id+'/reserve';
 for(let i=0;i<20;i++)assert.equal((await f.request(path,'POST',{})).status,i===0?200:409);
 assert.equal((await f.request(path,'POST',{})).status,429);
 f.advance(15*60*1000);assert.equal((await f.request(path,'POST',{})).status,409);
});
test('normal cookie-bearing guests are limited to 16 active claims',async t=>{
 const f=await fixture(t);let jar='';
 for(let i=0;i<16;i++){const id=await seed(f,i+1),claim=await f.request('/items/'+id+'/reserve','POST',{},jar);assert.equal(claim.status,200);jar=mergeCookies(jar,claim);}
 const id=await seed(f,17),blocked=await f.request('/items/'+id+'/reserve','POST',{},jar);assert.equal(blocked.status,429);assert.equal(blocked.body.error,'Too many active reservations');
 const items=(await f.request('/items','GET',undefined,jar)).body.items;assert.equal(items.filter(i=>i.reservation==='mine').length,16);assert.equal(items.find(i=>i.id===id).reservation,'available');
});
test('ingest authenticates the header and exact numeric private human owner before writes',async t=>{
 const f=await fixture(t);let id=400;
 for(const headers of [{'X-Wishlist-Ingest-Key':undefined},{'X-Wishlist-Ingest-Key':''},{'X-Wishlist-Ingest-Key':'wrong'},{'X-Wishlist-Ingest-Key':'Bearer '+key}])assert.equal((await f.ingest(message(id++),jpeg,headers)).status,403);
 for(const extra of [
  {from:{id:'141023937',is_bot:false}},{from:{id:141023938,is_bot:false}},{from:{id:141023937,is_bot:true}},{from:{id:141023937}},{from:null},
  {chat:{id:'141023937',type:'private'}},{chat:{id:141023938,type:'private'}},{chat:{id:141023937,type:'group'}},{chat:{id:141023937,type:'supergroup'}},{chat:{id:141023937,type:'channel'}},{chat:null},
 ])assert.equal((await f.ingest(message(id++,extra))).status,403,JSON.stringify(extra));
 assert.deepEqual((await f.request('/items')).body.items,[]);assert.ok(!(await readdir(f.dir)).includes('images'));
 assert.equal((await f.ingest(message(id),jpeg,{'Content-Type':'text/plain'})).status,415);
 assert.equal((await f.raw('/internal/telegram','POST','{','',{'X-Wishlist-Ingest-Key':key},false)).status,400);
 assert.equal((await f.ingest(message(id))).body.status,'created');
});
test('ingest rejects unsafe URLs and malformed link entities without consuming the message id',async t=>{
 const f=await fixture(t);let id=500;
 for(const url of ['http://shop.example/a','https://user:pass@shop.example/a','https://127.0.0.1/a','https://10.1.2.3/a','https://192.168.1.2/a','https://172.16.0.1/a','https://169.254.169.254/a','https://localhost/a','https://foo.local/a','https://foo.internal/a','https://[::1]/a','javascript:alert(1)']){
  const m=message(id,{caption:'Product',caption_entities:[{type:'text_link',offset:0,length:7,url}]});assert.equal((await f.ingest(m)).status,400,url);
  assert.equal((await f.ingest(message(id++))).body.status,'created');
 }
 for(const entity of [{offset:-1,length:1},{offset:0,length:0},{offset:0.5,length:1},{offset:0,length:50},{offset:0,length:1,url:null},{offset:0,length:1,url:''}]){
  assert.equal((await f.ingest(message(id++,{caption:'Gift',caption_entities:[{type:'text_link',url:'https://shop.example/a',...entity}]}))).status,400);
 }
 assert.equal((await f.ingest(message(id++,{caption_entities:{}}))).status,400);
 assert.equal((await f.ingest(message(id++,{caption:'https://shop.example/a https://127.0.0.1/a'}))).status,400);
 for(const message_id of [0,-1,'600',1.5,null])assert.equal((await f.ingest(message(message_id))).status,400);
});
test('reply photo must independently belong to the numeric private human owner',async t=>{
 const f=await fixture(t);let id=700;
 for(const extra of [{from:{id:9,is_bot:false}},{from:{id:'141023937',is_bot:false}},{from:{id:141023937,is_bot:true}},{chat:{id:141023937,type:'group'}},{chat:{id:9,type:'private'}},{message_id:0}]){
  const r=await f.ingest(message(id++,{photo:undefined,caption:undefined,text:'https://shop.example/a',reply_to_message:message(699,extra)}));assert.equal(r.status,extra.message_id===0?400:403);
 }
 assert.deepEqual((await f.request('/items')).body.items,[]);
});
test('opening an existing SQLite database preserves item fields and reservation credentials',async t=>{
 const f=await fixture(t),id='legacy-item',token='a'.repeat(64),credential=createHash('sha256').update(token).digest('hex');
 const data={title:'Existing gift',description:'Original',url:'https://shop.example/old',imageUrl:'https://images.example/old.jpg',price:12.5,currency:'EUR',category:'Books',priority:true,fulfilled:false};
 const db=new DatabaseSync(f.config.dbPath);db.prepare('INSERT INTO items VALUES(?,?)').run(id,JSON.stringify(data));db.prepare('INSERT INTO reservations VALUES(?,?,?)').run(id,credential,1700000000000+30*day);db.close();
 await f.restart();assert.deepEqual((await f.request('/items','GET',undefined,'wishlist_claim_'+credential+'='+token)).body.items,[{...data,id,reservation:'mine'}]);
 await seed(f);await f.restart();assert.equal((await f.request('/items')).body.items.length,2);
 assert.equal((await f.request('/items/'+id+'/reservation','DELETE',{},'wishlist_claim_'+credential+'='+token)).status,204);
});
test('Telegram truncation never splits a Unicode surrogate pair in title or description',async t=>{
 const f=await fixture(t);
 const result=await f.ingest(message(900,{caption:'a'.repeat(159)+'🎁\n'+'b'.repeat(999)+'🎁\nhttps://shop.example/unicode'}));
 assert.equal(result.status,200);assert.equal(result.body.status,'created');
 const item=(await f.request('/items')).body.items[0];
 assert.ok(item.title.isWellFormed(),'title contains an unpaired surrogate after truncation');
 assert.ok(item.description.isWellFormed(),'description contains an unpaired surrogate after truncation');
 assert.ok(item.title.length<=160);assert.ok(item.description.length<=1000);
});
