import {prepare,assessPriority,parseTimeline} from './preprocess.js?v=2';
import {infer} from './inference.js';
function assert(ok,msg){if(!ok)throw Error('Self-test: '+msg);}
function maxAbs(a,b){assert(a.length===b.length,'dimension mismatch');return a.reduce((m,x,i)=>Math.max(m,Math.abs(x-b[i])),0);}
export function verifyRuntime(runtime,{full=false}={}){
 const {meta,members,gbm,fixture}=runtime,t=fixture.tolerances,results=[];
 for(const c of (full?fixture.cases:fixture.cases.slice(0,1))){
  const p=prepare(meta,c.form,c.events),e=c.expected,tab=maxAbs(p.tabular,e.tabular);
  assert(tab<=t.preprocess,c.name+' tabular error '+tab);
  const pe=p.selected.flatMap(q=>[q.i,q.value,q.lag,q.delta]),ee=e.selected.flatMap(q=>[q.i,q.value,q.lag,q.delta]),ev=maxAbs(pe,ee);
  assert(ev<=t.preprocess,c.name+' event preprocessing error '+ev);
  const r=infer(p,meta,members,gbm),deep=maxAbs(r.individual,e.individual),tree=Math.abs(r.tree-e.tree),risk=Math.abs(r.risk-e.risk);
  assert(deep<=t.deep,c.name+' neural error '+deep);
  assert(tree<=t.tree,c.name+' GBM error '+tree);
  assert(risk<=t.risk,c.name+' final risk error '+risk);
  const pol=assessPriority(c.form,c.events);assert(pol.priority===c.expected_priority,c.name+' policy '+pol.priority+' != '+c.expected_priority);
  results.push({name:c.name,tabular_max_error:tab,event_max_error:ev,deep_max_error:deep,gbm_error:tree,final_risk_error:risk,priority:pol.priority,selected:p.selected.length,risk:r.risk});
 }
 const header='time_from_icu_admission_hours,measurement,value\n';
 const blank=parseTimeline(header+',map,\n0,map,0\n',meta);assert(blank.blanks===1 && blank.events.length===1 && blank.events[0].v===0,'blank is not zero');
 const c=fixture.cases[0];assert(assessPriority({...c.form,active_antibacterial:'yes'},c.events).status==='OUTSIDE POLICY SCOPE','active antibacterial exclusion');
 assert(assessPriority(c.form,[...c.events.filter(x=>x.name!=='policy_vasoactive_present'),{t:46,name:'policy_vasoactive_present',v:1}]).status==='OUTSIDE POLICY SCOPE','shock exclusion');
 return results;
}
