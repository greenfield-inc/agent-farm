import {realpathSync} from 'node:fs';
import {readCapture} from './extract-autonomous-receipts.mjs';
import {pathToFileURL} from 'node:url';

const text=value=>typeof value==='string' && !!value.trim();
const list=value=>Array.isArray(value) && value.length>0 && value.every(text);
export const blocked=item=>['blocked','not_run','notRun'].includes(item.status);

export function validate(item){
  if(!text(item?.id))throw new Error('Each receipt needs a stable string id');
  if(item.part!==undefined && (!Number.isSafeInteger(item.part) || item.part<1))throw new Error('Part numbers must be positive integers');
  const {worker,status,buildSha,environment,actions,expected,observed,evidence,notRun,cleanupVerified}=item;
  if(worker!=='live-qa-runner'){
    const patrol=status==='not_run' && text(worker) && text(item.repo??item.source);
    if(patrol && !text(notRun) && !list(notRun))throw new Error('A skipped patrol requires reasons in notRun');
    if('buildSha' in item || 'cleanupVerified' in item || ('actions' in item && 'observed' in item) || (blocked(item) && !patrol))
      throw new Error('Live QA requires worker live-qa-runner');
    return;
  }
  if(blocked(item)){
    if(!list(notRun) || Object.keys(item).some(key=>!['id','worker','status','notRun'].includes(key)))
      throw new Error('Live QA requires only id, worker, status and reasons in notRun for a blocked journey');
    return;
  }
  if(!['pass','passed','fail','failed'].includes(status) ||
     !text(buildSha) || !/^[a-f0-9]{7,64}$/i.test(buildSha) || !text(environment) || !list(actions) ||
     !text(expected) || !text(observed) || !list(evidence) || !Array.isArray(notRun) ||
     !notRun.every(text) || cleanupVerified!==true || item.staticOnly===true)
    throw new Error('Live QA requires a complete journey with evidence and verified cleanup');
}

export function readReceipts(file){
  const data=JSON.parse(readCapture(file));
  const items=Array.isArray(data)?data:data?.receipts??[data];
  if(!Array.isArray(items))throw new Error('Expected a receipts list');
  items.forEach(validate);
  return items;
}

if(import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href){
  const files=process.argv.slice(2);
  const receipts=(files.length?files:[0]).flatMap(readReceipts);
  receipts.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:(a.part??1)-(b.part??1));
  if(receipts.some((item,i)=>item.id===receipts[i-1]?.id && (item.part??1)===(receipts[i-1].part??1)))
    throw new Error('Duplicate receipt id and part');
  render(receipts);
}

function escape(value){
  const raw=typeof value==='object'?JSON.stringify(value,null,2):String(value);
  return raw.replaceAll('\u2014','-').replaceAll('&','&amp;').replaceAll('<','&lt;')
    .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
}
function card(item){
  const {id,part,title,status,summary,nextAction,...fields}=item;
  const skipped=blocked(item);
  const label=skipped ? (status==='blocked'?'Blocked':'Not run') : status;
  const reasons=text(fields.notRun)?[fields.notRun]:list(fields.notRun)?fields.notRun:[];
  if(reasons.length)delete fields.notRun;
  const details=Object.entries(fields).map(([key,value])=>
    `<dt>${escape(key)}</dt><dd>${escape(value)}</dd>`).join('');
  return `<article>
<header><small>${escape(id)}${part==null?'':' / Part '+escape(part)}</small>${status?`<b${skipped?' class="skipped"':''}>${escape(label)}</b>`:''}</header>
${title?`<h2>${escape(title)}</h2>`:''}
${summary?`<p>${escape(summary)}</p>`:''}
${reasons.length?`${skipped?'':'<strong>Not run</strong>'}<ul>${reasons.map(reason=>`<li>${escape(reason)}</li>`).join('')}</ul>`:''}
${nextAction?`<p><strong>Next step</strong> ${escape(nextAction)}</p>`:''}
${details?`<details><summary>Receipt details</summary><dl>${details}</dl></details>`:''}
</article>`;
}

function render(receipts){
  process.stdout.write(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Autonomous briefing</title>
<style>
:root{--bg:#fbfaf6;--panel:#fff;--ink:#1d2420;--muted:#5d6861;--line:#dcdfd6;--accent:#2f7d4f;--soft:#e4f1e7}
@media(prefers-color-scheme:dark){:root{--bg:#141815;--panel:#1b211d;--ink:#e7ebe6;--muted:#9aa69e;--line:#2e3731;--accent:#6fc38d;--soft:#1e3327}}
body{background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,sans-serif;margin:3rem auto;padding:0 1rem;max-width:72ch;overflow-wrap:anywhere}
h1,h2{line-height:1.2;letter-spacing:-.03em;margin:.5rem 0}h2{font-size:1.3rem}
article{padding:1.25rem;border:1px solid var(--line);border-radius:12px;background:var(--panel);margin:1rem 0}
header{display:flex;align-items:center;justify-content:space-between;gap:.5rem;flex-wrap:wrap}
small,dt{color:var(--muted);font:600 .875rem/1.6 ui-monospace,monospace}
b,summary{color:var(--accent);font-weight:600}b{background:var(--soft);padding:.15rem .65rem;border-radius:1rem;font-size:.875rem}
.skipped{background:var(--bg);color:var(--muted)}ul{padding-left:1.25rem;margin:.5rem 0 0}
summary{cursor:pointer}details{border-top:1px solid var(--line);padding-top:.75rem;margin-top:1rem}
dd{white-space:pre-wrap;margin:0 0 .75rem}
</style></head><body><main>
<h1>Autonomous briefing</h1>
<p>${receipts.length} ${receipts.length===1?'receipt':'receipts'} in this cycle.</p>
${receipts.map(card).join('\n')}
</main></body></html>\n`);
}
