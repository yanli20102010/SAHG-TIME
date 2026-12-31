import {loadRuntime,infer} from './inference.js';
import {parseTimeline,prepare,assessPriority,numeric} from './preprocess.js';
import {verifyRuntime} from './selftest.js';
const $=id=>document.getElementById(id);
let runtime=null,events=[],blanks=0,last=null,busy=false,fileName='',selfTest=null;
const set=(id,v)=>{$(id).textContent=String(v);};
const pct=x=>Number.isFinite(x)?(x*100).toFixed(2)+'%':'—';
const val=x=>x===null||x===undefined||!Number.isFinite(x)?'Unknown':Number.isInteger(x)?String(x):x.toFixed(2);
const tri=x=>x===null||x===undefined?'Unknown':x===1?'Positive':'Negative';
const rawLabels={recent24_score_observed_hours:'Observed score hours · prior 24 h',sofa_history_available:'SOFA history available',physiology_history_available:'Physiology history available',physiology_history_available_proxy:'Physiology history availability proxy',physiology_history_available_exact:'Exact physiology history available',physiology_observed_hours_full_history:'Observed physiology hours · full history',physiology_observed_hours_recent24:'Observed physiology hours · prior 24 h'};
const rawLabel=k=>rawLabels[k]||k.replace(/^sofa([12])_/,'SOFA-$1 · ').replaceAll('_',' ');
function form(){
 const raw={};for(const f of document.querySelectorAll('[data-raw]'))raw[f.dataset.raw]=numeric(f.value);
 return {age:numeric($('age').value),sex:$('sex').value,decision_hour:numeric($('decision_hour').value),history_start_hour:numeric($('history_start_hour').value)??-24,icu_status:$('icu_status').value,active_antibacterial:$('active_antibacterial').value,raw};
}
function resetResult(){
 last=null;$('result-empty').hidden=false;$('result-content').hidden=true;
}
function error(message){set('validation',message);$('validation').classList.toggle('error',!!message);}
function validation(){
 if(!runtime)return 'Frozen runtime unavailable.';
 const f=form();
 if(!runtime.meta.decision_hours.includes(f.decision_hour))return 'Select a validated ICU decision hour.';
 if(f.age===null||f.age<18||f.age>120)return 'Enter adult age (18–120 years).';
 if(f.history_start_hour< -24||f.history_start_hour>f.decision_hour)return 'Check the history start.';
 if(f.icu_status==='unknown')return 'Confirm whether the patient remains in ICU.';
 if(!events.some(r=>runtime.meta.vocabulary.includes(r.name)&&r.t>=f.history_start_hour&&r.t<=f.decision_hour))return 'Upload a timeline with an eligible warning-model measurement.';
 if(!$('units_confirm').checked)return 'Confirm the original study units and as-of measurement times.';
 return '';
}
function update(){
 if(!runtime){$('run-btn').disabled=true;return;}
 const f=form(),n=Object.values(f.raw).filter(v=>v!==null).length;set('raw-count',n+' / '+Object.keys(f.raw).length);
 const e=validation();$('run-btn').disabled=busy||!!e;
 if(!busy){set('validation',e||'Inputs ready for local research assessment.');$('validation').classList.toggle('error',!!e);}
}
function populate(){
 const meta=runtime.meta;for(const h of meta.decision_hours){const o=document.createElement('option');o.value=h;o.textContent=h+' h';$('decision_hour').append(o);}
 for(const k of meta.raw_landmark_features.filter(x=>!['age','decision_hour'].includes(x))){
  const label=document.createElement('label');label.textContent=rawLabel(k);const ip=document.createElement('input');ip.type='number';ip.step='any';ip.placeholder='Unknown';ip.dataset.raw=k;ip.setAttribute('aria-label',k);label.appendChild(ip);$('raw-fields').appendChild(label);
 }
 for(const [k,n] of Object.entries({...meta.labels,...meta.policy_fields})){
  const item=document.createElement('span'),code=document.createElement('code');code.textContent=k;item.append(code,document.createTextNode(n));$('measurement-list').appendChild(item);
 }
}
function timelineStatus(){
 set('upload-title',fileName||'Drop timeline CSV here');set('file-info',events.length+' numeric measurements · '+blanks+' blank rows ignored');
}
async function loadFile(file){
 if(!file)return;resetResult();events=[];blanks=0;fileName='';$('units_confirm').checked=false;
 if(!runtime){error('Wait for model assets to load.');return;}
 try{
  if(file.size>15*1024*1024)throw Error('Use a single-patient timeline below 15 MB.');
  const r=parseTimeline(await file.text(),runtime.meta);
  if(r.events.length>100000)throw Error('Use no more than 100,000 measurements.');
  events=r.events;blanks=r.blanks;fileName=file.name;timelineStatus();update();
 }catch(e){set('upload-title','CSV could not be loaded');set('file-info','Choose a corrected file');update();error(e.message);}
}
function loadDemo(){
 if(!runtime)return;resetResult();const c=runtime.fixture.cases[0];
 for(const k of ['age','sex','decision_hour','history_start_hour','icu_status','active_antibacterial'])$(k).value=c.form[k]??'';
 for(const el of document.querySelectorAll('[data-raw]'))el.value=c.form.raw[el.dataset.raw]??'';
 events=c.events.filter(r=>r.t<=c.form.decision_hour).map(r=>({...r}));fileName='demo_timeline.csv (synthetic)';blanks=0;$('units_confirm').checked=true;timelineStatus();update();
}
function render(pred,policy,p,f){
 $('result-empty').hidden=true;$('result-content').hidden=false;
 set('risk-value',pred?pct(pred.risk):'Not applicable');$('risk-bar').style.width=(pred?100*pred.risk:0)+'%';
 set('risk-deep',pred?pct(pred.deep):'—');set('risk-tree',pred?pct(pred.tree):'—');
 set('risk-caution',!pred?'Warning risk not shown outside the ICU decision population.':p.audit.rawProvided<p.audit.rawTotal?'Some landmark features are missing. The model preserves missingness; interpret cautiously.':'Risk is a prognostic estimate, not a treatment indication.');
 set('priority-label',policy.priority==='UNKNOWN'?'UNDETERMINED':policy.priority+' CLINICAL PRIORITY');
 set('policy-status',policy.status);set('policy-reason',policy.reason);set('policy-delta',policy.delta===null?'—':'δ = '+policy.delta);
 $('priority-card').className='priority-card '+(policy.delta===null?'unknown':policy.priority.toLowerCase());
 set('domain-a',tri(policy.hemodynamic));set('domain-b',tri(policy.progressive));set('sofa-anchor',val(policy.score));set('shock-proxy',tri(policy.shock));set('anchor-hour',val(policy.anchor));set('map-last',policy.lastMap===null?'Unknown':val(policy.lastMap)+' mmHg');set('map-below',policy.below===null?'Unknown':policy.below+' / '+policy.mapObserved+' observed');set('sofa-change',val(policy.change));set('worsening',policy.worsening===null?'Unknown':policy.worsening+' / '+policy.knownDomains+' assessable');
 set('obs-vars',p.audit.observedVariables+' / '+runtime.meta.vocabulary.length);set('obs-events',p.audit.selectedEvents+' / '+p.audit.historyRows);set('obs-raw',p.audit.rawProvided+' / '+p.audit.rawTotal);set('obs-future',p.audit.futureRows);
 last={research_use_only:true,model_version:runtime.meta.model_version,prediction:pred,policy,input_audit:{...p.audit,blank_rows:blanks},model_reference:selfTest,model_source_hashes:runtime.meta.source_hashes,notes:['Risk is not infection probability. Policy delta is not an individual prescription.','Source-harmonized units entered by user; no conversion. Direct original PyTorch parity has not been executed in this build.']};
 if(window.matchMedia('(max-width: 850px)').matches)$('results').scrollIntoView({behavior:'smooth'});
}
async function run(e){
 e.preventDefault();if(busy)return;const msg=validation();if(msg){error(msg);return;}
 busy=true;resetResult();$('run-btn').disabled=true;set('validation','Running frozen local model…');$('validation').classList.remove('error');set('run-btn','Calculating…');
 try{
  await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
  const f=form(),p=prepare(runtime.meta,f,events),policy=assessPriority(f,events),pred=f.icu_status==='yes'?infer(p,runtime.meta,runtime.members,runtime.gbm):null;
  render(pred,policy,p,f);
 }catch(e){error(e.message);console.error(e);busy=false;set('run-btn','Get SAHG-TIME assessment');$('run-btn').disabled=!!validation();return;}
 busy=false;set('run-btn','Get SAHG-TIME assessment');update();
}
function download(){
 if(!last)return;
 const u=URL.createObjectURL(new Blob([JSON.stringify(last,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download='SAHG_TIME_result_audit.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);
}
async function init(){
 $('patient-form').addEventListener('input',e=>{if(e.target.id!=='timeline-file'){resetResult();update();}});
 $('patient-form').addEventListener('submit',run);$('choose-file').addEventListener('click',()=>$('timeline-file').click());$('timeline-file').addEventListener('change',e=>loadFile(e.target.files[0]));
 $('demo-btn').addEventListener('click',loadDemo);$('download-result').addEventListener('click',download);
 const dz=$('dropzone');for(const ev of ['dragover','dragenter'])dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('drag');});for(const ev of ['dragleave','drop'])dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.remove('drag');});dz.addEventListener('drop',e=>loadFile(e.dataTransfer.files[0]));
 try{
  runtime=await loadRuntime('.');selfTest=verifyRuntime(runtime);populate();set('runtime-status','Frozen runtime ready · self-test PASS');$('runtime-status').className='status ok';$('demo-btn').disabled=false;update();
 }catch(e){runtime=null;set('runtime-status','Frozen runtime unavailable');$('runtime-status').className='status error';$('run-btn').disabled=true;error(e.message);console.error(e);}
}
init();
