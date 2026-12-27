import {createHash,randomUUID} from 'node:crypto';
import {existsSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {blocked,readReceipts,validate} from './render-autonomous.mjs';

const {values:{ledger,tick},positionals:files}=parseArgs({
  options:{ledger:{type:'string'},tick:{type:'string'}},allowPositionals:true
});
if(!ledger || (tick!==undefined)===!!files.length)
  throw new Error('Use --ledger PATH with receipt files or --tick ISO_TIMESTAMP');

function timestamp(value){
  if(typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value))
    throw new Error('Expected a UTC ISO timestamp');
  const iso=new Date(value).toISOString();
  if(iso.slice(0,19)!==value.slice(0,19))throw new Error('Invalid timestamp');
  return iso;
}

const text=value=>typeof value==='string' && !!value.trim();
function orderedDetail(value){
  if(Array.isArray(value))return value.map(orderedDetail);
  if(!value || typeof value!=='object')return value;
  return Object.fromEntries(Object.keys(value).sort().map(key=>[key,orderedDetail(value[key])]));
}

function keyFor(item){
  const loop=item.loop??item.id.split(/[-:/]/,1)[0];
  const source=item.source??item.repo??(item.worker==='live-qa-runner'?item.worker:undefined);
  const sha=item.commitSha??item.buildSha;
  const finding=item.path??item.finding??(item.worker==='live-qa-runner'?item.id:undefined);
  if(![loop,source,finding].every(text) || (sha!==undefined && (!text(sha) || !/^[a-f0-9]{7,64}$/i.test(sha))))
    throw new Error('Expected a loop, source, optional commit SHA and path or finding');
  const identity=[loop,source,sha?.toLowerCase()??null,finding];
  if(blocked(item))identity.push('blocked',item.id);
  else if(item.detail!==undefined)identity.push(orderedDetail(item.detail));
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}

const previous=existsSync(ledger)?readFileSync(ledger,'utf8'):undefined;
const state=previous===undefined?{keys:[],blocked:[],silentTicks:[],nextReceipt:1}:JSON.parse(previous);
const {keys,blocked:pending,silentTicks}=state;
if(!Array.isArray(keys) || !keys.every(k=>text(k) && /^[a-f0-9]{64}$/.test(k)) ||
   new Set(keys).size!==keys.length || state.nextReceipt!==keys.length+1 ||
   !Array.isArray(pending) || !pending.every(r=>text(r?.id) && blocked(r) && keys.includes(keyFor(r))) ||
   !Array.isArray(silentTicks) || !silentTicks.every((v,i)=>timestamp(v)===v && (!i || silentTicks[i-1]<v)))
  throw new Error('Invalid ledger');

pending.forEach(validate);
const seen=new Set(keys);
if(tick!==undefined){
  const iso=timestamp(tick);
  if(!silentTicks.includes(iso))silentTicks.push(iso);
  silentTicks.sort();
}else{
  const receipts=files.flatMap(readReceipts);
  if(!receipts.length)throw new Error('Use --tick for a silent cycle');
  for(const item of receipts){
    const key=keyFor(item);
    if(item.worker==='live-qa-runner'){
      const index=pending.findIndex(r=>r.id===item.id);
      if(blocked(item)){
        // Refresh a pending reason, but never reopen a resolved block on replay.
        if(index>=0)pending[index]=item;
        else if(!seen.has(key))pending.push(item);
      }else if(index>=0)pending.splice(index,1);
    }
    if(!seen.has(key)){
      seen.add(key);
      keys.push(key);
    }
  }
}
state.nextReceipt=keys.length+1;
const output=JSON.stringify(state,null,2)+'\n';
if(output!==previous){
  const temp=ledger+'.'+randomUUID()+'.tmp';
  try{
    writeFileSync(temp,output,{flag:'wx',mode:0o600,flush:true});
    renameSync(temp,ledger);
  }finally{
    rmSync(temp,{force:true});
  }
}
process.stdout.write(output);
