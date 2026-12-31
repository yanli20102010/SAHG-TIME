import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=path.resolve(import.meta.dirname,'..'),html=await fs.readFile(path.join(root,'index.html'),'utf8');
class Element{
 constructor(id=''){this.id=id;this.value='';this.checked=false;this.textContent='';this.hidden=false;this.disabled=false;this.style={};this.children=[];this.dataset={};this.listeners={};this.classList={toggle(){},add(){},remove(){}};}
 append(...e){this.children.push(...e)} appendChild(e){this.children.push(e);return e} setAttribute(){} addEventListener(k,fn){this.listeners[k]=fn} scrollIntoView(){} click(){return this.listeners.click?.({target:this,preventDefault(){}})}
}
const elements=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(x=>[x[1],new Element(x[1])]));
globalThis.document={getElementById:k=>elements.get(k),createElement:()=>new Element(),createTextNode:t=>({textContent:t}),querySelectorAll:s=>s==='[data-raw]'?elements.get('raw-fields').children.map(x=>x.children[0]):[]};
globalThis.window={matchMedia:()=>({matches:false})};
globalThis.requestAnimationFrame=f=>setTimeout(f,0);
globalThis.fetch=async p=>{try{return new Response(await fs.readFile(path.resolve(root,p)),{status:200});}catch(e){return new Response('',{status:404})}};
await import('../assets/app.js');
for(let i=0;i<100;i++){if(elements.get('runtime-status').textContent.includes('PASS'))break;await new Promise(r=>setTimeout(r,50));}
assert.match(elements.get('runtime-status').textContent,/PASS/);
await elements.get('demo-btn').click();
await elements.get('patient-form').listeners.submit({preventDefault(){}});
assert.equal(elements.get('risk-value').textContent,'2.39%');assert.match(elements.get('policy-status').textContent,/PRIORITISE/);assert.equal(elements.get('policy-delta').textContent,'δ = 2');
elements.get('active_antibacterial').value='yes';await elements.get('patient-form').listeners.submit({preventDefault(){}});assert.equal(elements.get('policy-status').textContent,'OUTSIDE POLICY SCOPE');
console.log('APP INTEGRATION PASS: model SHA-256, initialization, demo form, assessment, scope exclusion.');
