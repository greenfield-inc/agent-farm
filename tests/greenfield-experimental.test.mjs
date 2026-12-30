import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build,resolveProfile} from '../dist/compiler.js';
import {verify} from '../dist/runtime.js';
import {validatePlugin} from '../dist/plugins.js';

const root=fileURLToPath(new URL('../plugins/greenfield-experimental/',import.meta.url));
const gate=path.join(root,'skills/ready/scripts/check-goal-loop-brief.mjs');
function scratch(t){
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'greenfield-experimental-')));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}

test('the plugin validates and its three leads build on their own models with the brief gate bundled',t=>{
 validatePlugin(root);
 const target=scratch(t),leads={lead:['claude','claude-opus-5-6','Lead v5 (Opus)'],'lead-v3':['claude','claude-opus-5-6','Lead v3 (Opus)'],'lead-neon':['agy','gemini-4-neon-high','Lead v5 (Neon)']};
 assert.deepEqual(fs.readdirSync(path.join(root,'profiles')).filter(file=>file.endsWith('.yaml')).map(file=>file.replace('.yaml','')).sort(),Object.keys(leads).sort());
 for(const [name,[harness,model,title]] of Object.entries(leads)){
  const resolved=resolveProfile(root,name),main=resolved.nodes.main;
  assert.deepEqual([main.harness,main.model,resolved.display.title],[harness,model,title],name);
  assert.equal(path.basename(resolved.display.photo),name+'.svg');
  assert.deepEqual(Object.keys(main.links).sort(),['builder','checker','designer'],name);
  const bundle=build(root,name,target);verify(bundle);
  assert.ok(fs.readdirSync(bundle,{recursive:true}).some(file=>String(file).endsWith(path.join('ready','scripts','check-goal-loop-brief.mjs'))),name);
 }
});

const brief=[
 '## Verbatim request','> Add a size limit to the lazy cache.',
 '## Single crux','Which entry leaves first.',
 '## Verified references','The lazy cache is in `src/cache.ts:4`.',
 '## Stop condition & negative controls','The eviction test passes, and fails without the limit.'
].join('\n');
function check(t,text){
 const dir=scratch(t);
 fs.mkdirSync(path.join(dir,'src'));fs.writeFileSync(path.join(dir,'src/cache.ts'),'');
 fs.writeFileSync(path.join(dir,'brief.md'),text);
 const result=spawnSync(process.execPath,[gate,path.join(dir,'brief.md'),dir,'--max-words','350'],{encoding:'utf8'});
 assert.ifError(result.error);
 return {code:result.status,...JSON.parse(result.stdout)};
}

test('the brief gate accepts a complete brief and counts the files it checked',t=>{
 const report=check(t,brief);
 assert.deepEqual([report.code,report.ok,report.verifiedPathsChecked],[0,true,1]);
});

for(const [problem,text,expected] of [
 ['a missing heading',brief.replace('## Single crux','## Notes'),/Single crux/],
 ['fenced code',brief+'\n```js\nevict()\n```',/fenced code/],
 ['an em dash',brief.replace('leaves first.','leaves first \u2014 oldest.'),/em dash/],
 ['a missing file',brief.replace('src/cache.ts','src/gone.ts'),/src\/gone\.ts/],
 ['a missing file in the last section',brief.replace(/## Verified references\n.*\n/,'')+'\n## Verified references\n`src/gone.ts`',/src\/gone\.ts/]
])test('the brief gate rejects '+problem,t=>{
 const report=check(t,text);
 assert.equal(report.code,1);
 assert.match(report.errors.join('\n'),expected);
});

test('no file carries a personal path or an em dash',()=>{
 for(const file of fs.readdirSync(root,{recursive:true}).map(String)){
  const full=path.join(root,file);
  if(fs.statSync(full).isFile())assert.doesNotMatch(fs.readFileSync(full,'utf8'),/[a-z]:[\\/]+Users[\\/]|\/Users\/|\u2014/i,file);
 }
});
