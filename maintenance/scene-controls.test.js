import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('./bubblegum-contact.js',import.meta.url),'utf8').replace(/^import .*\n/gm,'');
test('scene can start and fail gracefully without a visible motion control',()=>{
 let attempted=false;const canvas={hidden:false};
 assert.doesNotThrow(()=>vm.runInNewContext(source,{document:{querySelector:selector=>selector==='#flow'?canvas:null},matchMedia:()=>({matches:false}),THREE:{WebGLRenderer:function(){attempted=true;throw new Error('test renderer unavailable');}},console:{error(){}}}));
 assert.equal(attempted,true);assert.equal(canvas.hidden,true);
});
test('scene event wiring tolerates the removed wishlist motion button',()=>{
 const hook=source.split('\n').find(line=>line.includes("addEventListener('click',()=>setPaused(!paused))"));
 assert.ok(hook);assert.doesNotThrow(()=>vm.runInNewContext(hook,{motionButton:null}));
 let callback;vm.runInNewContext(hook,{motionButton:{addEventListener:(type,fn)=>{assert.equal(type,'click');callback=fn;}}});assert.equal(typeof callback,'function');
});
