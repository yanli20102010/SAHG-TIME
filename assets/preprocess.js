// Pure browser implementation of frozen Step 04 V3 preprocessing.
import {measurementError} from './quality.js';
export const POLICY_FIELDS=['policy_map','policy_sofa2_total','policy_sofa2_resp','policy_sofa2_hemostasis','policy_sofa2_liver','policy_sofa2_cardio','policy_sofa2_brain','policy_sofa2_kidney','policy_vasoactive_present'];
export const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export const numeric=v=>v===null||v===undefined||String(v).trim()===''?null:(Number.isFinite(Number(v))?Number(v):null);
const f32=Math.fround;
export function parseCSV(text){
  text=String(text).replace(/^\uFEFF/,'');
  const rows=[];let row=[],cell='',quoted=false,closedQuote=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'&&text[i+1]==='"'){cell+='"';i++;}else if(c==='"'){quoted=false;closedQuote=true;}else cell+=c;}
    else if(c===','){row.push(cell);cell='';closedQuote=false;}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell='';closedQuote=false;}
    else if(closedQuote)throw Error('Unexpected text after a quoted CSV field.');
    else if(c==='"'){if(cell!=='')throw Error('Unexpected quote in an unquoted CSV field.');quoted=true;}
    else cell+=c;
  }
  if(quoted)throw Error('Unclosed CSV quote.');
  if(cell!==''||row.length){row.push(cell);rows.push(row);}
  return rows.filter(r=>r.some(x=>x.trim()!==''));
}
export function parseTimeline(text,meta){
  const rows=parseCSV(text);
  if(!rows.length)throw Error('Empty CSV.');
  const h=rows.shift().map(x=>x.trim().toLowerCase()),i=h.indexOf('time_from_icu_admission_hours'),j=h.indexOf('measurement'),k=h.indexOf('value');
  if(h.length!==3||new Set(h).size!==3||[i,j,k].some(v=>v<0))throw Error('CSV must have exactly these three columns: time_from_icu_admission_hours, measurement, value.');
  const accepted=new Set([...meta.vocabulary,...POLICY_FIELDS]),aliases=meta.aliases||{},events=[],ignored=new Set(),policyBins=new Map();let blanks=0;
  const decimal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
  for(let n=0;n<rows.length;n++){
    const r=rows[n];if(r.length!==h.length)throw Error('Incorrect column count on CSV row '+(n+2)+'.');
    const key=(r[j]??'').trim().toLowerCase(),a=(r[i]??'').trim(),b=(r[k]??'').trim();
    if(!a||!b||!key){blanks++;continue;}
    const t=numeric(a),v=numeric(b);
    if(!decimal.test(a)||!decimal.test(b)||t===null||v===null||!Number.isFinite(f32(t*60))||!Number.isFinite(f32(v)))throw Error('Invalid numeric measurement on CSV row '+(n+2)+'. Leave unknowns blank.');
    const name=Object.hasOwn(aliases,key)?aliases[key]:key;
    if(!accepted.has(name)){ignored.add(key);continue;}
    if(name.startsWith('policy_')){
      if(!Number.isInteger(t))throw Error('Policy measurements must use completed integer-hour bins: row '+(n+2));
      if(name==='policy_vasoactive_present'&&![0,1].includes(v))throw Error('Policy vasoactive status must be 0 or 1, or blank.');
      if(name.startsWith('policy_sofa2_')&&(!Number.isInteger(v)||v<0||v>(name==='policy_sofa2_total'?24:4)))throw Error('Invalid SOFA-2 score on CSV row '+(n+2));
      if(name==='policy_map'&&v<=0)throw Error('Policy MAP must be positive.');
      const bin=name+'@'+t;if(policyBins.has(bin)&&policyBins.get(bin)!==v)throw Error('Conflicting duplicate hourly policy measurement: '+bin+' (CSV row '+(n+2)+').');policyBins.set(bin,v);
    }else{const issue=measurementError(name,v);if(issue)throw Error('CSV row '+(n+2)+' ('+name+'): '+issue+'.');}
    events.push({t,name,v});
  }
  if(ignored.size)throw Error('Unknown measurement(s): '+[...ignored].slice(0,8).join(', ')+'. Use canonical template names.');
  return {events,blanks};
}
function tiesEven(v){const f=Math.floor(v),r=v-f;return r===0.5?(f%2===0?f:f+1):Math.round(v);}
function evenPick(a,n){if(a.length<=n)return [...a];if(n<=0)return [];if(n===1)return [a[0]];return Array.from({length:n},(_,i)=>a[tiesEven(i*(a.length-1)/(n-1))]);}
export function sampleIndices(times,decision,max){
  if(times.length<=max)return times.map((_,i)=>i);
  const recent=[],old=[];times.forEach((t,i)=>(t>=decision-48*60?recent:old).push(i));
  let p=evenPick(recent,Math.min(recent.length,Math.max(1,tiesEven(max*0.70))));
  p.push(...evenPick(old,Math.min(old.length,max-p.length)));
  if(p.length<max){const used=new Set(p);p.push(...evenPick(times.map((_,i)=>i).filter(i=>!used.has(i)),max-p.length));}
  return p.sort((a,b)=>a-b).slice(-max);
}
function mean(a){return a.reduce((s,x)=>s+x,0)/a.length;}
function median(a){if(!a.length)return null;let b=[...a].sort((x,y)=>x-y),i=Math.floor(b.length/2);return b.length%2?b[i]:(b[i-1]+b[i])/2;}
function slope(t,x){if(x.length<2)return null;const mt=mean(t),mx=mean(x);let d=0,n=0;for(let i=0;i<t.length;i++){const a=t[i]-mt;d+=a*a;n+=a*(x[i]-mx);}return d<1e-8?0:n/d;}
function scaleEvent(v,i,meta){const [lo,hi,med,sc]=meta.event_scaler[i].map(f32);return f32(clamp(f32(f32(f32(clamp(f32(v),lo,hi))-med)/Math.max(sc,1e-6)),-8,8));}
export function prepare(meta,form,events){
  const dh=numeric(form.decision_hour),age=numeric(form.age),hs=numeric(form.history_start_hour)??-24;
  if(!meta.decision_hours.includes(dh))throw Error('Select a validated ICU decision hour.');
  if(age===null||age<18||age>120)throw Error('Enter an adult age (18–120 years).');
  if(hs< -24||hs>dh)throw Error('History start must be between −24 h and the decision time.');
  const decision=dh*60,historyStart=hs*60,vm=new Map(meta.vocabulary.map((k,i)=>[k,i]));
  const history=events.filter(r=>vm.has(r.name)&&r.t*60>=historyStart&&r.t*60<=decision).map(r=>({t:f32(r.t*60),i:vm.get(r.name),v:f32(r.v)})).sort((a,b)=>a.t-b.t);
  if(!history.length)throw Error('No recognized model measurement within the history window.');
  for(const r of history)r.x=scaleEvent(r.v,r.i,meta);
  const by=new Map();for(const r of history){if(!by.has(r.i))by.set(r.i,[]);by.get(r.i).push(r);}
  const raw={...form.raw,age,decision_hour:dh};let obs6=0,obs24=0,count6=0,count24=0;const lags=[],summaries={};
  for(const name of meta.summary_variables){
    const rows=by.get(vm.get(name))||[],key='hist__'+name+'__';
    if(!rows.length)continue;
    const last=rows.at(-1),l=Math.max(0,(decision-last.t)/60),r6=rows.filter(r=>decision-r.t<=360+1e-6),r24=rows.filter(r=>decision-r.t<=1440+1e-6),x6=r6.map(r=>r.x),x24=r24.map(r=>r.x);
    lags.push(l);obs6+=+(r6.length>0);obs24+=+(r24.length>0);count6+=r6.length;count24+=r24.length;
    Object.assign(summaries,{[key+'last']:last.x,[key+'lag_last_h']:clamp(l,0,240),[key+'log_count_6h']:Math.log1p(r6.length),[key+'log_count_24h']:Math.log1p(r24.length)});
    if(x6.length)Object.assign(summaries,{[key+'mean_6h']:mean(x6),[key+'delta_6h']:x6.length>=2?x6.at(-1)-x6[0]:0});
    if(x24.length){const m=mean(x24);Object.assign(summaries,{[key+'mean_24h']:m,[key+'std_24h']:Math.sqrt(mean(x24.map(x=>(x-m)**2))),[key+'min_24h']:Math.min(...x24),[key+'max_24h']:Math.max(...x24),[key+'delta_24h']:x24.length>=2?x24.at(-1)-x24[0]:0,[key+'slope_24h']:slope(r24.map(r=>(r.t-decision)/60),x24)});}
  }
  Object.assign(summaries,{history_log_events_6h:Math.log1p(count6),history_log_events_24h:Math.log1p(count24),history_vars_observed_6h:obs6,history_vars_observed_24h:obs24,history_coverage_6h:obs6/meta.summary_variables.length,history_coverage_24h:obs24/meta.summary_variables.length,history_median_last_lag_h:median(lags),history_max_last_lag_h:lags.length?Math.max(...lags):null});
  const names=[...meta.raw_landmark_features,...meta.summary_features],rawAll={...raw,...summaries},vals=[],miss=[];
  names.forEach((k,i)=>{const x=numeric(rawAll[k]),[m,s]=meta.tabular_scaler[i].map(f32);miss.push(x===null?1:0);vals.push(x===null?0:f32(clamp(f32(f32(f32(x)-m)/s),-8,8)));});
  const sex=String(form.sex||'').trim().toLowerCase(),male=['m','male','man','1'].includes(sex),female=['f','female','woman','0'].includes(sex);
  const tabular=[...vals,...miss,+male,+female,+(!male&&!female),...meta.decision_hours.map(h=>+(dh===h))];
  const lastBy=new Map(),selected=sampleIndices(history.map(r=>r.t),decision,meta.max_events).map(j=>{const r=history[j],delta=lastBy.has(r.i)?clamp((r.t-lastBy.get(r.i))/60,0,240):24;lastBy.set(r.i,r.t);return {i:r.i,value:r.x,lag:f32(clamp((decision-r.t)/60,0,240)),delta:f32(delta)};});
  return {tabular,selected,raw:meta.raw_landmark_features.map(k=>numeric(raw[k])),audit:{historyRows:history.length,selectedEvents:selected.length,observedVariables:by.size,summaryVariables24:obs24,rawProvided:meta.raw_landmark_features.filter(k=>numeric(raw[k])!==null).length,rawTotal:meta.raw_landmark_features.length,futureRows:events.filter(r=>r.t>dh).length,historyStart:hs,decisionHour:dh}};
}
// Strict lag-2 eligibility and Step 10 priority; policy rows are grid-labelled, not raw events.
export function assessPriority(form,events){
  const dh=numeric(form.decision_hour),anchor=dh-2,grid=new Map();
  for(const r of events.filter(x=>x.name.startsWith('policy_')&&x.t<=anchor)){
    const key=r.name+'@'+r.t;
    if(grid.has(key)&&grid.get(key)!==r.v)throw Error('Conflicting duplicate hourly policy measurement: '+key);
    grid.set(key,r.v);
  }
  // Step 18.2 permits a median sparse MAP fill only for an integer-labelled bin.
  const sparseMap=new Map();
  for(const r of events.filter(x=>x.name==='map'&&Number.isInteger(x.t)&&x.t<=anchor)){if(!sparseMap.has(r.t))sparseMap.set(r.t,[]);sparseMap.get(r.t).push(r.v);}
  const at=(name,t)=>grid.get(name+'@'+t)??(name==='policy_map'?median(sparseMap.get(t)||[]):null);
  const win=(name,n)=>Array.from({length:n},(_,i)=>at(name,anchor-n+1+i)).filter(v=>v!==null);
  const maps=win('policy_map',6),lastMap=maps.at(-1)??null,below=maps.length?maps.filter(v=>v<65).length:null;
  const score=at('policy_sofa2_total',anchor),prev=at('policy_sofa2_total',anchor-24),change=score!==null&&prev!==null?score-prev:null;
  const domains=POLICY_FIELDS.slice(2,8).map(k=>{const x=win(k,24);return {name:k,observed:x.length,worsening:x.length>=2?+(x.at(-1)>x[0]):null};});
  const knownDomains=domains.filter(x=>x.worsening!==null),worsening=knownDomains.length?knownDomains.reduce((s,x)=>s+x.worsening,0):null;
  const a=maps.length?+(lastMap<65||below>=2):null,b=change!==null||worsening!==null?+((change!==null&&change>=2)||(worsening!==null&&worsening>=2)):null;
  const priority=a===null||b===null?'UNKNOWN':a+b===2?'HIGH':a+b===1?'INTERMEDIATE':'LOW';
  const vaso=at('policy_vasoactive_present',anchor),cardio=win('policy_sofa2_cardio',24).at(-1)??null,shock=vaso===null&&cardio===null?null:+(vaso===1||(cardio!==null&&cardio>=3));
  let status,delta=null,reason;
  if(form.icu_status==='no'||form.active_antibacterial==='yes'||shock===1||(score!==null&&score<=2)){
    status='OUTSIDE POLICY SCOPE';reason=form.icu_status==='no'?'Not in ICU at decision time.':form.active_antibacterial==='yes'?'An antibacterial regimen is already active.':shock===1?'Overt-shock proxy present; study initiation policy does not apply.':'Lag-2 SOFA-2 does not exceed 2.';
  }else if(form.icu_status!=='yes'||form.active_antibacterial!=='no'||shock===null||score===null||priority==='UNKNOWN'){
    status='INDETERMINATE';reason='Eligibility or clinical priority is not fully ascertainable.';
  }else{
    status=priority==='HIGH'?'PRIORITISE INITIATION ASSESSMENT':priority==='INTERMEDIATE'?'INTERMEDIATE PRIORITY':'NO ADDITIONAL PRIORITISATION';delta=priority==='HIGH'?2:1;
    reason=priority==='HIGH'?'Both prespecified clinical priority domains are positive.':'The targeted strategy does not increase initiation odds in this stratum.';
  }
  return {status,priority,delta,reason,anchor,score,prev,change,lastMap,below,mapObserved:maps.length,worsening,domains,knownDomains:knownDomains.length,hemodynamic:a,progressive:b,vaso,cardio,shock};
}
