import test from 'node:test';
import assert from 'node:assert/strict';
import { api } from './wishlist.js';
import * as model from './wishlist-model.js';
const {safeUrl, filterWishes, formatPrice, reservationLabel}=model;

test('model exposes no browser creation validation or currency choices',()=>{
  assert.equal('validateWish' in model,false);
  assert.equal('CURRENCIES' in model,false);
});

test('filters, sorts, and never mutates the source', () => {
  const items = [{id:'a',title:'Tea',description:'Warm cup',category:'Home',price:20,currency:'USD',priority:false},{id:'b',title:'<script>',category:'Home',price:5,currency:'USD',priority:true},{id:'c',title:'Done',fulfilled:true}];
  assert.deepEqual(filterWishes(items,{query:'<script>',category:'Home'}).map(x=>x.id),['b']);
  assert.deepEqual(filterWishes(items,{query:' WARM '}).map(x=>x.id),['a']);
  assert.deepEqual(filterWishes(items,{}).map(x=>x.id),['b','a']);
  assert.equal(filterWishes(items,{received:true})[0].id,'c');
  assert.equal(filterWishes(items,{priority:true}).length,1);
  assert.equal(filterWishes(items,{sort:'price-asc'})[0].id,'b');
  assert.equal(filterWishes(items,{sort:'price-desc'})[0].id,'a');
  assert.equal(filterWishes(items,{sort:'title'})[0].id,'b');
  assert.deepEqual(filterWishes(items,{category:'Missing'}),[]);
  assert.equal(items[0].id,'a');
});

test('price sorting groups currencies without conversion and puts missing prices last',()=>{
  const items=[{id:'u',price:1,currency:'USD'},{id:'e',price:50,currency:'EUR'},{id:'n',price:null,currency:'USD'},{id:'m',currency:'EUR'}];
  for(const sort of ['price-asc','price-desc'])assert.deepEqual(filterWishes(items,{sort}).map(i=>i.id),['e','u','n','m']);
});

test('formats prices and public reservation labels', () => {
  for(const price of [null,undefined,NaN,Infinity])assert.equal(formatPrice(price,'USD'),'Price not listed');
  assert.equal(formatPrice(12,'bad-currency'),'Price not listed');
  assert.match(formatPrice(12.3,'USD'),/12\.30/);
  assert.equal(reservationLabel('mine'),'Reserved by you');
  assert.equal(reservationLabel('reserved'),'Already reserved');
  assert.equal(reservationLabel('available'),'Available to gift');
});

test('API mutations include same-origin credentials and JSON even for DELETE', async () => {
  const original=globalThis.fetch; let request;
  globalThis.fetch=async (path,options)=>{request={path,...options};return new Response(null,{status:204});};
  try {
    assert.equal(await api('/items/test/reservation',{method:'DELETE'}),null);
    assert.equal(request.credentials,'same-origin');
    assert.equal(request.body,'{}');
    assert.equal(request.headers['Content-Type'],'application/json');
    assert.equal(request.path,'/wishlist/api/items/test/reservation');
  } finally {globalThis.fetch=original;}
});

test('shop URLs reject relative paths, unsafe schemes and credentials', () => {
  for(const url of [null,{},'javascript:alert(1)','data:image/jpeg;base64,abc','http://example.com','https://me:pw@example.com','//example.com','/wishlist/api/images/'+ 'a'.repeat(64)+'.jpg','/shop','./shop']) assert.equal(safeUrl(url),'');
  assert.equal(safeUrl('https://example.com/a?q=1'),'https://example.com/a?q=1');
});
