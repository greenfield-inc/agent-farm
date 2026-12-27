import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const scripts=fileURLToPath(new URL('../plugins/greenfield/skills/page/scripts/',import.meta.url));
const render=items=>spawnSync(process.execPath,[path.join(scripts,'render-autonomous.mjs')],
 {input:JSON.stringify(items),encoding:'utf8'});

test('finding identity ignores nested object order but preserves values and array order',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ledger-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'receipt.json'),ledger=path.join(dir,'ledger.json');
 const apply=detail=>{
  fs.writeFileSync(file,JSON.stringify({id:'docs-1',repo:'sample',path:'README.md',detail}));
  const result=spawnSync(process.execPath,[path.join(scripts,'update-autonomous-ledger.mjs'),'--ledger',ledger,file],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout).keys;
 };
 const first=apply({section:'Setup',steps:[{from:1,to:2},'build']});
 assert.equal(first.length,1);
 assert.deepEqual(apply({steps:[{to:2,from:1},'build'],section:'Setup'}),first);
 assert.equal(apply({section:'Setup',steps:['build',{from:1,to:2}]}).length,2);
 assert.equal(apply({section:'Setup',steps:[{from:1,to:3},'build']}).length,3);
});

test('skipped patrols and live journeys show reasons with receipt details closed',()=>{
 const patrol={id:'proof-1',worker:'proof-auditor',repo:'sample',path:'README.md',status:'not_run',notRun:['Fetch failed \u2014 <offline>']};
 const items=[patrol,{...patrol,id:'proof-2',notRun:'Permission denied'},
  {id:'search',worker:'live-qa-runner',status:'blocked',notRun:['No build']},
  {id:'login',worker:'live-qa-runner',status:'notRun',notRun:['No device','No test account']}];
 const result=render(items);
 assert.equal(result.status,0,result.stderr);
 assert.equal(render(items.reverse()).stdout,result.stdout);
 assert.doesNotMatch(result.stdout,/\u2014|<offline>/);
 const visible=result.stdout.replace(/<details>.*?<\/details>/gs,'');
 for(const reason of ['Fetch failed - &lt;offline&gt;','Permission denied','No build','No device','No test account'])assert.ok(visible.includes(reason),reason);
 for(const notRun of [undefined,[],[' '],' '])assert.notEqual(render({...patrol,notRun}).status,0);
});
