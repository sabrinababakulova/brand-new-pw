const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const sourcePath=__dirname+'/routing.cjs';
function load(){return require(sourcePath);}
const msg=(extra={})=>({message_id:123,from:{id:141023937,is_bot:false},chat:{id:141023937,type:'private'},...extra});
test('only trusted numeric private owner messages can publish',()=>{
 const {classify}=load();
 assert.equal(classify(msg({photo:[{file_id:'small'},{file_id:'large'}]})).candidate,true);
 for(const change of [{from:{id:4}},{from:{id:141023937}},{from:{id:'141023937'}},{from:{id:141023937,is_bot:true}},{chat:{id:-10,type:'group'}},{chat:{id:141023937,type:'supergroup'}},{chat:{id:4,type:'private'}}])assert.equal(classify(msg({...change,photo:[{file_id:'photo'}]})).candidate,false);
});
test('text wishes route with optional links/photos while commands and empty messages do not publish',()=>{
 const {classify}=load();
 assert.equal(classify(msg({text:'hello'})).candidate,true);
 assert.equal(classify(msg({text:'   \n  '})).candidate,false);
 assert.equal(classify(msg({text:'/start'})).candidate,false);
 assert.equal(classify(msg({text:'/help@material_gowrl_bot',entities:[{type:'bot_command',offset:0,length:24}]})).candidate,false);
 assert.equal(classify(msg({text:'Something https://shop.example/gift'})).candidate,true);
 assert.equal(classify(msg({text:'Something',entities:[{type:'text_link',offset:0,length:9,url:'https://shop.example/gift'}]})).candidate,true);
 assert.equal(classify(msg({photo:[{file_id:'small'},{file_id:'large'}]})).photoId,'large');
 assert.equal(classify(msg({text:'A book https://shop.example',reply_to_message:{photo:[{file_id:'reply-photo'}]}})).photoId,'reply-photo');
 assert.equal(classify(msg({text:'hello',reply_to_message:{photo:[{file_id:'reply-photo'}]}})).photoId,'reply-photo');
});
test('payload Code node reads real binary helper and strips unrelated data',async()=>{
 const source=fs.readFileSync(__dirname+'/payload-node.txt','utf8');const message=msg({photo:[{file_id:'photo'}]});let reads=0;
 const fn=new (Object.getPrototypeOf(async()=>{}).constructor)('$input','$',source);
 const result=await fn.call({helpers:{getBinaryDataBuffer:async(i,name)=>{assert.equal(i,0);assert.equal(name,'data');reads++;return Buffer.from([255,216,255,1,255,217]);}}},{all:()=>[{json:{secret:'never send'},binary:{data:{id:'filesystem:fake'}}}]},name=>({first:()=>({json:{message}})}));
 assert.equal(reads,1);assert.deepEqual(result,[{json:{message,imageBase64:'/9j/Af/Z'}}]);
});
test('text-only payload never looks for nonexistent binary data',async()=>{
 const source=fs.readFileSync(__dirname+'/payload-node.txt','utf8');const message=msg({text:'Gift https://shop.example'});
 const fn=new (Object.getPrototypeOf(async()=>{}).constructor)('$input','$',source);
 assert.deepEqual(await fn.call({}, {all:()=>[{json:{message}}]},()=>({first:()=>({json:{message}})})),[{json:{message}}]);
});
test('payload rejects foreign IDs and oversized binary before transport',async()=>{
 const source=fs.readFileSync(__dirname+'/payload-node.txt','utf8');const fn=new (Object.getPrototypeOf(async()=>{}).constructor)('$input','$',source);
 await assert.rejects(fn.call({}, {all:()=>[{json:{}}]},()=>({first:()=>({json:{message:msg({from:{id:5}})}})})),/owner/);
 await assert.rejects(fn.call({helpers:{getBinaryDataBuffer:async()=>Buffer.from('not a jpeg')}},{all:()=>[{binary:{data:{}}}]},()=>({first:()=>({json:{message:msg({photo:[{file_id:'photo'}]})}})})),/JPEG/);
 await assert.rejects(fn.call({}, {all:()=>[{json:{}}]},()=>({first:()=>({json:{message:msg({photo:[{file_id:'photo'}]})}})})),/missing/);
 await assert.rejects(fn.call({helpers:{getBinaryDataBuffer:async()=>Buffer.alloc(5*1024*1024+1)}},{all:()=>[{binary:{data:{}}}]},()=>({first:()=>({json:{message:msg({photo:[{file_id:'photo'}]})}})})),/large/);
});
