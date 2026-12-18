'use strict';
const assert=require('assert'), fs=require('fs'), os=require('os'), path=require('path');
const h=require('openvibe-shared/browser-harness');
const {boot}=require('./helpers/boot');
if(!h.findChrome()) throw new Error('Chrome is required for skip-viewport-chrome');
(async()=>{ const t=await boot(); const dir=fs.mkdtempSync(path.join(os.tmpdir(),'food-skip-')); const b=await h.launch({tmpDir:dir});
 try { const p=await h.openPage(b, await b.newContext(), {width:390,height:844}); await p.goto(t.base+'/');
  await p.evaluate('window.scrollTo(0, document.body.scrollHeight)');
  let focused=null;
  for(let i=0;i<6;i++){ await p.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9}); await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9}); focused=JSON.parse(await p.evaluate(`(()=>{const e=document.activeElement;const r=e&&e.getBoundingClientRect();return JSON.stringify({cls:e&&e.className||'',text:e&&e.textContent||'',top:r&&r.top,bottom:r&&r.bottom,vh:innerHeight})})()`)); if(/skip/i.test(focused.cls)||/Skip to content/i.test(focused.text)) break; }
  assert.ok(/skip/i.test(focused.cls)||/Skip to content/i.test(focused.text),'skip link receives keyboard focus');
  await p.evaluate('new Promise(r=>setTimeout(r,250))');
  focused=JSON.parse(await p.evaluate(`(()=>{const e=document.activeElement;const r=e&&e.getBoundingClientRect();return JSON.stringify({cls:e&&e.className||'',text:e&&e.textContent||'',top:r&&r.top,bottom:r&&r.bottom,vh:innerHeight})})()`));
  assert.ok(focused.top>=0 && focused.bottom<=focused.vh,`skip link stays in viewport (${focused.top}–${focused.bottom} of ${focused.vh})`);
  await p.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13}); await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  const target=JSON.parse(await p.evaluate(`(()=>{const e=document.activeElement;return JSON.stringify({id:e&&e.id,main:!!(e&&(e.tagName==='MAIN'||e.id==='main'||e.closest&&e.closest('main')))})})()`));
  assert.ok(target.id==='main'||target.main,'Enter moves focus into main');
 } finally { await b.close(); await t.close(); fs.rmSync(dir,{recursive:true,force:true}); } })().catch(e=>{process.stderr.write(String(e.stack||e)+'\n');process.exit(1)});
