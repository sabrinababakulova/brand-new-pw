'use strict';
function classify(message){
 const m=message;
 if(!m || m.from?.id!==141023937 || m.from.is_bot!==false || m.chat?.id!==141023937 || m.chat.type!=='private')return {candidate:false,photoId:null};
 const photos=Array.isArray(m.photo)?m.photo:[];
 const text=typeof m.text==='string'?m.text:typeof m.caption==='string'?m.caption:'';
 const entities=Array.isArray(m.entities)?m.entities:Array.isArray(m.caption_entities)?m.caption_entities:[];
 const linked=/https?:\/\/\S+/i.test(text)||entities.some(e=>e?.type==='text_link'&&typeof e.url==='string'&&/^https?:\/\//i.test(e.url));
 const replyPhotos=Array.isArray(m.reply_to_message?.photo)?m.reply_to_message.photo:[];
 const photoId=(photos.length?photos:linked?replyPhotos:[]).at(-1)?.file_id;
 return {candidate:Boolean(photos.length||linked),photoId:typeof photoId==='string'?photoId:null};
}
if(typeof module!=='undefined')module.exports={classify};
