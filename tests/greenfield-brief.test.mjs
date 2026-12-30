import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const script=fileURLToPath(new URL('../plugins/greenfield/skills/orchestrate-sessions/scripts/check-goal-loop-brief.mjs',import.meta.url));
const brief=[
  '## Verbatim request','> Keep this working.',
  '## Single crux','Check the route.',
  '## Stop condition & negative controls','Run the checks.',
  '## Verified references','`src/route.ts:12`'
].join('\r\n');

function check(t,text,...args){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'brief-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.mkdirSync(path.join(dir,'src'));
  fs.writeFileSync(path.join(dir,'src/route.ts'),'');
  if(text)fs.writeFileSync(path.join(dir,'worker.md'),text);
  const result=spawnSync(process.execPath,[script,'worker.md',...args],{cwd:dir,encoding:'utf8'});
  assert.ifError(result.error);
  return {code:result.status,...JSON.parse(result.stdout)};
}

test('a long quoted request stays intact and references work with either path separator',t=>{
  const text=brief.replace('Keep this working.','KEEP THIS WORDING '.repeat(150))+'\n`src\\route.ts#L8`';
  const report=check(t,'\uFEFF'+text,'.');
  assert.equal(report.code,0,report.errors.join('\n'));
  assert.equal(report.ok,true);
  assert.equal(report.verifiedPathsChecked,2);
  assert.equal(report.maxWords,350);
});

test('the budget applies only to the authored body even when the request comes last',t=>{
  const text=brief.slice(brief.indexOf('## Single'))+'\n## Verbatim request\n> '+'word '.repeat(400);
  assert.equal(check(t,text,'--max-words','19').code,0);
  for(const newline of ['\n','\r\n','\r'])
    assert.equal(check(t,text+newline.repeat(2)+'unquoted '.repeat(400)).code,1);
  const report=check(t,text.replace('route.','route again.'),'--max-words','19');
  assert.equal(report.code,1);
  assert.match(report.errors.join('\n'),/20 words/);
});

for(const [problem,text,expected] of [
  ['missing section',brief.replace('## Single crux','## Other'),/Single crux/],
  ['empty section',brief.replace('Check the route.',''),/Single crux/],
  ['empty quote',brief.replace('Keep this working.',''),/blockquote/],
  ['shouting',brief.replace('Check the route.','CHECK THIS ROUTE'),/ALL-CAPS/],
  ['em dash',brief.replace('route.','route\u2014again.'),/em dash/i],
  ['prescribed code',brief+'\n```js\nrun()\n```',/fenced/i],
  ['missing path in the final section',brief+'\n`packages\\missing.ts:2`',/missing\.ts/]
])test('the brief gate rejects '+problem,t=>{
  const report=check(t,text);
  assert.equal(report.code,1);
  assert.equal(report.ok,false);
  assert.match(report.errors.join('\n'),expected);
});

test('unreadable input and invalid limits are invocation errors',t=>{
  assert.equal(check(t,null).code,2);
  assert.equal(check(t,brief,'--max-words','bad').code,2);
});
