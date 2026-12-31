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

test('the plugin validates and its leads build on their own models with the brief gate bundled',t=>{
 validatePlugin(root);
 const target=scratch(t),leads={lead:['claude','claude-opus-5-6','Lead v5 (Opus)'],'lead-v3':['claude','claude-opus-5-6','Lead v3 (Opus)'],'lead-neon':['agy','gemini-4-neon-high','Lead v5 (Neon)'],'apex-hybrid':['agy','gemini-4-neon-high','Apex Hybrid (Neon)']};
 assert.deepEqual(fs.readdirSync(path.join(root,'profiles')).filter(file=>file.endsWith('.yaml')).map(file=>file.replace('.yaml','')).sort(),Object.keys(leads).sort());
 for(const [name,[harness,model,title]] of Object.entries(leads)){
  const resolved=resolveProfile(root,name),main=resolved.nodes.main;
  assert.deepEqual([main.harness,main.model,resolved.display.title],[harness,model,title],name);
  assert.equal(path.basename(resolved.display.photo),name+'.svg');
  assert.deepEqual(Object.keys(main.links).sort(),['builder','checker','designer'],name);
  const bundle=build(root,name,target);verify(bundle);
  assert.ok(fs.readdirSync(bundle,{recursive:true}).some(file=>String(file).endsWith(path.join('ready','scripts','check-goal-loop-brief.mjs'))),name);
  assert.ok(fs.readdirSync(bundle,{recursive:true}).some(file=>String(file).endsWith(path.join('ready','scripts','check-silent-tampering.mjs'))),name);
 }
});

const apexCurators={
 'curator-astra':['process','codex','gpt-6.3-astra','high'],
 'curator-opus':['process','claude','claude-opus-5-6','high'],
 'cold-reader':['process','agy','gemini-4-neon-high','high']
};
const settings=node=>[node.harness,node.model,node.reasoning_effort];

test('apex-hybrid keeps each worker on its own harness and model, even when the launch overrides the lead',()=>{
 for(const modelFlags of [undefined,{name:'gemini-4-neon-xhigh',reasoning:'xhigh'}]){
  const {nodes}=resolveProfile(root,'apex-hybrid',undefined,{modelFlags});
  const children=Object.fromEntries(Object.entries(nodes.main.children).map(([alias,route])=>[alias,[nodes[route].mode,...settings(nodes[route])]]));
  assert.deepEqual(children,apexCurators);
 }
 const {main}=resolveProfile(root,'apex-hybrid').nodes;
 assert.deepEqual(settings(main),['agy','gemini-4-neon-high','high']);
 assert.deepEqual(main.connections,{});
 const linked=(alias,variant)=>settings(resolveProfile(root,main.links[alias].agent+':'+variant,undefined,{agentOnly:true}).nodes.main);
 assert.deepEqual(linked('builder','claude'),['claude','claude-opus-5-6','high']);
 assert.deepEqual(linked('builder','codex'),['codex','gpt-6.3-astra','high']);
 assert.deepEqual(Object.values(main.links).map(link=>link.default_variant),['claude','claude','codex']);
});

const swarm=path.join(root,'skills/deepseek-swarm/scripts');
test('the bundled swarm and tournament start only OpenCode agents this plugin ships',t=>{
 const dir=scratch(t),repo=path.join(dir,'repo'),seen=path.join(dir,'seen'),runner=path.join(dir,'runner.mjs'),tracks=path.join(dir,'tracks.json');
 fs.mkdirSync(repo);
 for(const args of [['init','-q'],['-c','user.name=Test','-c','user.email=test@example.org','commit','-q','--allow-empty','-m','base']])
  assert.equal(spawnSync('git',args,{cwd:repo}).status,0);
 fs.writeFileSync(tracks,JSON.stringify([{id:'one',lens:'Callers',model:'coral/flash',prompt:'Who calls it?'}]));
 fs.writeFileSync(runner,`
  import fs from 'node:fs';
  import path from 'node:path';
  const args=process.argv.slice(2),agent=args[args.indexOf('run')+1],id=path.basename(args[args.indexOf('--directory')+1]);
  fs.appendFileSync(${JSON.stringify(seen)},agent+'\\n');
  if(/^C\\d$/.test(id))fs.writeFileSync('answer',id);
  console.log(JSON.stringify({winner:{S1:'C1',S2:'C3',F:'C1'}[id],reason:'simpler',verifiedChecks:['log']}));
 `);
 const start=(script,...args)=>{const r=spawnSync(process.execPath,[path.join(swarm,script),'--runner',runner,'--directory',repo,...args],{encoding:'utf8',timeout:60000});assert.equal(r.status,0,r.stderr);};
 start('run-swarm.mjs','--tracks',tracks,'--out',path.join(dir,'swarm'));
 start('run-tournament.mjs','--task','Write an answer','--verify-cmd','git --version','--out',path.join(dir,'tourney'));
 const agents=[...new Set(fs.readFileSync(seen,'utf8').trim().split('\n'))];
 assert.equal(agents.length,3);
 for(const agent of agents)assert.equal(resolveProfile(root,agent,undefined,{agentOnly:true}).nodes.main.harness,'opencode',agent);
});

