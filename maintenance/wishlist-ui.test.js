import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as model from './wishlist-model.js';

// Dependency-free DOM/event harness exercising real UI handlers.
class Node {
  constructor(tag='div') { this.tagName=tag;this.children=[];this.listeners={};this.value='';this.checked=false;this.hidden=false;this.textContent='';this.open=false; }
  append(...nodes) {this.children.push(...nodes);}
  replaceChildren(...nodes) {this.children=[...nodes];this.textContent='';}
  addEventListener(type,fn) {(this.listeners[type]??=[]).push(fn);}
  async emit(type,event={preventDefault(){}}) {for(const fn of this.listeners[type]||[]) await fn(event);}
  setAttribute(name,value) {this[name]=value;}
  showModal() {this.open=true;}
  close() {this.open=false;void this.emit('close');}
  focus() {this.focused=true;}
  select() {this.selected=true;}
  querySelector(tag) {return descendants(this).find(n=>n.tagName===tag);}
}
const descendants=node=>node.children.flatMap(n=>[n,...descendants(n)]);
const text=node=>[node.textContent,...node.children.map(text)].join(' ');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function ui({pathname='/wishlist',mutationStatus=204,failReload=false,reservation='available',items,failInitial=false,holdWrite=false}={}) {
  const ids=['notice','state','modal','modal-close','modal-cancel','modal-body','modal-error','modal-title','modal-submit','modal-form','grid'];
  const nodes=Object.fromEntries(ids.map(id=>[id,new Node()]));
  const document={getElementById:id=>nodes[id],createElement:tag=>new Node(tag),createTextNode:value=>{const n=new Node('#text');n.textContent=value;return n;}};
  let itemRequests=0,releaseWrite;const requests=[];
  const writeGate=holdWrite?new Promise(resolve=>{releaseWrite=resolve;}):null;
  const fetch=async(path,options)=>{
    requests.push({path,method:options.method});
    if(options.method!=='GET'){await writeGate;return {ok:mutationStatus<400,status:mutationStatus,json:async()=>({})};}
    if(failInitial||(itemRequests++>0&&failReload))throw new Error('Network offline');
    return {ok:true,status:200,json:async()=>({items:items??[{id:'one',title:'Tea',category:'Home',reservation,currency:'USD'}]})};
  };
  const source=readFileSync(new URL('./wishlist.js',import.meta.url),'utf8').replace(/^import .*;\n/,'').replace('export async function api','async function api');
  vm.runInNewContext(source,{...model,document,fetch,location:{pathname,hash:'',origin:'https://example.test'},history:{},URLSearchParams,Option:class extends Node{constructor(label,value){super('option');this.textContent=label;this.value=value;}},navigator:{},queueMicrotask});
  await tick();
  const click=async label=>{const target=Object.values(nodes).flatMap(n=>descendants(n)).find(n=>n.tagName==='button'&&n.textContent===label);assert.ok(target,`button ${label} exists`);await target.emit('click');};
  return {nodes,click,requests,recover:()=>{failReload=false;failInitial=false;},releaseWrite,submit:()=>nodes['modal-form'].emit('submit')};
}

