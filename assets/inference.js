// Browser-only frozen warning inference. Evaluation graph excludes unused pretraining reconstruction branch.
const sig=x=>1/(1+Math.exp(-x)), clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const softplus=x=>Math.log1p(Math.exp(-Math.abs(x)))+Math.max(x,0);
const silu=x=>x*sig(x);
// erf approximation absolute error < 1.5e-7.
function erf(x){const s=x<0?-1:1,a=Math.abs(x),t=1/(1+0.3275911*a);return s*(1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-0.284496736)*t+0.254829592)*t*Math.exp(-a*a));}
const gelu=x=>0.5*x*(1+erf(x/Math.SQRT2));
const add=(x,y)=>Float64Array.from(x,(v,i)=>v+y[i]);
function softmax(x){const m=Math.max(...x),p=x.map(v=>Math.exp(v-m)),s=p.reduce((a,b)=>a+b,0);return p.map(v=>v/s);}
function linear(x,W,b){const y=new Float64Array(b.length),n=x.length;for(let i=0;i<b.length;i++){let s=b[i],off=i*n;for(let k=0;k<n;k++)s+=W[off+k]*x[k];y[i]=s;}return y;}
function norm(x,w,b){let m=0,v=0;for(const z of x)m+=z;m/=x.length;for(const z of x)v+=(z-m)**2;let a=1/Math.sqrt(v/x.length+1e-5);return Float64Array.from(x,(z,i)=>(z-m)*a*w[i]+b[i]);}
function emb(w,i,d){return w.subarray(i*d,(i+1)*d);}
export function tensorViews(manifest,buffer){if(buffer.byteLength!==manifest.total_bytes)throw Error('Model binary length mismatch.');const out={};for(const [k,t] of Object.entries(manifest.tensors)){if(t.shape.reduce((a,b)=>a*b,1)!==t.length||t.offset_bytes%4!==0||t.offset_bytes+4*t.length>buffer.byteLength)throw Error('Invalid tensor '+k);out[k]=new Float32Array(buffer,t.offset_bytes,t.length);}return out;}
export function predictMember(p,meta,w){
  const D=meta.config.d_model,H=meta.config.n_heads,K=D/H,N=meta.config.n_vars,B=meta.max_time_bins,ep='encoder.';
  const L=(x,k)=>linear(x,w[k+'.weight'],w[k+'.bias']),LN=(x,k)=>norm(x,w[k+'.weight'],w[k+'.bias']);
  const mlp=(x,k)=>L(L(x,k+'.0').map(silu),k+'.3');
  const vSum=Array.from({length:N},()=>new Float64Array(D)),tSum=Array.from({length:B},()=>new Float64Array(D)),vCount=new Float64Array(N),tCount=new Float64Array(B),nodes=[],scores=[];
  const rate=softplus(w.recency_rate_raw[0])+1e-3;
  for(const e of p.selected){
    const l=Math.log1p(Math.max(0,e.lag)),d=Math.log1p(Math.max(0,e.delta)),tf=[l,d,Math.sin(l),Math.cos(l),Math.sin(l/4),Math.cos(l/4),Math.sin(d),Math.cos(d)];
    const x=LN(add(add(emb(w[ep+'var_emb.weight'],e.i,D),mlp([e.value],ep+'value_proj.net')),mlp(tf,ep+'time_proj.net')),ep+'node_norm'),g=sig(L(x,ep+'node_gate')[0]),b=clamp(Math.floor(e.lag/meta.time_bin_hours),0,B-1);
    for(let j=0;j<D;j++){vSum[e.i][j]+=x[j]*g;tSum[b][j]+=x[j]*g;}
    vCount[e.i]+=g;tCount[b]+=g;nodes.push(x);scores.push(L(L(x,'recency_score.0').map(silu),'recency_score.2')[0]-rate*l);
  }
  // Masked token keys do not influence any valid token, so omit them exactly.
  let tokens=[Float64Array.from(w[ep+'global_token'])];
  for(let i=0;i<N;i++)if(vCount[i]>0)tokens.push(Float64Array.from(vSum[i],(x,j)=>x/Math.max(vCount[i],1e-6)+w[ep+'var_type'][j]));
  for(let i=0;i<B;i++)if(tCount[i]>0)tokens.push(Float64Array.from(tSum[i],(x,j)=>x/Math.max(tCount[i],1e-6)+w[ep+'time_bin_emb.weight'][i*D+j]+w[ep+'time_type'][j]));
  for(let n=0;n<meta.config.n_layers;n++){
    const key=ep+'hypergraph_encoder.layers.'+n, qkv=tokens.map(x=>linear(LN(x,key+'.norm1'),w[key+'.self_attn.in_proj_weight'],w[key+'.self_attn.in_proj_bias']));
    const attended=tokens.map((x,i)=>{const out=new Float64Array(D);for(let h=0;h<H;h++){const off=h*K,scores=qkv.map(y=>{let s=0;for(let j=0;j<K;j++)s+=qkv[i][off+j]*y[D+off+j];return s/Math.sqrt(K);}),p=softmax(scores);for(let t=0;t<qkv.length;t++)for(let j=0;j<K;j++)out[off+j]+=p[t]*qkv[t][2*D+off+j];}
      return add(x,L(out,key+'.self_attn.out_proj'));
    });
    tokens=attended.map(x=>add(x,L(L(LN(x,key+'.norm2'),key+'.linear1').map(gelu),key+'.linear2')));
  }
  const global=tokens[0],recent=new Float64Array(D);
  if(scores.length){const weights=softmax(scores);for(let i=0;i<nodes.length;i++)for(let j=0;j<D;j++)recent[j]+=nodes[i][j]*weights[i];}
  const tab=LN(L(LN(L(p.tabular,'tabular_net.0'),'tabular_net.1').map(silu),'tabular_net.4'),'tabular_net.5').map(silu);
  const fusion=[...global,...recent,...tab,...global.map((x,i)=>x*tab[i]),...recent.map((x,i)=>Math.abs(x-tab[i]))];
  const y=L(L(L(LN(fusion,'fusion_head.0'),'fusion_head.1').map(silu),'fusion_head.4').map(silu),'fusion_head.7')[0]+0.35*L(p.tabular,'tabular_skip')[0];
  return sig(y);
}
export function predictGBM(x,m){if(x.length!==m.n_features)throw Error('GBM input dimension mismatch.');let logit=m.baseline;for(const nodes of m.trees){let i=0;for(let n=0;n<=nodes.length;n++){const [v,f,t,l,r,ml,leaf]=nodes[i];if(leaf){logit+=v;break;}let z=x[f];i=Number.isNaN(z)?(ml?l:r):z<=Number(t==='inf'?Infinity:t==='-inf'?-Infinity:t)?l:r;if(n===nodes.length)throw Error('Invalid tree structure.');}}return sig(logit);}
export function infer(p,meta,members,gbm){
  if(p.tabular.length!==meta.input_features.length)throw Error('Frozen input length mismatch.');
  const individual=members.map(w=>predictMember(p,meta,w)),deep=individual.reduce((a,b)=>a+b,0)/individual.length,tree=predictGBM(p.tabular,gbm),logit=(v,e)=>Math.log(clamp(v,e,1-e)/(1-clamp(v,e,1-e))),raw=sig(clamp(meta.blend_sahg*logit(deep,1e-6)+meta.blend_gbm*logit(tree,1e-6),-30,30)),risk=sig(clamp(meta.calibration.intercept+meta.calibration.slope*logit(raw,meta.calibration.eps),-35,35));
  if(![...individual,deep,tree,raw,risk].every(Number.isFinite))throw Error('Non-finite model prediction.');
  return {individual,deep,tree,raw,risk};
}
export async function loadRuntime(base='.'){
  const manifestResponse=await fetch(base+'/model/asset_integrity.json');if(!manifestResponse.ok)throw Error('Cannot load asset integrity manifest.');
  const hashes=await manifestResponse.json();
  if(!globalThis.crypto?.subtle)throw Error('Secure context required to verify model integrity. Use GitHub Pages HTTPS or localhost.');
  async function fetchFile(path,binary=false){const r=await fetch(base+'/model/'+path);if(!r.ok)throw Error('Cannot load '+path+' ('+r.status+').');const b=await r.arrayBuffer(),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');if(digest!==hashes[path])throw Error('Model asset SHA-256 mismatch: '+path);return binary?b:JSON.parse(new TextDecoder().decode(b));}
  const [meta,gbm,m0,b0,m1,b1,fixture]=await Promise.all([fetchFile('runtime_meta.json'),fetchFile('boosting_model.json'),fetchFile('warning_member_0.json'),fetchFile('warning_member_0.bin',true),fetchFile('warning_member_1.json'),fetchFile('warning_member_1.bin',true),fetchFile('selftest.json')]);
  return {meta,gbm,members:[tensorViews(m0,b0),tensorViews(m1,b1)],fixture};
}