// The plugin has to work without Greenfield installed, so it carries its own copy of the runners.
test('the bundled runners differ from Greenfield only in the agents they start',()=>{
 const names={'greenfield/prior-art-harvester':'greenfield-experimental/swarm-reader',"'greenfield/'":"'greenfield-experimental/'","'fix-mechanic'":"'tourney-solver'","'live-qa-runner'":"'tourney-judge'"};
 for(const file of ['run-swarm.mjs','run-tournament.mjs']){
  let source=fs.readFileSync(path.join(root,'../greenfield/skills/deepseek-swarm/scripts',file),'utf8');
  for(const [from,to] of Object.entries(names))source=source.replaceAll(from,to);
  assert.equal(fs.readFileSync(path.join(swarm,file),'utf8'),source,file);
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

// On Windows a bare `bash` can be System32's WSL launcher, which cannot open C:/ paths. Use the one Git ships.
function gitBash(){
 if(process.platform!=='win32')return 'bash';
 const {stdout}=spawnSync('git',['--exec-path'],{encoding:'utf8'});
 return [stdout&&path.resolve(stdout.trim(),'../../../bin/bash.exe'),path.join(process.env.ProgramFiles??'C:/Program Files','Git/bin/bash.exe')].find(file=>file&&fs.existsSync(file));
}
const bash=gitBash();

test('a whitespace change inside a line makes a PR diff different, and an unrelated base update does not',{skip:!bash&&'needs Git Bash on Windows'},t=>{
 const dir=scratch(t),origin=path.join(dir,'origin'),script=path.join(root,'skills/ready/scripts/same-diff.sh');
 fs.mkdirSync(origin);
 const git=(...args)=>{const r=spawnSync('git',['-c','user.name=Test','-c','user.email=test@example.org',...args],{cwd:origin,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 const commit=(file,text)=>{fs.writeFileSync(path.join(origin,file),text);git('add',file);git('commit','-qm',file);return git('rev-parse','HEAD');};
 git('init','-q','-b','main');commit('value.js','return "";\n');
 git('checkout','-qb','checked');const checked=commit('value.js','return "a b";\n');
 git('checkout','-qb','changed','main');const changed=commit('value.js','return "ab";\n');
 git('checkout','-q','main');commit('other.js','');
 git('checkout','-qb','updated','checked');git('merge','-q','--no-edit','main');const updated=git('rev-parse','HEAD');
 git('remote','add','origin',origin);
 const compare=head=>{const r=spawnSync(bash,[script.split(path.sep).join('/'),checked,head,'main'],{cwd:origin,encoding:'utf8'});assert.ifError(r.error);return [r.status,r.stdout.trim(),r.stderr];};
 assert.deepEqual(compare(changed).slice(0,2),[1,'different']);
 assert.deepEqual(compare(updated).slice(0,2),[0,'same']);
});

test('no file carries a personal path or an em dash',()=>{
 for(const file of fs.readdirSync(root,{recursive:true}).map(String)){
  const full=path.join(root,file);
  if(fs.statSync(full).isFile())assert.doesNotMatch(fs.readFileSync(full,'utf8'),/[a-z]:[\\/]+Users[\\/]|\/Users\/|~[\\/]\.pane[\\/]|\u2014/i,file);
 }
});
