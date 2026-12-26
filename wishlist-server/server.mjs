import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {mkdirSync,writeFileSync,readFileSync,chmodSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
const DAY=24*60*60*1000;
const hash=s=>createHash('sha256').update(s).digest('hex');
const random=()=>randomBytes(32).toString('hex');
function fail(status,message){throw Object.assign(new Error(message),{status});}
function requireIngestKey(key){
 if(typeof key!=='string'||key.length<32||key.length>256||!/^[\x21-\x7e]+$/.test(key)||new Set(key).size<8)throw new Error('A strong ingest key is required');
 return key;
}
function validate(data,previous={title:'',description:'',url:'',imageUrl:'',price:null,currency:'USD',category:'',priority:false,fulfilled:false}){
 const item={...previous};
 for(const [key,value] of Object.entries(data)){
  if(!Object.hasOwn(previous,key)||key==='id')fail(400,'Unknown field');item[key]=value;
 }
 for(const [key,max] of [['title',160],['description',1000],['category',64]])if(typeof item[key]!=='string'||item[key].length>max||(key==='title'&&!item[key].trim()))fail(400,'Invalid '+key);
 for(const key of ['priority','fulfilled'])if(typeof item[key]!=='boolean')fail(400,'Invalid '+key);
 if(item.price!==null&&(typeof item.price!=='number'||!Number.isFinite(item.price)||item.price<0||item.price>Number.MAX_SAFE_INTEGER/100||Math.round(item.price*100)/100!==item.price))fail(400,'Invalid price');
 if(!['USD','UZS','EUR','GBP','RUB','AED'].includes(item.currency))fail(400,'Invalid currency');
 for(const key of ['url','imageUrl']){
  if(typeof item[key]!=='string'||item[key].length>2048)fail(400,'Invalid URL');
  if(!item[key])continue;
  let u;try{u=new URL(item[key]);}catch{fail(400,'Invalid URL');}
  const h=u.hostname.toLowerCase().replace(/\.$/,'');
  if(u.protocol!=='https:'||u.username||u.password||!h.includes('.')||h.includes(':')||/^(localhost|.*\.localhost|.*\.local|.*\.internal)$/.test(h)||/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2[0-9]|3[01])|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))(?:\.|$)/.test(h)||/^(22[4-9]|23[0-9]|24[0-9]|25[0-5])\./.test(h))fail(400,'Unsafe URL');
 }
 return item;
}
function telegramText(message){
 const text=message.caption??message.text??'';
 if(typeof text!=='string')fail(400,'Invalid message text');
 const entities=message.caption!==undefined?message.caption_entities:message.entities;
 if(entities!==undefined&&!Array.isArray(entities))fail(400,'Invalid entities');
 const links=[],spans=[];
 for(const entity of entities??[]){
  if(!entity||!['url','text_link'].includes(entity.type))continue;
  const {offset,length}=entity;
  if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<=0||offset+length>text.length)fail(400,'Invalid link entity');
  links.push(entity.type==='text_link'?entity.url:text.slice(offset,offset+length));
  spans.push([offset,offset+length]);
 }
 for(const match of text.matchAll(/https?:\/\/[^\s]+/gi)){links.push(match[0]);spans.push([match.index,match.index+match[0].length]);}
 // Validate every supplied product link, not only the first one selected.
 for(const url of links){
  if(typeof url!=='string'||!url)fail(400,'Invalid link URL');
  validate({title:'Wishlist item',url});
 }
 const clean=text.split('').map((char,index)=>spans.some(([a,b])=>index>=a&&index<b)?'':char).join('');
 const lines=clean.split('\n').map(s=>s.trim()).filter(Boolean);
 // Keep the UTF-16 length bounds without retaining half an astral character.
 const truncate=(value,max)=>value.slice(0,max).replace(/[\uD800-\uDBFF]$/,'');
 return validate({title:truncate(lines.shift()||'Wishlist item',160),description:truncate(lines.join('\n'),1000),url:links[0]??''});
}
export function createWishlistServer({dbPath,origin,ingestKey,ownerId=141023937,imageDir=join(dirname(dbPath),'images'),now=Date.now,secureCookies=new URL(origin).protocol==='https:',allowedOrigins=[origin]}) {
 requireIngestKey(ingestKey);
 const db=new DatabaseSync(dbPath);
 db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS telegram_messages(chat INTEGER NOT NULL,message INTEGER NOT NULL,item TEXT,PRIMARY KEY(chat,message));
 CREATE TABLE IF NOT EXISTS telegram_pending(chat INTEGER PRIMARY KEY,message INTEGER NOT NULL,image TEXT NOT NULL,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS telegram_photo_sequence(chat INTEGER PRIMARY KEY,message INTEGER NOT NULL);
 INSERT OR IGNORE INTO telegram_photo_sequence SELECT chat,message FROM telegram_pending;

 CREATE TABLE IF NOT EXISTS reservations(item TEXT PRIMARY KEY,visitor TEXT NOT NULL,expires INTEGER NOT NULL);`);
 const limits=new Map();
 function throttle(req,kind,max){
  const time=now();for(const [key,value] of limits)if(value.expires<=time)limits.delete(key);
  const forwarded=req.headers['x-forwarded-for'];
  const ip=typeof forwarded==='string'&&forwarded.length<=64?forwarded:req.socket.remoteAddress;
  const key=kind+':'+ip;let entry=limits.get(key);
  if(!entry){if(limits.size>=10000)fail(429,'Too many requests');entry={count:0,expires:time+15*60*1000};limits.set(key,entry);}
  if(++entry.count>max)fail(429,'Too many requests');
 }

 function cookie(res,name,value,days,strict=true){res.setHeader('Set-Cookie',[...(res.getHeader('Set-Cookie')??[]),`${name}=${value}; HttpOnly${secureCookies?'; Secure':''}; SameSite=${strict?'Strict':'Lax'}; Path=/wishlist; Max-Age=${days*86400}`]);}
 const claimCookie=credentialHash=>'wishlist_claim_'+credentialHash;

 const server=http.createServer(async(req,res)=>{
  const send=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(status===204?undefined:JSON.stringify(body));};
  try{
   const path=new URL(req.url,'http://localhost').pathname;
   if(path==='/internal/telegram'&&req.method==='POST'){
    const supplied=req.headers['x-wishlist-ingest-key'];
    if(typeof supplied!=='string'||!ingestKey||!timingSafeEqual(Buffer.from(hash(supplied),'hex'),Buffer.from(hash(ingestKey),'hex')))fail(403,'Invalid ingest key');
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))fail(415,'JSON required');
    let size=0,chunks=[];for await(const chunk of req){size+=chunk.length;if(size>8*1024*1024)fail(413,'Body too large');chunks.push(chunk);}
    let body;try{body=JSON.parse(Buffer.concat(chunks).toString());}catch{fail(400,'Invalid JSON');}
    const m=body?.message;
    if(!m||m.from?.id!==ownerId||m.chat?.id!==ownerId||m.chat?.type!=='private'||m.from?.is_bot!==false)fail(403,'Private owner message required');
    if(!Number.isSafeInteger(m.message_id)||m.message_id<=0)fail(400,'Invalid message id');
    db.exec('BEGIN IMMEDIATE');
    try{
    const previous=db.prepare('SELECT item FROM telegram_messages WHERE chat=? AND message=?').get(m.chat.id,m.message_id);
    if(previous){db.exec('COMMIT');return send(200,{status:'duplicate',...(previous.item?{itemId:previous.item}:{}),message:'This Telegram message was already received.'});}
    const data=telegramText(m),url=data.url;
    db.prepare('DELETE FROM telegram_pending WHERE expires<=?').run(now());
    let filename,usedPending=false;
    const source=m.photo?m:m.reply_to_message?.photo?m.reply_to_message:null;
    if(source){
     if(source.from?.id!==ownerId||source.chat?.id!==ownerId||source.chat?.type!=='private'||source.from?.is_bot!==false)fail(403,'Private owner photo required');
     if(!Number.isSafeInteger(source.message_id)||source.message_id<=0||(source!==m&&source.message_id>=m.message_id))fail(400,'Invalid photo message id');
     if(!Array.isArray(source.photo)||!source.photo.length||source.photo.some(p=>!p||typeof p.file_id!=='string'||!p.file_id||!Number.isSafeInteger(p.width)||p.width<=0||!Number.isSafeInteger(p.height)||p.height<=0))fail(400,'Invalid Telegram photo');
     if(typeof body.imageBase64!=='string')fail(400,'Photo required');
     if(body.imageBase64.length>Math.ceil(5*1024*1024/3)*4)fail(413,'Photo too large');
     if(!/^[A-Za-z0-9+/]*={0,2}$/.test(body.imageBase64))fail(400,'Invalid base64 image');
     const image=Buffer.from(body.imageBase64,'base64');
     if(image.toString('base64')!==body.imageBase64)fail(400,'Invalid base64 image');
     if(image.length>5*1024*1024)fail(413,'Photo too large');
     if(image.length<4||image[0]!==255||image[1]!==216||image[2]!==255||image.at(-2)!==255||image.at(-1)!==217)fail(400,'JPEG required');
     filename=hash(image)+'.jpg';mkdirSync(imageDir,{recursive:true,mode:0o700});chmodSync(imageDir,0o700);writeFileSync(join(imageDir,filename),image,{mode:0o600});
     // Download completion is not Telegram message order. Keep the high-water
     // mark even after consumption/expiry so a delayed older photo cannot return.
     const latest=db.prepare('SELECT message FROM telegram_photo_sequence WHERE chat=?').get(m.chat.id);
     if(!url&&latest&&source.message_id<=latest.message){
      db.prepare('INSERT INTO telegram_messages VALUES(?,?,NULL)').run(m.chat.id,m.message_id);
      db.exec('COMMIT');
      return send(200,{status:'duplicate',message:'This photo is not newer than the latest received photo. No pending photo was changed.'});
     }
     db.prepare('INSERT INTO telegram_photo_sequence VALUES(?,?) ON CONFLICT(chat) DO UPDATE SET message=MAX(message,excluded.message)').run(m.chat.id,source.message_id);
    }else{
     if(Object.hasOwn(body,'imageBase64'))fail(400,'Telegram photo required for supplied image');
     if(url){filename=db.prepare('SELECT image FROM telegram_pending WHERE chat=? AND message<?').get(m.chat.id,m.message_id)?.image;usedPending=!!filename;}
    }
    if(!filename||!url){
     if(filename)db.prepare('INSERT OR REPLACE INTO telegram_pending VALUES(?,?,?,?)').run(m.chat.id,source.message_id,filename,now()+DAY);
     // Missing media may still be downloading. Do not make this URL terminal:
     // retrying the same message must work, including after a process restart.
     if(filename)db.prepare('INSERT INTO telegram_messages VALUES(?,?,NULL)').run(m.chat.id,m.message_id);
     db.exec('COMMIT');
     return send(200,{status:filename?'pending':'needs-photo',message:filename?'Photo saved for 24 hours. Send the HTTPS product link next.':'No earlier photo is ready. Wait for the photo-saved confirmation, then resend the HTTPS link or retry this message. No item was added.'});
    }
    data.imageUrl='/wishlist/api/images/'+filename;
    const id=random();db.prepare('INSERT INTO items VALUES(?,?)').run(id,JSON.stringify(data));
    db.prepare('INSERT INTO telegram_messages VALUES(?,?,?)').run(m.chat.id,m.message_id,id);
    const pending=db.prepare('SELECT message FROM telegram_pending WHERE chat=?').get(m.chat.id);
    if(pending&&(usedPending||source?.message_id===pending.message)){
     db.prepare('UPDATE telegram_messages SET item=? WHERE chat=? AND message=?').run(id,m.chat.id,pending.message);
     db.prepare('DELETE FROM telegram_pending WHERE chat=?').run(m.chat.id);
    }
    db.exec('COMMIT');
    return send(200,{status:'created',itemId:id,message:'Added to your wishlist: '+origin+'/wishlist'});
    }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
   }
   const imageMatch=path.match(/^\/wishlist\/api\/images\/([a-f0-9]{64}\.jpg)$/);
   if(imageMatch&&req.method==='GET'){
    let image;try{image=readFileSync(join(imageDir,imageMatch[1]));}catch(e){if(e.code==='ENOENT')return send(404,{error:'Not found'});throw e;}
    res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Disposition':'inline; filename="'+imageMatch[1]+'"','Cross-Origin-Resource-Policy':'same-origin'});return res.end(image);
   }
   const claimMatch=path.match(/^\/wishlist\/api\/items\/([^/]+)\/(reserve|reservation)$/);
   const claimAction=claimMatch&&((req.method==='POST'&&claimMatch[2]==='reserve')||(req.method==='DELETE'&&claimMatch[2]==='reservation'));
   const list=path==='/wishlist/api/items'&&req.method==='GET';
   if(path==='/wishlist/api/health'&&req.method==='GET')return send(200,{ok:true});
   if(!claimAction&&!list)return send(404,{error:'Not found'});
   const cookies=Object.fromEntries((req.headers.cookie??'').split(';').map(x=>x.trim().split('=')));
   let body={};
   if(!['GET','HEAD'].includes(req.method)){
    if(!allowedOrigins.includes(req.headers.origin))fail(403,'Origin not allowed');
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))fail(415,'JSON required');
    let size=0,chunks=[];for await(const chunk of req){size+=chunk.length;if(size>32768)fail(413,'Body too large');chunks.push(chunk);}
    try{body=JSON.parse(Buffer.concat(chunks).toString());}catch{fail(400,'Invalid JSON');}
    if(!body||Array.isArray(body)||typeof body!=='object')fail(400,'JSON object required');
   }

   db.prepare('DELETE FROM reservations WHERE expires<=?').run(now());
   // Immutable claim-hash names prevent both cross-item overwrites and late
   // cancellation/cleanup responses from deleting a replacement claim's cookie.
   const claims=new Map();
   for(const [name,value] of Object.entries(cookies))if(/^wishlist_claim_[a-f0-9]{64}$/.test(name)){
    const credentialHash=name.slice('wishlist_claim_'.length);
    const claim=db.prepare('SELECT item FROM reservations WHERE visitor=?').get(credentialHash);
    if(/^[a-f0-9]{64}$/.test(value)&&claim&&credentialHash===hash(value))claims.set(claim.item,credentialHash);
    else cookie(res,name,'',0,false);
   }
   const present=row=>{const claim=db.prepare('SELECT visitor FROM reservations WHERE item=?').get(row.id);return {...JSON.parse(row.data),id:row.id,reservation:!claim?'available':claim.visitor===claims.get(row.id)?'mine':'reserved'};};
   if(claimAction){
    throttle(req,'reservation',20);
    const id=claimMatch[1];
    if(req.method==='DELETE'){

     const removed=db.prepare('DELETE FROM reservations WHERE item=? AND visitor=?').run(id,claims.get(id)??'');
     if(!removed.changes)fail(403,'Not your reservation');cookie(res,claimCookie(claims.get(id)),'',0,false);return send(204);
    }

    const row=db.prepare('SELECT * FROM items WHERE id=?').get(id);if(!row)fail(404,'Item not found');
    if(JSON.parse(row.data).fulfilled)fail(409,'Item fulfilled');
    if(claims.size>=16)fail(429,'Too many active reservations');
    const visitor=random();
    const inserted=db.prepare('INSERT OR IGNORE INTO reservations VALUES(?,?,?)').run(id,hash(visitor),now()+30*DAY);
    if(!inserted.changes)fail(409,'Already reserved');
    cookie(res,claimCookie(hash(visitor)),visitor,30,false);return send(200,{reservation:'mine'});
   }
   if(path==='/wishlist/api/items'&&req.method==='GET')return send(200,{items:db.prepare('SELECT * FROM items ORDER BY rowid DESC').all().map(present)});

   return send(404,{error:'Not found'});
  }catch(e){if(!res.headersSent)send(e.status??500,{error:e.status?e.message:'Internal error'});else res.end();}
 });
 server.requestTimeout=15000;server.headersTimeout=10000;
 return {server,close:async()=>{if(server.listening)await new Promise(r=>server.close(r));db.close();}};
}
export async function startWishlistService({dataDir='/var/lib/sabrina-wishlist',origin='https://sabrinababakulova.uz',port=3086,allowedOrigins,ingestKeyFile=process.env.WISHLIST_INGEST_KEY_FILE??join(dataDir,'ingest-key')}={}){
 process.umask(0o077);
 if(new URL(origin).origin!==origin||new URL(origin).protocol!=='https:')throw new Error('HTTPS origin required');
 if(!Number.isInteger(port)||port<0||port>65535)throw new Error('Invalid port');
 let ingestKey;
 try{ingestKey=requireIngestKey(readFileSync(ingestKeyFile,'utf8').trim());}catch{throw new Error('A private strong ingest key file is required');}
 chmodSync(ingestKeyFile,0o600);
 mkdirSync(dataDir,{recursive:true,mode:0o700});chmodSync(dataDir,0o700);
 const defaultOrigins=[origin,'https://sabrinababakulova.uz','https://www.sabrinababakulova.uz'];
 const app=createWishlistServer({dbPath:join(dataDir,'wishlist.sqlite'),origin,ingestKey,secureCookies:true,allowedOrigins:allowedOrigins??defaultOrigins});
 try{await new Promise((resolve,reject)=>{app.server.once('error',reject);app.server.listen(port,'127.0.0.1',resolve);});}catch(e){await app.close();throw e;}
 return app;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 startWishlistService({dataDir:process.env.WISHLIST_DATA_DIR,origin:process.env.WISHLIST_ORIGIN,port:process.env.WISHLIST_PORT===undefined?3086:Number(process.env.WISHLIST_PORT),allowedOrigins:process.env.WISHLIST_ALLOWED_ORIGINS?.split(',').map(s=>s.trim()).filter(Boolean)}).then(app=>{
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>app.close().then(()=>process.exit(0)));
 }).catch(()=>{console.error('Wishlist service failed to start');process.exitCode=1;});
}