test('page has the requested heading without search, filters, sharing or extra copy',async()=>{
  const html=readFileSync(new URL('./wishlist.html',import.meta.url),'utf8');
  const css=readFileSync(new URL('./wishlist.css',import.meta.url),'utf8');
  assert.match(css,/\.sr-only\{/);
  assert.match(html,/<h1 id="wishlist-title" class="wishlist-title">sabrina's wishlist<\/h1>/);
  assert.match(css,/\.wishlist-title\{/);
  assert.doesNotMatch(html,/<header|<footer|id="(?:search|category|sort|priority|received|reset|share|count|price-note|privacy-note|intro|eyebrow)"|little wishes|big smiles|Thoughtfulness|Made of little wishes/);
  const {nodes}=await ui({items:[{id:'one',title:'Tea',reservation:'available'},{id:'two',title:'Book',reservation:'reserved'},{id:'three',title:'Received',fulfilled:true}]});
  assert.equal(nodes.grid.children.length,2);
  assert.match(text(nodes.grid),/Tea.*Book/);
  assert.doesNotMatch(text(nodes.grid),/Price not listed/);
});

test('wishlist is public on every path without browser creation, owner UI or session requests',async()=>{
  const html=readFileSync(new URL('./wishlist.html',import.meta.url),'utf8');
  const source=readFileSync(new URL('./wishlist.js',import.meta.url),'utf8');
  assert.doesNotMatch(html,/manage-link|public-link|id="add"|id="logout"|Owner access|\/wishlist\/manage/);
  assert.doesNotMatch(source,/\b(?:manage|setupToken|session|owner|auth|validateWish|CURRENCIES|FormData)\b|localStorage|location\.hash|\/login|\/logout|\/setup|Mark received|Reset reservation|Delete wish|Add wish/);
  for(const pathname of ['/wishlist','/wishlist/manage','/anything']){
    const {requests,click}=await ui({pathname});
    assert.deepEqual(requests,[{path:'/wishlist/api/items',method:'GET'}]);
    await click('I’ll gift this');
  }
});

test('cards allow exact local JPEG image paths and legacy HTTPS images, never relative shop links',async()=>{
  const local='/wishlist/api/images/'+'ab09'.repeat(16)+'.jpg';
  const invalid=[local+'?x=1',local+'#x',local+'\n',local+'\r',local.replace('ab09','AB09'),local.replace('.jpg','.png'),local.replace('ab09','ab0'),'/wishlist/api/images/../secret.jpg','//evil.test'+local,'/'+local,'./'+local,'/shop','javascript:alert(1)','http://example.test/a.jpg','https://me:password@example.test/a.jpg'];
  for(const imageUrl of [local,'https://images.example.test/photo.jpg',...invalid]){
    const {nodes}=await ui({items:[{id:'one',title:'Tea',reservation:'available',imageUrl,url:local}]});
    const images=descendants(nodes.grid).filter(n=>n.tagName==='img');
    assert.equal(images.length,invalid.includes(imageUrl)?0:1,JSON.stringify(imageUrl));
    if(images.length){
      assert.equal(images[0].src,imageUrl);
      assert.equal(images[0].referrerPolicy,'no-referrer');
      images[0].onerror();
      assert.equal(descendants(nodes.grid).filter(n=>n.tagName==='img').length,0);
      assert.match(text(nodes.grid),/✧/);
    }
    assert.equal(descendants(nodes.grid).filter(n=>n.tagName==='a').length,0);
  }
});

for(const label of ['I’ll gift this','Cancel reservation']) {
  test(`${label} refresh retry does not replay acknowledged write`,async()=>{
    const {nodes,click,requests,recover,submit}=await ui({failReload:true,reservation:label==='Cancel reservation'?'mine':'available'});
    await click(label);await submit();
    assert.equal(nodes['modal-submit'].textContent,'Refresh wishlist');
    assert.match(nodes['modal-error'].textContent,/saved.*couldn’t refresh/i);
    recover();await submit();
    assert.equal(requests.filter(r=>r.method!=='GET').length,1);
    assert.equal(requests.at(-1).method,'GET');
    assert.equal(nodes.modal.open,false);
  });
}

test('API errors use endpoint-specific conflicts and whitelisted capacity guidance',async()=>{
  const source=readFileSync(new URL('./wishlist.js',import.meta.url),'utf8').replace(/^import .*;\n/,'').replace('export async function api','async function api').split("if (typeof document")[0];
  for(const [path,status,error,expected] of [
    ['/items/one/reserve',429,'Too many active reservations',/cancel an existing reservation/i],
    ['/items/one/reserve',429,'private internal details',/wait a little/i],
    ['/items/one/reserve',409,undefined,/no longer available.*refreshed/i],
    ['/items/one/reservation',409,undefined,/changed.*refresh/i],
  ]) {
    const context=vm.createContext({fetch:async()=>({ok:false,status,...(error===undefined?{}:{json:async()=>({error})})})});
    vm.runInContext(source,context);
    await assert.rejects(context.api(path,{method:'POST'}),e=>{assert.equal(e.status,status);assert.match(e.message,expected);assert.doesNotMatch(e.message,/private internal details/);return true;});
  }
});

test('reservation confirmation discloses 30-day expiry and browser cookies',async()=>{
  const {nodes,click}=await ui();await click('I’ll gift this');
  assert.match(text(nodes['modal-body']),/30 days/);
  assert.match(text(nodes['modal-body']),/keep its cookies to cancel it later/);
});

test('pending reservations prevent duplicate submission and all dialog closing',async()=>{
  const {nodes,click,requests,submit,releaseWrite}=await ui({holdWrite:true});
  await click('I’ll gift this');
  const pending=submit();
  await tick();
  await submit();
  for(const id of ['modal-submit','modal-close','modal-cancel'])assert.equal(nodes[id].disabled,true);
  nodes['modal-close'].onclick();nodes['modal-cancel'].onclick();
  let prevented=false;
  await nodes.modal.emit('cancel',{preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
  assert.equal(nodes.modal.open,true);
  assert.deepEqual(requests,[{path:'/wishlist/api/items',method:'GET'},{path:'/wishlist/api/items/one/reserve',method:'POST'}]);
  releaseWrite();await pending;
  assert.equal(nodes.modal.open,false);
  for(const id of ['modal-submit','modal-close','modal-cancel'])assert.equal(nodes[id].disabled,false);
});

test('plain list preserves API order and keeps reservation controls',async()=>{
  const items=[{id:'one',title:'Tea',reservation:'mine'},{id:'two',title:'Book',reservation:'reserved'},{id:'three',title:'Gifted',fulfilled:true}];
  const {nodes}=await ui({items});
  assert.equal(nodes.grid.children.length,2);
  assert.match(text(nodes.grid),/Tea.*Cancel reservation.*Book.*Already reserved/);
  assert.doesNotMatch(text(nodes.grid),/Gifted/);
});

test('empty and offline initial loads offer useful public states and GET-only recovery',async()=>{
  const empty=await ui({items:[]});
  assert.match(text(empty.nodes.state),/No wishes yet/);
  assert.equal(empty.nodes.state.className,'empty');
  assert.equal(empty.nodes.state.hidden,false);
  assert.equal(empty.nodes.grid.children.length,0);
  assert.equal(descendants(empty.nodes.state).filter(n=>n.tagName==='button').length,0);
  const {nodes,requests,recover,click}=await ui({failInitial:true});
  assert.match(text(nodes.state),/couldn’t load.*Network offline/);
  assert.equal(nodes.grid['aria-busy'],'false');
  recover();await click('Try again');
  assert.equal(nodes.state.hidden,true);assert.equal(nodes.grid.children.length,1);
  assert.deepEqual(requests.map(r=>r.method),['GET','GET']);
});

test('remote shop links remain isolated and item content is rendered as text',async()=>{
  const title='<img src=x onerror=alert(1)>',description='<script>bad()</script>';
  const {nodes}=await ui({items:[{id:'one',title,description,url:'https://shop.example.test/gift',reservation:'available'}]});
  assert.match(text(nodes.grid),/<img src=x onerror=alert\(1\)>/);
  assert.match(text(nodes.grid),/<script>bad\(\)<\/script>/);
  assert.equal(descendants(nodes.grid).filter(n=>n.tagName==='script'||n.tagName==='img').length,0);
  const link=descendants(nodes.grid).find(n=>n.tagName==='a');
  assert.equal(link.href,'https://shop.example.test/gift');assert.equal(link.target,'_blank');assert.equal(link.rel,'noopener noreferrer');
});

test('conflict followed by offline refresh stays contained and unlocks dialog',async()=>{
  const {nodes,click,submit}=await ui({mutationStatus:409,failReload:true});
  await click('I’ll gift this');
  await assert.doesNotReject(submit());
  assert.equal(nodes.modal.open,true);
  assert.match(nodes['modal-error'].textContent,/couldn’t refresh.*try again/i);
  assert.doesNotMatch(nodes['modal-error'].textContent,/has been refreshed/);
  for(const id of ['modal-submit','modal-close','modal-cancel'])assert.equal(nodes[id].disabled,false);
});
