'use strict';
function classify(message){
 const m=message;
 if(!m || m.from?.id!==141023937 || m.from.is_bot!==false || m.chat?.id!==141023937 || m.chat.type!=='private')return {candidate:false,photoId:null};
 const photos=Array.isArray(m.photo)?m.photo:[];
 const text=typeof m.text==='string'?m.text:typeof m.caption==='string'?m.caption:'';
 const entities=Array.isArray(m.entities)?m.entities:Array.isArray(m.caption_entities)?m.caption_entities:[];
 const command=text.trimStart().startsWith('/')||entities.some(e=>e?.type==='bot_command');
 const hasText=Boolean(text.trim())&&!command;
 const replyPhotos=Array.isArray(m.reply_to_message?.photo)?m.reply_to_message.photo:[];
 const photoId=(photos.length?photos:hasText?replyPhotos:[]).at(-1)?.file_id;
 return {candidate:!command&&Boolean(photos.length||hasText),photoId:typeof photoId==='string'?photoId:null};
}
if(typeof module!=='undefined')module.exports={classify};
