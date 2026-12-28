import fs from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {readJson,validateIds} from './run-swarm.mjs';

const string={type:'string'};
const {values,positionals:[file,...extra]}=parseArgs({allowPositionals:true,options:{synthesis:string,out:string}});
if(!file || extra.length)throw new Error('Usage: render-swarm.mjs manifest.json [--synthesis synthesis.json] [--out page.html]');
const {tracks,targetDir}=readJson(file);
validateIds(tracks);
const synthesis=values.synthesis?readJson(values.synthesis):{};
const escape=value=>String(value).replaceAll('\u2014','-').replaceAll('&','&amp;')
  .replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const compare=(a,b)=>a<b?-1:a>b?1:0;
const groups=new Map();
const models=new Map();
for(const track of tracks){
  if(typeof track.lens!=='string' || !track.lens.trim())throw new Error('Missing lens for '+track.id);
  if(!groups.has(track.lens))groups.set(track.lens,[]);
  groups.get(track.lens).push(track);
  const name=track.model??track.provider??'Unknown model';
  if(!models.has(name))models.set(name,[]);
  models.get(name).push(track);
}
const count=predicate=>tracks.filter(predicate).length;
const failed=count(t=>t.status==='failed'),shallow=count(t=>t.shallowWarning);
const metrics=[['Tracks',tracks.length],['Lenses',groups.size],['Failed',failed],['Shallow',shallow]];
const sections=[['Recommendation',synthesis.summary],['Dissent',synthesis.dissent],['Spike',synthesis.spike]];

function modelSummary(name){
  const rows=models.get(name);
  const completed=rows.filter(t=>t.status==='ok').length;
  const citations=rows.reduce((sum,t)=>sum+(Number(t.citationCount)||0),0);
  return `<li><strong>${escape(name)}</strong> <span>${completed} of ${rows.length} completed · ${citations} ${citations===1?'citation':'citations'}</span></li>`;
}

function row(track){
  const {id,provider,model,status,durationSec,citationCount,shallowWarning,partialTrace,attempts=1}=track;
  const report=path.join(path.dirname(file),'workers',id+'.md');
  const text=fs.existsSync(report)?fs.readFileSync(report,'utf8'):'';
  const badge=status==='ok'?'<small class="ok">OK</small>':'<small class="bad">Failed</small>';
  return `<article>
    <h3>${escape(id)} ${badge}${track.reasoningCapHit?' <small class="bad">Reasoning cap hit</small>':''}${partialTrace?' <small>Partial trace</small>':''}${shallowWarning?' <small>Shallow run</small>':''}</h3>
    <div>${escape(model??provider)} <span>${escape(attempts)} ${attempts===1?'attempt':'attempts'} · ${Number(durationSec).toFixed(1)} s · ${escape(citationCount)} ${citationCount===1?'citation':'citations'}</span></div>
    ${text?`<p>${escape(text.slice(0,180))}${text.length>180?'…':''}</p>`:'<p>Report unavailable.</p>'}
    ${text.length>180?`<details><summary>Full worker report</summary><pre>${escape(text)}</pre></details>`:''}
  </article>`;
}

const html=`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(synthesis.title??'Research results')}</title>
<style>
:root {
  --bg:#fbfaf6; --panel:#fff; --ink:#1d2420; --muted:#5d6861; --line:#dcdfd6;
  --accent:#2f7d4f; --accent-soft:#e4f1e7; --warn:#9a5b00; --warn-soft:#fbefd9; --bad:#a23a2f; --bad-soft:#f9e4e1;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg:#141815; --panel:#1b211d; --ink:#e7ebe6; --muted:#9aa69e; --line:#2e3731;
    --accent:#6fc38d; --accent-soft:#1e3327; --warn:#e5b566; --warn-soft:#352a15; --bad:#ef9388; --bad-soft:#3a1f1c;
  }
}
body {margin:3rem auto;padding:0 16px;max-width:72ch;font:16px/1.6 system-ui;color:var(--ink);background:var(--bg);overflow-wrap:anywhere}
h1,h2,h3,p,dd {margin:0} h1,h2,h3 {line-height:1.22;text-wrap:balance}
h1 {font-size:clamp(1.8rem,5vw,2.6rem);letter-spacing:-.035em}
h2 {margin:1.75rem 0 .6rem;font-size:1.25rem} h3 {font-size:1.05rem}
dl {display:grid;grid-template-columns:repeat(4,1fr);padding:1rem 0;background:var(--accent-soft);border-radius:12px;text-align:center}
dd {font-size:1.6rem;color:var(--accent);font-weight:650}
dt,article div {color:var(--muted);font-size:.9rem}
article {border:1px solid var(--line);border-radius:10px;padding:1rem;background:var(--panel);margin:.6rem 0}
article div {margin:.45rem 0} summary {cursor:pointer;color:var(--accent);font-weight:600;margin-top:.5rem}
p,pre {white-space:pre-wrap} pre {font:inherit;margin-bottom:0}
small,aside {display:inline-block;background:var(--warn-soft);color:var(--warn);padding:.15em .5em;border-radius:6px}
.ok {background:var(--accent-soft);color:var(--accent)}
ul {list-style:none;padding:0;font-size:.9rem} li {margin:.35rem 0}
h1+p,li span {color:var(--muted);font-size:.9rem;margin-top:.5rem}
span {display:inline-block} span::before {content:"· "}
@media(max-width:650px){span {display:block} li span {margin:0} span::before {content:none}}
.bad {background:var(--bad-soft);color:var(--bad)}
header {font-weight:650;letter-spacing:.12em;text-transform:uppercase;color:var(--accent);font-size:.8rem;margin-bottom:.65rem}
@media(max-width:420px){body{margin:1.5rem auto}dl{grid-template-columns:repeat(2,1fr);gap:.7rem}}
</style></head><body>
<header>DeepSeek swarm</header>
<h1>${escape(synthesis.title??'Research results')}</h1>
${targetDir?`<p>Target directory · ${escape(targetDir)}</p>`:''}
<dl>${metrics.map(([label,n])=>`<div><dt>${label}</dt><dd>${n}</dd></div>`).join('')}</dl>
${failed||shallow?'<aside>Check flagged tracks before relying on their findings.</aside>':''}
${sections.filter(([,value])=>value).map(([label,value])=>`<h2>${label}</h2><p>${escape(value)}</p>`).join('\n')}
<h2>Results by provider and model</h2>
<ul>${[...models.keys()].sort(compare).map(modelSummary).join('\n')}</ul>
${[...groups.keys()].sort(compare).map(lens=>`<section><h2>${escape(lens)} (${groups.get(lens).length})</h2>
${groups.get(lens).sort((a,b)=>compare(a.id,b.id)).map(row).join('\n')}</section>`).join('\n')}
</body></html>
`;
if(values.out)fs.writeFileSync(values.out,html,{mode:0o600});
else process.stdout.write(html);
