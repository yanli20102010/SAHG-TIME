// Integrates real app.js, actual model assets and a minimal deterministic DOM stub.
// This is not a browser rendering test.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=path.resolve(import.meta.dirname,'..'),html=await fs.readFile(path.join(root,'index.html'),'utf8');
class Element{
 constructor(id=''){this.id=id;this.value='';this.checked=false;this.textContent='';this.hidden=false;this.disabled=false;this.style={};this.children=[];this.dataset={};this.listeners={};this.classList={toggle(){},add(){},remove(){}};this.validity={badInput:false};}
 append(...e){this.children.push(...e)} appendChild(e){this.children.push(e);return e} setAttribute(){} addEventListener(k,fn){this.listeners[k]=fn} scrollIntoView(){} click(){return this.listeners.click?.({target:this,preventDefault(){}})}
}
const elements=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(x=>[x[1],new Element(x[1])]));
const $=k=>{assert.ok(elements.has(k),'Missing HTML id '+k);return elements.get(k);};
const raws=()=>$('raw-fields').children.map(x=>x.children[0]);
globalThis.document={getElementById:$,createElement:()=>new Element(),createTextNode:t=>({textContent:t}),querySelectorAll:s=>s==='[data-raw]'?raws():[]};
globalThis.window={matchMedia:()=>({matches:false})};
globalThis.requestAnimationFrame=f=>setTimeout(f,0);
globalThis.fetch=async p=>{try{return new Response(await fs.readFile(path.resolve(root,p)),{status:200});}catch(e){return new Response('',{status:404})}};
await import('../assets/app.js');
for(let i=0;i<100;i++){if($('runtime-status').textContent.includes('PASS'))break;await new Promise(r=>setTimeout(r,50));}
assert.match($('runtime-status').textContent,/PASS/);
const report=[];const pass=name=>report.push({name,status:'PASS'});
const trigger=(el,type='input')=>$('patient-form').listeners[type]({target:el});
const change=(id,v,type='input')=>{const el=$(id);el.value=String(v);trigger(el,type);};
const check=(id,v)=>{const el=$(id);el.checked=v;trigger(el);trigger(el,'change');};
const raw=(key,v)=>{const el=raws().find(x=>x.dataset.raw===key);el.value=String(v);trigger(el);};
const demo=()=>$('demo-btn').click();const submit=()=>$('patient-form').listeners.submit({preventDefault(){}});const ready=()=>assert.equal($('run-btn').disabled,false,$('validation').textContent);const blocked=()=>assert.equal($('run-btn').disabled,true);
const hidden=()=>assert.equal($('result-content').hidden,true);const visible=()=>assert.equal($('result-content').hidden,false);
const upload=(text,name='synthetic.csv')=>{const target=$('timeline-file');target.files=[{name,size:Buffer.byteLength(text),text:async()=>text}];return target.listeners.change({target});};
const header='time_from_icu_admission_hours,measurement,value\n',demoText=await fs.readFile(path.join(root,'data/demo_timeline.csv'),'utf8');
await demo();ready();await submit();visible();assert.equal($('risk-value').textContent,'2.39%');assert.match($('policy-status').textContent,/PRIORITISE/);assert.equal($('policy-delta').textContent,'δ = 2');assert.equal($('obs-recent6').textContent,'30 events · 10 variables');assert.equal($('obs-recent24').textContent,'50 events · 10 variables');pass('Original demo, model SHA-256, startup, risk, policy and audit');
change('active_antibacterial','yes');hidden();ready();await submit();visible();assert.equal($('policy-status').textContent,'OUTSIDE POLICY SCOPE');assert.equal($('priority-label').textContent,'NOT APPLICABLE');assert.equal($('policy-delta').textContent,'—');pass('Active therapy scope display is not high priority; old result hidden');
change('active_antibacterial','unknown');ready();await submit();assert.equal($('policy-status').textContent,'INDETERMINATE');assert.equal($('priority-label').textContent,'UNDETERMINED');pass('Unknown therapy shows indeterminate status only');
await demo();raw('sofa2_at_landmark',99);hidden();blocked();assert.match($('validation').textContent,/sofa2_at_landmark/);await submit();hidden();pass('Invalid landmark cannot be submitted');
await demo();raw('sofa2_observed_components_at_landmark',42);blocked();assert.match($('validation').textContent,/observed_components/);await demo();raw('sofa_history_available',3);blocked();pass('Invalid component count and availability flag blocked');
await demo();raw('sofa2_recent24_min',10);blocked();assert.match($('validation').textContent,/minimum exceeds/);pass('Cross-field score consistency enforced');
await demo();change('decision_hour',168,'change');hidden();blocked();assert.ok(raws().every(x=>x.value===''));assert.equal($('icu_status').value,'unknown');assert.equal($('active_antibacterial').value,'unknown');assert.equal($('units_confirm').checked,false);assert.match($('landmark-context').textContent,/Decision time changed/);pass('Decision-hour change clears stale covariates and context');
await demo();change('history_start_hour',0);assert.ok(raws().every(x=>x.value===''));assert.equal($('units_confirm').checked,false);blocked();pass('Changed history invalidates prior landmark values');
await demo();await upload(header+'46,hr,-100\n');blocked();hidden();assert.match($('validation').textContent,/negative/);change('age',66);blocked();assert.match($('validation').textContent,/negative/);pass('Invalid CSV fails closed and its error persists after form edits');
await demo();await upload(header+'8,hr,85\n','sparse.csv');assert.ok(raws().every(x=>x.value===''));assert.equal($('quality-review').hidden,false);assert.match($('quality-warning').textContent,/No warning-model measurements/);check('units_confirm',true);blocked();await submit();hidden();check('quality_confirm',true);ready();await submit();visible();assert.equal($('policy-status').textContent,'INDETERMINATE');assert.equal($('obs-latest').textContent,'40 h');assert.equal($('obs-recent24').textContent,'0 events · 0 variables');assert.equal($('result-quality').hidden,false);change('age',66);hidden();blocked();assert.equal($('quality_confirm').checked,false);pass('Sparse history requires explicit review; changed input invalidates acknowledgement');
await demo();await upload(header+'49,hr,85\n');check('units_confirm',true);blocked();assert.match($('validation').textContent,/eligible warning-model measurement/);pass('Future-only CSV cannot be submitted');
await demo();await upload(demoText.replace('46,hr,85','46,hr,999'),'outlier.csv');check('units_confirm',true);blocked();assert.match($('quality-warning').textContent,/clipping bounds/);check('quality_confirm',true);ready();await submit();visible();assert.equal($('obs-clipped').textContent,'1');pass('Out-of-clipping-range observation prompts review without changing model clipping');
await demo();const low=demoText.replace('46,policy_map,62','46,policy_map,75').replace('44,policy_map,63','44,policy_map,75').replace('22,policy_sofa2_total,3','22,policy_sofa2_total,6');assert.notEqual(low,demoText);await upload(low,'low.csv');check('units_confirm',true);ready();await submit();visible();assert.equal($('policy-status').textContent,'NO ADDITIONAL PRIORITISATION');assert.equal($('policy-delta').textContent,'δ = 1');pass('Independent low-priority CSV import, no additional prioritisation');
let resolveRead;const pending=new Promise(r=>{resolveRead=r;});const target=$('timeline-file');target.files=[{name:'stale.csv',size:10,text:()=>pending}];const loading=target.listeners.change({target});await demo();resolveRead(header+'8,hr,85\n');await loading;assert.equal($('upload-title').textContent,'demo_timeline.csv (synthetic)');ready();pass('Late CSV load cannot overwrite a newer demo');
await demo();const running=submit();change('decision_hour',72);await running;hidden();blocked();pass('Input change during scheduled inference cancels stale assessment');
await demo();await submit();visible();assert.equal($('risk-value').textContent,'2.39%');pass('Recovery to normal demo after all errors');
await fs.writeFile(path.join(root,'tests/app_integration_report.json'),JSON.stringify({status:'PASS',test_count:report.length,method:'Node DOM integration, no visual browser rendering',results:report},null,2));
console.log('APP INTEGRATION PASS:',report.length,'test groups');
