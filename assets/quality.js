// Website input guardrails. These are structural data checks, not clinical decision rules.
const between=(x,lo,hi)=>x>=lo&&x<=hi;
const supplied=x=>x!==null&&x!==undefined&&x!=='';
const discrete=(min,max)=>({min,max,integer:true});
const binary=discrete(0,1);
export function landmarkRule(key,form={}){
 if(/^sofa[12]_is_lower_bound_at_landmark$/.test(key)||['sofa_history_available','physiology_history_available','physiology_history_available_proxy','physiology_history_available_exact'].includes(key))return binary;
 if(/^sofa[12]_observed_components_at_landmark$/.test(key))return discrete(0,6);
 if(/^sofa[12]_change_24h$/.test(key))return discrete(-24,24);
 if(/^sofa[12]_(at_landmark|lower_bound_at_landmark|complete_at_landmark|24h_ago|recent24_max|recent24_min)$/.test(key))return discrete(0,24);
 if(['recent24_score_observed_hours','physiology_observed_hours_recent24'].includes(key))return discrete(0,24);
 if(key==='physiology_observed_hours_full_history'){const d=form.decision_hour,h=form.history_start_hour;return discrete(0,Number.isFinite(d)&&Number.isFinite(h)&&h<=d?Math.ceil(d-h)+1:193);}
 return null;
}
export function validateLandmarks(form,keys){
 const r=form.raw||{};
 for(const k of keys){if(!supplied(r[k]))continue;const x=r[k],q=landmarkRule(k,form);if(!q) return 'Unmapped landmark input: '+k+'.';
  if(!Number.isFinite(x)||!between(x,q.min,q.max)||(q.integer&&!Number.isInteger(x)))return `${k}: enter an integer from ${q.min} to ${q.max}, or leave blank.`;
 }
 for(const s of ['sofa1','sofa2']){
  const x=suffix=>r[`${s}_${suffix}`],pair=(a,b)=>supplied(x(a))&&supplied(x(b));
  if(pair('recent24_min','recent24_max')&&x('recent24_min')>x('recent24_max'))return `${s}: recent 24 h minimum exceeds maximum.`;
  if(pair('lower_bound_at_landmark','complete_at_landmark')&&x('lower_bound_at_landmark')>x('complete_at_landmark'))return `${s}: lower bound exceeds the complete-component score.`;
  if(pair('complete_at_landmark','observed_components_at_landmark')&&x('observed_components_at_landmark')!==6)return `${s}: a complete-component score requires six observed components.`;
  if(pair('at_landmark','24h_ago')&&supplied(x('change_24h'))&&x('at_landmark')-x('24h_ago')!==x('change_24h'))return `${s}: 24 h change must equal the landmark score minus the score 24 h ago.`;
 }
 if(supplied(r.physiology_observed_hours_recent24)&&supplied(r.physiology_observed_hours_full_history)&&r.physiology_observed_hours_recent24>r.physiology_observed_hours_full_history)return 'Recent observed physiology hours exceed full-history observed hours.';
 return '';
}
// Hard checks are restricted to identifiable nonnegative measurements, explicit numeric encodings,
// score scales and percentage conventions. Ambiguous source codes are not assigned invented units.
const nonnegative=new Set('adh_rate alb alp alt ast bicar bili bili_dir bnd bun ca cai cl crea crp dbp dobu_rate dopa_rate epi_rate etco2 fgn glu hgb hr inr_pt k lact map mch mchc mcv mg na norepi_equiv norepi_rate pafi pco2 phos plt po2 pt ptt rbc rdw resp safi sbp urine urine24 wbc'.split(' '));
const flags=new Set('ecmo_any mech_vent niv rrt_active rrt_present sedation_ind supp_o2 tracheostomy vaso_ind vent_ind'.split(' '));
const scores={egcs:discrete(1,4),mgcs:discrete(1,6),vgcs:discrete(1,5),gcs:discrete(3,15),qsofa:discrete(0,3),sirs:discrete(0,4),news:discrete(0,20),rass:discrete(-5,4),sofa:discrete(0,24),sofa_cardio:discrete(0,4),sofa_coag:discrete(0,4),sofa_liver:discrete(0,4),sofa_renal:discrete(0,4),sofa_resp:discrete(0,4)};
export function measurementError(name,value){
 if(!Number.isFinite(value)||!Number.isFinite(Math.fround(value)))return 'value is not a finite representable number';
 if(nonnegative.has(name)&&value<0)return 'negative values are not valid for this measurement';
 if(flags.has(name)&&![0,1].includes(value))return 'indicator must be 0 or 1';
 if(Object.hasOwn(scores,name)){const q=scores[name];if(!Number.isInteger(value)||!between(value,q.min,q.max))return `score must be an integer from ${q.min} to ${q.max}`;}
 if(['spo2','hct','lymph','neut'].includes(name)&&!between(value,0,100))return 'percentage must be between 0 and 100';
 if(name==='fio2'&&!between(value,21,100))return 'use the frozen study percentage scale (21–100), not a fraction';
 // pH is on its original positive numerical scale. Temperature and BE can be signed;
 // unclear source conventions are checked against clipping bounds, not a clinical cutoff.
 if(name==='ph'&&value<=0)return 'pH must be positive';
 return '';
}
export function assessInputQuality(meta,form,events){
 const d=form.decision_hour,h=form.history_start_hour,ix=new Map(meta.vocabulary.map((v,i)=>[v,i]));
 const eligible=events.filter(r=>ix.has(r.name)&&r.t>=h&&r.t<=d);
 const recent6=eligible.filter(r=>d-r.t<=6),recent24=eligible.filter(r=>d-r.t<=24),unique=a=>new Set(a.map(r=>r.name)).size;
 const clipped=new Map();let clippedRows=0,lastTime=null;
 for(const r of eligible){lastTime=lastTime===null?r.t:Math.max(lastTime,r.t);const [lo,hi]=meta.event_scaler[ix.get(r.name)].map(Math.fround),x=Math.fround(r.v);
  if(x<lo||x>hi){clippedRows++;clipped.set(r.name,(clipped.get(r.name)||0)+1);}}
 const qa={eligibleRows:eligible.length,observedVariables:unique(eligible),recent6Rows:recent6.length,recent6Variables:unique(recent6),recent24Rows:recent24.length,recent24Variables:unique(recent24),latestMeasurementLagHours:lastTime===null?null:Math.max(0,d-lastTime),clippedRows,clippedVariables:Object.fromEntries(clipped),messages:[]};
 if(qa.eligibleRows===1)qa.messages.push('Only one eligible warning measurement is available.');
 if(qa.observedVariables===1)qa.messages.push('Only one warning-model variable is represented.');
 if(qa.eligibleRows>0&&qa.recent24Rows===0)qa.messages.push('No warning-model measurements in the preceding 24 hours.');
 if(qa.clippedRows)qa.messages.push(`${qa.clippedRows} eligible measurement(s) outside the frozen preprocessing clipping bounds (${[...clipped.keys()].join(', ')}). Verify the source values and units; these bounds are not clinical reference ranges.`);
 qa.reviewRequired=qa.messages.length>0;
 return qa;
}
