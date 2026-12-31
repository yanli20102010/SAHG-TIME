import {loadRuntime,infer} from './inference.js';
import {parseTimeline,prepare,assessPriority,numeric} from './preprocess.js?v=2';
import {verifyRuntime} from './selftest.js?v=2';
import {landmarkRule,validateLandmarks,assessInputQuality} from './quality.js';
const $=id=>document.getElementById(id);
let runtime=null,events=[],blanks=0,last=null,busy=false,fileName='',selfTest=null,uploading=false,uploadError='',revision=0,uploadToken=0,previousHour='',previousHistory='';
const rawInputs=()=>Array.from(document.querySelectorAll('[data-raw]'));
const rawKeys=()=>runtime.meta.raw_landmark_features.filter(k=>!['age','decision_hour'].includes(k));
const set=(id,v)=>{$(id).textContent=String(v);};
const pct=x=>Number.isFinite(x)?(x*100).toFixed(2)+'%':'—';
const val=x=>x===null||x===undefined||!Number.isFinite(x)?'Unknown':Number.isInteger(x)?String(x):x.toFixed(2);
const tri=x=>x===null||x===undefined?'Unknown':x===1?'Positive':'Negative';
const rawLabels={recent24_score_observed_hours:'Observed score hours · prior 24 h',sofa_history_available:'SOFA history available',physiology_history_available:'Physiology history available',physiology_history_available_proxy:'Physiology history availability proxy',physiology_history_available_exact:'Exact physiology history available',physiology_observed_hours_full_history:'Observed physiology hours · full history',physiology_observed_hours_recent24:'Observed physiology hours · prior 24 h'};
const rawLabel=k=>rawLabels[k]||k.replace(/^sofa([12])_/,'SOFA-$1 · ').replaceAll('_',' ');
function form(){
 const raw={};for(const f of rawInputs())raw[f.dataset.raw]=numeric(f.value);
 return {age:numeric($('age').value),sex:$('sex').value,decision_hour:numeric($('decision_hour').value),history_start_hour:numeric($('history_start_hour').value)??-24,icu_status:$('icu_status').value,active_antibacterial:$('active_antibacterial').value,raw};
}
function resetResult(){
 last=null;$('result-empty').hidden=false;$('result-content').hidden=true;
}
function invalidate({review=true}={}){revision++;resetResult();if(review)$('quality_confirm').checked=false;}
function clearRaw(){for(const x of rawInputs())x.value='';}
function syncContext(){
 const hour=$('decision_hour').value,history=$('history_start_hour').value;
 if(hour!==previousHour){
  if(previousHour!==''){clearRaw();$('icu_status').value='unknown';$('active_antibacterial').value='unknown';$('units_confirm').checked=false;set('landmark-context','Decision time changed. Prior landmark values were cleared. Reconfirm ICU and antibacterial status, and enter values for the new hour.');}
  previousHour=hour;
 }
 if(history!==previousHistory){
  if(previousHistory!==''){clearRaw();$('units_confirm').checked=false;set('landmark-context','History start changed. Re-enter landmark features for the revised history window.');}
  previousHistory=history;
 }
 const f=form();for(const el of rawInputs()){const q=landmarkRule(el.dataset.raw,f);if(q){el.min=q.min;el.max=q.max;el.step=q.integer?'1':'any';}}
}
function error(message){set('validation',message);$('validation').classList.toggle('error',!!message);}
function validation(f=form(),quality=null){
 if(!runtime)return 'Frozen runtime unavailable.';
 if(uploading)return 'Reading timeline CSV…';
 if(uploadError)return uploadError;
 if(!runtime.meta.decision_hours.includes(f.decision_hour))return 'Select a validated ICU decision hour.';
 if(f.age===null||f.age<18||f.age>120)return 'Enter adult age (18–120 years).';
 if(f.history_start_hour< -24||f.history_start_hour>f.decision_hour)return 'Check the history start.';
 if(rawInputs().some(x=>x.validity?.badInput))return 'Correct invalid numeric landmark inputs or leave them blank.';
 const rawError=validateLandmarks(f,rawKeys());if(rawError)return rawError;
 if(f.icu_status==='unknown')return 'Confirm whether the patient remains in ICU.';
 if(!events.some(r=>runtime.meta.vocabulary.includes(r.name)&&r.t>=f.history_start_hour&&r.t<=f.decision_hour))return 'Upload a timeline with an eligible warning-model measurement.';
 if(!$('units_confirm').checked)return 'Confirm the original study units and as-of measurement times.';
 if(f.icu_status==='yes'&&(quality??assessInputQuality(runtime.meta,f,events)).reviewRequired&&!$('quality_confirm').checked)return 'Review the input quality warning before assessment.';
 return '';
}
function update(){
 if(!runtime){$('run-btn').disabled=true;return;}
 const f=form(),n=Object.values(f.raw).filter(v=>v!==null).length;set('raw-count',n+' / '+Object.keys(f.raw).length);
 const quality=assessInputQuality(runtime.meta,f,events),review=f.icu_status==='yes'&&quality.reviewRequired&&quality.eligibleRows>0&&runtime.meta.decision_hours.includes(f.decision_hour);
 $('quality-review').hidden=!review;set('quality-warning',review?quality.messages.join(' '):'');
 if(!review)$('quality_confirm').checked=false;
 const e=validation(f,quality);$('run-btn').disabled=busy||!!e;
 if(!busy){set('validation',e||'Inputs ready for local research assessment.');$('validation').classList.toggle('error',!!e);}
}
function populate(){
 const meta=runtime.meta;for(const h of meta.decision_hours){const o=document.createElement('option');o.value=h;o.textContent=h+' h';$('decision_hour').append(o);}
 for(const k of meta.raw_landmark_features.filter(x=>!['age','decision_hour'].includes(x))){
  const label=document.createElement('label');label.textContent=rawLabel(k);const ip=document.createElement('input');ip.type='number';const q=landmarkRule(k,form());if(q){ip.min=q.min;ip.max=q.max;ip.step=q.integer?'1':'any';}ip.placeholder='Unknown';ip.dataset.raw=k;ip.setAttribute('aria-label',k);label.appendChild(ip);$('raw-fields').appendChild(label);
 }
 for(const [k,n] of Object.entries({...meta.labels,...meta.policy_fields})){
  const item=document.createElement('span'),code=document.createElement('code');code.textContent=k;item.append(code,document.createTextNode(n));$('measurement-list').appendChild(item);
 }
}
function timelineStatus(){
 set('upload-title',fileName||'Drop timeline CSV here');set('file-info',events.length+' numeric measurements · '+blanks+' blank rows ignored');
}
async function loadFile(file){
 if(!file)return;const token=++uploadToken,replace=!!fileName||events.length>0;invalidate();events=[];blanks=0;fileName='';uploadError='';uploading=true;$('units_confirm').checked=false;
 if(replace){clearRaw();set('landmark-context','Timeline replaced. Prior landmark values were cleared; verify all patient information for the new timeline.');}
 set('upload-title','Reading CSV…');set('file-info','Checking measurement names and values');update();
 if(!runtime){uploading=false;uploadError='Wait for model assets to load, then choose the CSV again.';set('upload-title','CSV could not be loaded');set('file-info','Choose the file again after model initialization');error(uploadError);return;}
 try{
  if(file.size>15*1024*1024)throw Error('Use a single-patient timeline below 15 MB.');
  const text=await file.text();if(token!==uploadToken)return;
  const r=parseTimeline(text,runtime.meta);
  if(r.events.length>100000)throw Error('Use no more than 100,000 measurements.');
  events=r.events;blanks=r.blanks;fileName=file.name;timelineStatus();
 }catch(e){if(token!==uploadToken)return;uploadError=e.message;set('upload-title','CSV could not be loaded');set('file-info','Choose a corrected file');}
 finally{if(token===uploadToken){uploading=false;update();}}
}
function loadDemo(){
 if(!runtime)return;++uploadToken;uploading=false;uploadError='';invalidate();const c=runtime.fixture.cases[0];
 for(const k of ['age','sex','decision_hour','history_start_hour','icu_status','active_antibacterial'])$(k).value=c.form[k]??'';
 previousHour=$('decision_hour').value;previousHistory=$('history_start_hour').value;syncContext();
 for(const el of rawInputs())el.value=c.form.raw[el.dataset.raw]??'';
 set('landmark-context','Synthetic demonstration values correspond to the selected decision hour.');
 events=c.events.filter(r=>r.t<=c.form.decision_hour).map(r=>({...r}));fileName='demo_timeline.csv (synthetic)';blanks=0;$('units_confirm').checked=true;timelineStatus();update();
}
function render(pred,policy,p,f,quality){
 $('result-empty').hidden=true;$('result-content').hidden=false;
 set('risk-value',pred?pct(pred.risk):'Not applicable');$('risk-bar').style.width=(pred?100*pred.risk:0)+'%';
 set('risk-deep',pred?pct(pred.deep):'—');set('risk-tree',pred?pct(pred.tree):'—');
 const cautions=!pred?['Warning risk not shown outside the ICU decision population.']:['Risk is a prognostic estimate, not a treatment indication.'];
 if(pred&&p.audit.rawProvided<p.audit.rawTotal)cautions.push('Some landmark features are missing. The model preserves missingness; interpret cautiously.');
 if(pred&&quality.reviewRequired)cautions.push('Input quality warning acknowledged; interpret this research estimate with particular caution.');
 set('risk-caution',cautions.join(' '));
 set('priority-label',policy.delta===null?(policy.status==='OUTSIDE POLICY SCOPE'?'NOT APPLICABLE':'UNDETERMINED'):policy.priority+' CLINICAL PRIORITY');
 set('policy-status',policy.status);set('policy-reason',policy.reason);set('policy-delta',policy.delta===null?'—':'δ = '+policy.delta);
 $('priority-card').className='priority-card '+(policy.delta===null?'unknown':policy.priority.toLowerCase());
 set('domain-a',tri(policy.hemodynamic));set('domain-b',tri(policy.progressive));set('sofa-anchor',val(policy.score));set('shock-proxy',tri(policy.shock));set('anchor-hour',val(policy.anchor));set('map-last',policy.lastMap===null?'Unknown':val(policy.lastMap)+' mmHg');set('map-below',policy.below===null?'Unknown':policy.below+' / '+policy.mapObserved+' observed');set('sofa-change',val(policy.change));set('worsening',policy.worsening===null?'Unknown':policy.worsening+' / '+policy.knownDomains+' assessable');
 set('obs-vars',p.audit.observedVariables+' / '+runtime.meta.vocabulary.length);set('obs-events',p.audit.selectedEvents+' / '+p.audit.historyRows);set('obs-raw',p.audit.rawProvided+' / '+p.audit.rawTotal);set('obs-future',p.audit.futureRows);
 set('obs-recent6',quality.recent6Rows+' events · '+quality.recent6Variables+' variables');set('obs-recent24',quality.recent24Rows+' events · '+quality.recent24Variables+' variables');set('obs-latest',quality.latestMeasurementLagHours===null?'Unknown':val(quality.latestMeasurementLagHours)+' h');set('obs-clipped',quality.clippedRows);set('obs-blank',blanks);
 $('result-quality').hidden=!quality.reviewRequired;set('result-quality',quality.messages.join(' '));
 const presentedPolicy={...policy,priority:policy.delta===null?null:policy.priority};
 last={research_use_only:true,web_tool_version:'2.0',model_version:runtime.meta.model_version,prediction:pred,policy:presentedPolicy,input_audit:{...p.audit,blank_rows:blanks,input_quality:quality,quality_review_acknowledged:!!$('quality_confirm').checked},model_reference:selfTest,model_source_hashes:runtime.meta.source_hashes,notes:['Risk is not infection probability. Policy delta is not an individual prescription.','Input safeguards are website-level review checks, not new prognostic or clinical eligibility thresholds.','Source-harmonized units entered by user; no conversion. Direct original PyTorch parity has not been executed in this build.']};
 if(window.matchMedia('(max-width: 850px)').matches)$('results').scrollIntoView({behavior:'smooth'});
}
async function run(e){
 e.preventDefault();if(busy)return;const msg=validation();if(msg){error(msg);return;}
 const requestRevision=revision;busy=true;resetResult();$('run-btn').disabled=true;set('validation','Running frozen local model…');$('validation').classList.remove('error');set('run-btn','Calculating…');
 try{
  await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
  if(requestRevision!==revision){busy=false;set('run-btn','Get SAHG-TIME assessment');update();return;}
  const f=form(),quality=assessInputQuality(runtime.meta,f,events),issue=validation(f,quality);if(issue)throw Error(issue);
  const p=prepare(runtime.meta,f,events),policy=assessPriority(f,events),pred=f.icu_status==='yes'?infer(p,runtime.meta,runtime.members,runtime.gbm):null;
  render(pred,policy,p,f,quality);
 }catch(e){error(e.message);console.error(e);busy=false;set('run-btn','Get SAHG-TIME assessment');$('run-btn').disabled=!!validation();return;}
 busy=false;set('run-btn','Get SAHG-TIME assessment');update();
}
function download(){
 if(!last)return;
 const u=URL.createObjectURL(new Blob([JSON.stringify(last,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download='SAHG_TIME_result_audit.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);
}
async function init(){
 previousHour=$('decision_hour').value;previousHistory=$('history_start_hour').value;
 const changed=e=>{if(e.target.id!=='timeline-file'){invalidate({review:e.target.id!=='quality_confirm'});syncContext();update();}};
 $('patient-form').addEventListener('input',changed);
 // Some browsers emit only change for selects or checkboxes. Duplicate events are harmless;
 // do not clear a just-checked input quality acknowledgement.
 $('patient-form').addEventListener('change',e=>{if(e.target.id==='decision_hour'||e.target.id==='history_start_hour'||e.target.id==='icu_status'||e.target.id==='active_antibacterial'||e.target.id==='sex'||e.target.id==='units_confirm'||e.target.id==='quality_confirm')changed(e);});
 $('patient-form').addEventListener('submit',run);$('choose-file').addEventListener('click',()=>$('timeline-file').click());$('timeline-file').addEventListener('change',e=>{const file=e.target.files[0];e.target.value='';return loadFile(file);});
 $('demo-btn').addEventListener('click',loadDemo);$('download-result').addEventListener('click',download);
 const dz=$('dropzone');for(const ev of ['dragover','dragenter'])dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('drag');});for(const ev of ['dragleave','drop'])dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.remove('drag');});dz.addEventListener('drop',e=>loadFile(e.dataTransfer.files[0]));
 try{
  runtime=await loadRuntime('.');selfTest=verifyRuntime(runtime);populate();set('runtime-status','Frozen runtime ready · self-test PASS');$('runtime-status').className='status ok';$('demo-btn').disabled=false;update();
 }catch(e){runtime=null;set('runtime-status','Frozen runtime unavailable');$('runtime-status').className='status error';$('run-btn').disabled=true;error(e.message);console.error(e);}
}
init();
