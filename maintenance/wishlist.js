import {safeUrl, safeImageUrl, filterWishes, formatPrice, reservationLabel} from './wishlist-model.js';

export async function api(path, {method='GET',body}={}) {
  if (method !== 'GET' && body === undefined) body = {};
  const response = await fetch('/wishlist/api'+path,{method,credentials:'same-origin',headers:body === undefined ? {'Accept':'application/json'} : {'Accept':'application/json','Content-Type':'application/json'},...(body === undefined ? {} : {body:JSON.stringify(body)})});
  if (!response.ok) {
    const detail = await Promise.resolve().then(()=>response.json()).catch(()=>null);
    const conflict = /\/reserve$/.test(path) ? 'This wish is no longer available. The list has been refreshed.' : 'This wish has changed. Please refresh the list and try again.';
    const capacity = detail?.error==='Too many active reservations';
    const messages = {403:'This action is not permitted. Please check your access.',409:conflict,429:capacity?'You have too many active reservations. Please cancel an existing reservation before reserving another wish.':'Too many attempts. Please wait a little before trying again.'};
    const error = new Error(messages[response.status] || 'That didn’t go through. Please try again.');
    error.status = response.status; throw error;
  }
  return response.status === 204 ? null : response.json();
}

if (typeof document !== 'undefined') {
  const $ = id=>document.getElementById(id);
  const el = (tag,text,className)=>{const n=document.createElement(tag); if(text != null)n.textContent=text;if(className)n.className=className;return n;};
  let items=[], loaded=false, loading=false, modalAction=null, lastFocus=null, busy=false;
  const notify=message=>{$('notice').textContent=message;};
  const button=(text,action,cls='')=>{const b=el('button',text,cls);b.type='button';b.addEventListener('click',action);return b;};
  function state(title,description,action,label) {
    $('state').replaceChildren(el('span','✧','empty-icon'),el('h3',title),el('p',description));
    if(action)$('state').append(button(label,action,'primary'));
    $('state').hidden=false;
  }
  function closeModal(){if(busy)return;$('modal').close();}
  $('modal-close').onclick=closeModal; $('modal-cancel').onclick=closeModal;
  $('modal').addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  $('modal').addEventListener('close',()=>{$('modal-body').replaceChildren();$('modal-error').textContent='';modalAction=null;lastFocus?.focus();});
  function dialog(title,submit,build,action) {
    lastFocus=document.activeElement; $('modal-title').textContent=title; $('modal-submit').textContent=submit;
    $('modal-body').replaceChildren();$('modal-error').textContent='';build($('modal-body'));modalAction=action;
    $('modal').showModal();
  }
  $('modal-form').addEventListener('submit',async e=>{
    e.preventDefault(); if(busy||!modalAction)return;busy=true;
    $('modal-submit').disabled=true;$('modal-close').disabled=true;$('modal-cancel').disabled=true;
    try{await modalAction();busy=false;closeModal();}catch(error){
      $('modal-error').textContent=error.message;
      if(error.status===409){
        try{await load();}
        catch{$('modal-error').textContent='We couldn’t refresh the list. Please try again.';}
      }
    }
    finally{busy=false;$('modal-submit').disabled=false;$('modal-close').disabled=false;$('modal-cancel').disabled=false;}
  });
  async function afterWrite(message) {
    // Retire the acknowledged write before attempting any fallible read.
    $('modal-body').replaceChildren(el('p',message));
    $('modal-submit').textContent='Refresh wishlist';
    modalAction=async()=>{
      try{await load();notify(message);}
      catch{throw new Error(message+' Your change is saved, but we couldn’t refresh the list. Use Refresh wishlist to try again.');}
    };
    await modalAction();
  }
  function confirm(title,description,label,action){dialog(title,label,body=>body.append(el('p',description)),action);}
  function card(item) {
    const article=el('article',null,'card'),art=el('div',null,'art');art.setAttribute('aria-hidden','true');art.textContent='✧';
    const imageUrl=safeImageUrl(item.imageUrl);
    if(imageUrl){const img=el('img');img.alt='';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';img.src=imageUrl;img.onerror=()=>{art.replaceChildren(document.createTextNode('✧'));};art.replaceChildren(img);}
    const body=el('div',null,'card-body'),badges=el('div',null,'badges');if(item.category)badges.append(el('span',item.category,'badge'));if(item.priority)badges.append(el('span','✦ Most wanted','badge wanted'));if(item.fulfilled)badges.append(el('span','Received','badge'));
    body.append(badges,el('h3',item.title));if(item.description)body.append(el('p',item.description,'description'));
    body.append(el('p',formatPrice(item.price,item.currency),'price'));
    if(!item.fulfilled)body.append(el('p',reservationLabel(item.reservation),'reservation'));
    const actions=el('div',null,'card-actions');const shop=safeUrl(item.url);
    if(shop){const link=el('a','View in shop ↗','shop');link.href=shop;link.target='_blank';link.rel='noopener noreferrer';actions.append(link);}
    if(!item.fulfilled){
      if(item.reservation==='mine')actions.append(button('Cancel reservation',()=>confirm('Changed your mind?','This wish will be available for someone else to give.','Cancel reservation',async()=>{await api('/items/'+encodeURIComponent(item.id)+'/reservation',{method:'DELETE'});await afterWrite('Reservation cancelled.');})));
      else if(item.reservation==='available')actions.append(button('I’ll gift this',()=>confirm('Keep it a surprise.','Reserve this wish so nobody else buys the same thing. This does not purchase the gift. Your reservation expires automatically after 30 days. Your reservation belongs to this browser; keep its cookies to cancel it later.','Reserve wish',async()=>{await api('/items/'+encodeURIComponent(item.id)+'/reserve',{method:'POST',body:{}});await afterWrite('Reserved by you. Keep this browser’s cookies to cancel later.');}),'primary'));
    }
    body.append(actions);
    article.append(art,body);return article;
  }
  function render(){
    const list=filterWishes(items,{query:$('search').value,category:$('category').value,sort:$('sort').value,priority:$('priority').checked,received:$('received').checked});
    $('count').textContent=loaded?`${list.length} ${list.length===1?'wish':'wishes'}`:'';
    $('grid').replaceChildren(...list.map(card));$('grid').setAttribute('aria-busy',String(loading));$('state').hidden=Boolean(list.length);
    $('price-note').hidden=!$('sort').value.startsWith('price');
    if(!loaded)return;
    if(!list.length){const filtered=$('search').value||$('category').value||$('priority').checked;
      state(filtered?'No wishes found.':$('received').checked?'No wishes received yet.':'Good things are on their way.',filtered?'Try another search or clear the filters.':'Sabrina hasn’t added any wishes here yet. Come back for a little inspiration.',filtered?reset:null,filtered?'Clear filters':undefined);}
  }
  function reset(){ $('search').value='';$('category').value='';$('priority').checked=false;$('received').checked=false;$('sort').value='priority';render(); }
  async function load(){loading=true;$('grid').setAttribute('aria-busy','true');try{
    const data=await api('/items');if(!Array.isArray(data.items))throw new Error('The wishlist response was incomplete. Please try again.');items=data.items;loaded=true;
    const selected=$('category').value;$('category').replaceChildren(new Option('All categories',''));[...new Set(items.map(i=>i.category).filter(Boolean))].sort().forEach(c=>$('category').append(new Option(c,c)));$('category').value=selected;
    loading=false;render();
  }catch(e){loading=false;$('grid').setAttribute('aria-busy','false');if(loaded){notify(e.message);throw e;}state('The wishes couldn’t load.',e.message,()=>refresh(),'Try again');}}
  async function refresh(){try{await load();}catch(e){state('A little connection hiccup.',e.message,()=>refresh(),'Try again');}}
  for(const id of ['search','category','sort','priority','received'])$(id).addEventListener(id==='search'?'input':'change',()=>{if(loaded)render();});
  $('reset').onclick=reset;
  $('share').onclick=async()=>{
    const url=location.origin+'/wishlist';try{await navigator.clipboard.writeText(url);notify('Wishlist link copied. Pass a little hint along.');}catch{
      dialog('Pass a little hint along.','Done',body=>{body.append(el('p','Copy this public link to share your wishlist.'));const wrap=el('label',null,'field');wrap.append(el('span','Public wishlist link'));const input=el('input');input.type='url';input.value=url;input.readOnly=true;wrap.append(input);body.append(wrap);queueMicrotask(()=>{input.focus();input.select();});},async()=>{});
    }
  };
  refresh();
}
