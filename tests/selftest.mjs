import fs from 'node:fs/promises';
import {tensorViews} from '../assets/inference.js';
import {verifyRuntime} from '../assets/selftest.js';
const read=p=>fs.readFile(new URL('../model/'+p,import.meta.url)),json=async p=>JSON.parse(await read(p));
const members=[];
for(let i=0;i<2;i++){const b=await read('warning_member_'+i+'.bin');members.push(tensorViews(await json('warning_member_'+i+'.json'),b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)));}
const runtime={members,meta:await json('runtime_meta.json'),gbm:await json('boosting_model.json'),fixture:await json('selftest.json')};
const results=verifyRuntime(runtime,{full:true});console.table(results);console.log('SELF-TEST PASS:',results.length,'synthetic cases + input/scope gates');
await fs.writeFile(new URL('validation_report.json',import.meta.url),JSON.stringify({status:'PASS',reference:runtime.fixture.reference,tolerances:runtime.fixture.tolerances,results},null,2));
