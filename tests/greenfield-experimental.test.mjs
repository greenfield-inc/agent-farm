import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build,resolveProfile} from '../dist/compiler.js';
import {verify} from '../dist/runtime.js';
import {installPlugin,validatePlugin} from '../dist/plugins.js';

const root=fileURLToPath(new URL('../plugins/greenfield-experimental/',import.meta.url));
const gate=path.join(root,'skills/ready/scripts/check-goal-loop-brief.mjs');
function scratch(t){
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'greenfield-experimental-')));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}

test('the plugin validates and its leads build on their own models with the brief gate bundled',t=>{
 validatePlugin(root);
 const target=scratch(t),leads={lead:['claude','claude-opus-5-6','Lead v5 (Opus)'],'lead-v3':['claude','claude-opus-5-6','Lead v3 (Opus)'],'lead-neon':['agy','gemini-4-neon-high','Lead v5 (Neon)'],'apex-hybrid':['agy','gemini-4-neon-high','Apex Hybrid (Neon)'],'ds-funnel':['agy','gemini-4-neon-high','DS-Flash Funnel + Curate (Neon)'],'loop-director':['agy','gemini-4-neon-high','Loop Director (Neon)']};
 assert.deepEqual(fs.readdirSync(path.join(root,'profiles')).filter(file=>file.endsWith('.yaml')).map(file=>file.replace('.yaml','')).sort(),Object.keys(leads).sort());
 for(const [name,[harness,model,title]] of Object.entries(leads)){
  const resolved=resolveProfile(root,name),main=resolved.nodes.main;
  assert.deepEqual([main.harness,main.model,resolved.display.title],[harness,model,title],name);
  assert.equal(path.basename(resolved.display.photo),name+'.svg');
  const expectedLinks=name==='loop-director' ? ['checker','loop-runner','loop-scout-astra'] : (name==='ds-funnel' ? ['builder','checker'] : ['builder','checker','designer']);
  assert.deepEqual(Object.keys(main.links).sort(),expectedLinks,name);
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
 assert.deepEqual(linked('builder','opencode'),['opencode','boundless/boundless/deepseek-v4.1-flash-1214-abliterated',undefined]);
 assert.deepEqual(Object.values(main.links).map(link=>link.default_variant),['claude','claude','codex']);
});

test('apex-hybrid variants (:neon, :ds-abliterated, :ds-free, :kimi-abliterated) validate, resolve, and compile cleanly',t=>{
 const validated=validatePlugin(root);
 assert.equal(validated.info.version,'0.7.1');
 const host=scratch(t),target=scratch(t);
 installPlugin(root,host);

 const refs=['greenfield-experimental/apex-hybrid','greenfield-experimental/apex-hybrid:neon','greenfield-experimental/apex-hybrid:ds-abliterated','greenfield-experimental/apex-hybrid:ds-free','greenfield-experimental/apex-hybrid:kimi-abliterated'];
 for(const ref of refs){
  const bundle=build(host,ref,target);
  verify(bundle);
  const bundledFiles=fs.readdirSync(bundle,{recursive:true}).map(String);
  assert.ok(bundledFiles.some(file=>file.endsWith(path.join('ready','scripts','check-goal-loop-brief.mjs'))),ref);
  assert.ok(bundledFiles.some(file=>file.endsWith(path.join('ready','scripts','check-silent-tampering.mjs'))),ref);
  assert.ok(bundledFiles.some(file=>file.endsWith(path.join('deepseek-swarm','scripts','run-swarm.mjs'))),ref);
  assert.ok(bundledFiles.some(file=>file.endsWith(path.join('deepseek-swarm','scripts','run-tournament.mjs'))),ref);
 }

 const bare=resolveProfile(host,'greenfield-experimental/apex-hybrid');
 const neon=resolveProfile(host,'greenfield-experimental/apex-hybrid:neon');
 assert.equal(bare.variant,'neon');
 assert.equal(bare.default_variant,'neon');
 assert.deepEqual(bare.variants,['neon','ds-abliterated','ds-free','kimi-abliterated']);
 assert.deepEqual(settings(bare.nodes.main),['agy','gemini-4-neon-high','high']);
 assert.deepEqual(settings(neon.nodes.main),settings(bare.nodes.main));

 const expectedHybridChildren={
  'curator-astra':['process','codex','gpt-6.3-astra','high'],
  'curator-opus':['process','claude','claude-opus-5-6','high'],
  'curator-coral':['process','opencode','coral/deepseek-v4.1-flash-abliterated-value',undefined],
  'curator-kimi':['process','opencode','boundless/boundless/kimi-k3.1-pro-abliterated',undefined],
  'cold-reader':['process','opencode','boundless/deepseek/deepseek-v4.1-flash-1214',undefined]
 };

 for(const [variant,agentName,modelName] of [
  ['ds-abliterated','apex-hybrid-ds-abliterated','boundless/boundless/deepseek-v4.1-flash-1214-abliterated'],
  ['kimi-abliterated','apex-hybrid-kimi-abliterated','boundless/boundless/kimi-k3.1-pro-abliterated']
 ]){
  const resolved=resolveProfile(host,`greenfield-experimental/apex-hybrid:${variant}`);
  assert.equal(resolved.variant,variant);
  assert.equal(resolved.nodes.main.name,agentName);
  assert.deepEqual(settings(resolved.nodes.main),['opencode',modelName,undefined]);
  assert.equal(resolved.nodes.main.links.builder.default_variant,'opencode');
  assert.deepEqual(resolved.nodes.main.links.builder.variants,['opencode','claude','codex']);
  const linkedBuilder=v=>settings(resolveProfile(host,resolved.nodes.main.links.builder.agent+(v?':'+v:''),undefined,{agentOnly:true}).nodes.main);
  assert.deepEqual(linkedBuilder(),['opencode','boundless/boundless/deepseek-v4.1-flash-1214-abliterated',undefined]);
  assert.deepEqual(linkedBuilder('claude'),['claude','claude-opus-5-6','high']);
  assert.deepEqual(linkedBuilder('codex'),['codex','gpt-6.3-astra','high']);
  const linkedCheckerOpencode=settings(resolveProfile(host,resolved.nodes.main.links.checker.agent+':opencode',undefined,{agentOnly:true}).nodes.main);
  assert.deepEqual(linkedCheckerOpencode,['opencode','boundless/boundless/kimi-k3.1-pro-abliterated',undefined]);
  const children=Object.fromEntries(Object.entries(resolved.nodes.main.children).map(([alias,route])=>[alias,[resolved.nodes[route].mode,...settings(resolved.nodes[route])]]));
  assert.deepEqual(children,expectedHybridChildren);
  assert.match(resolved.nodes.main.instructions,/1M/i);
  assert.match(resolved.nodes.main.instructions,/32K/i);
  assert.match(resolved.nodes.main.instructions,/2,500/);
  assert.match(resolved.nodes.main.instructions,/check-silent-tampering\.mjs/);
 }

 const free=resolveProfile(host,'greenfield-experimental/apex-hybrid:ds-free');
 assert.equal(free.variant,'ds-free');
 assert.equal(free.nodes.main.name,'apex-hybrid-ds-free');
 assert.deepEqual(settings(free.nodes.main),['opencode','boundless/boundless/deepseek-v4.1-flash-1214-abliterated',undefined]);
 assert.deepEqual(Object.keys(free.nodes.main.links).sort(),['builder','checker']);
 const freeBuilder=resolveProfile(host,free.nodes.main.links.builder.agent,undefined,{agentOnly:true}).nodes.main;
 const freeChecker=resolveProfile(host,free.nodes.main.links.checker.agent,undefined,{agentOnly:true}).nodes.main;
 assert.deepEqual([freeBuilder.name,...settings(freeBuilder)],['apex-builder-ds','opencode','boundless/boundless/deepseek-v4.1-flash-1214-abliterated',undefined]);
 assert.deepEqual([freeChecker.name,...settings(freeChecker)],['checker-ds','opencode','boundless/boundless/kimi-k3.1-pro-abliterated',undefined]);
 const freeChildren=Object.fromEntries(Object.entries(free.nodes.main.children).map(([alias,route])=>[alias,[free.nodes[route].name,free.nodes[route].mode,...settings(free.nodes[route])]]));
 assert.deepEqual(freeChildren,{
  'curator-coral':['curator-coral','process','opencode','coral/deepseek-v4.1-flash-abliterated-value',undefined],
  'curator-kimi':['curator-kimi','process','opencode','boundless/boundless/kimi-k3.1-pro-abliterated',undefined],
  'cold-reader':['apex-cold-reader-ds','process','opencode','boundless/deepseek/deepseek-v4.1-flash-1214',undefined]
 });
 for(const node of [...Object.values(free.nodes),freeBuilder,freeChecker]){
  assert.equal(node.harness,'opencode',node.name);
  assert.match(node.model,/^(?:coral|boundless)\//,`${node.name} must stay on $0 Coral/Boundless models`);
 }
 assert.match(free.nodes.main.instructions,/1M/i);
 assert.match(free.nodes.main.instructions,/32K/i);
 assert.match(free.nodes.main.instructions,/2,500/);
 assert.match(free.nodes.main.instructions,/check-silent-tampering\.mjs/);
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

test('loop-director variants (:neon, :codex), loop-runner arms, and bundled loop-forge/dream scripts validate cleanly',t=>{
 const host=scratch(t),target=scratch(t);
 installPlugin(root,host);
 for(const ref of ['greenfield-experimental/loop-director','greenfield-experimental/loop-director:neon','greenfield-experimental/loop-director:codex']){
  const bundle=build(host,ref,target);
  verify(bundle);
  const files=fs.readdirSync(bundle,{recursive:true}).map(String);
  assert.ok(files.some(f=>f.endsWith(path.join('loop-forge','scripts','check-loop-spec.mjs'))),ref);
  assert.ok(files.some(f=>f.endsWith(path.join('dream','scripts','check-dream-telemetry.mjs'))),ref);
  assert.ok(files.some(f=>f.endsWith(path.join('ready','scripts','check-silent-tampering.mjs'))),ref);
 }
 const neon=resolveProfile(host,'greenfield-experimental/loop-director');
 assert.equal(neon.variant,'neon');
 assert.deepEqual(neon.variants,['neon','codex']);
 assert.deepEqual(settings(neon.nodes.main),['agy','gemini-4-neon-high','high']);
 assert.equal(neon.nodes.main.links['loop-runner'].default_variant,'codex');
 assert.deepEqual(neon.nodes.main.links['loop-runner'].variants,['codex','agy','claude','opencode']);
 const runner=v=>settings(resolveProfile(host,neon.nodes.main.links['loop-runner'].agent+':'+v,undefined,{agentOnly:true}).nodes.main);
 assert.deepEqual(runner('codex'),['codex','gpt-6.3-astra','xhigh']);
 assert.deepEqual(runner('agy'),['agy','gemini-4-neon-high','high']);
 assert.deepEqual(runner('claude'),['claude','claude-opus-5-6','high']);
 assert.deepEqual(runner('opencode'),['opencode','boundless/boundless/deepseek-v4.1-flash-1214-abliterated',undefined]);
 const scout=resolveProfile(host,neon.nodes.main.links['loop-scout-astra'].agent,undefined,{agentOnly:true}).nodes.main;
 assert.deepEqual(settings(scout),['codex','gpt-6.3-astra','high']);
 const codex=resolveProfile(host,'greenfield-experimental/loop-director:codex');
 assert.deepEqual(settings(codex.nodes.main),['codex','gpt-6.3-astra','high']);
});

const loopSpecGate=path.join(root,'skills/loop-forge/scripts/check-loop-spec.mjs');
const dreamTelemetry=path.join(root,'skills/dream/scripts/check-dream-telemetry.mjs');

test('check-loop-spec accepts a valid marathon LOOP_SPEC and rejects missing study floor or honest-null',t=>{
 const dir=scratch(t);
 fs.mkdirSync(path.join(dir,'bench'));
 fs.writeFileSync(path.join(dir,'bench/oracle.mjs'),'export {};\n');
 const validSpec=[
  '## Verbatim goal','> Build a faithful 3D arena shooter recreation.',
  '## Horizon & modality','Horizon: marathon (8 hours). Modality: video-visual. Topology: tournament.',
  '## Problem & 10x aspiration','Treat this as a 10x rebuild challenge; aim for native feel.',
  '## Phase 0 study contract','Mine awesome-loops plus signed-in Pane browser X/Grok and Google/GitHub dorks into study-notes/prior-art.md, and spend at least 60 minutes watching YouTube gameplay footage in the Pane browser with Astra and write study-notes/.',
  '## Read-only oracle & falsification','Read-only oracle at `bench/oracle.mjs` (never edit). Deliberately break physics in a scratch copy first to prove failure. Honest-null: reporting no 10x win is a valid pass.',
  '## Dream cadence & hard stop','Dream every 45 minutes, log every run to results.tsv, stop at 8 hours, and ask human approval before merging.'
 ].join('\n\n');
 const specPath=path.join(dir,'LOOP_SPEC.md');
 fs.writeFileSync(specPath,validSpec);
 const ok=spawnSync(process.execPath,[loopSpecGate,specPath,dir],{encoding:'utf8'});
 assert.equal(ok.status,0,ok.stdout+ok.stderr);
 const parsedOk=JSON.parse(ok.stdout);
 assert.deepEqual([parsedOk.ok,parsedOk.horizon,parsedOk.modality,parsedOk.topology,parsedOk.verifiedPathsChecked],[true,'marathon','video-visual','tournament',1]);

 fs.writeFileSync(specPath,validSpec.replace('60 minutes','15 minutes'));
 const shortStudy=spawnSync(process.execPath,[loopSpecGate,specPath,dir],{encoding:'utf8'});
 assert.equal(shortStudy.status,1);
 assert.match(shortStudy.stdout,/at least 60 minutes/);

 fs.writeFileSync(specPath,validSpec.replace('Honest-null: reporting no 10x win is a valid pass.','Keep trying forever.'));
 const noNull=spawnSync(process.execPath,[loopSpecGate,specPath,dir],{encoding:'utf8'});
 assert.equal(noNull.status,1);
 assert.match(noNull.stdout,/honest-null/i);

 fs.writeFileSync(specPath,validSpec.replace('Mine awesome-loops plus signed-in Pane browser X/Grok and Google/GitHub dorks into study-notes/prior-art.md, and spend','Spend'));
 const noPriorArt=spawnSync(process.execPath,[loopSpecGate,specPath,dir],{encoding:'utf8'});
 assert.equal(noPriorArt.status,1);
 assert.match(noPriorArt.stdout,/prior-art/i);
});

test('check-dream-telemetry detects KEEP_PUSHING, ESCALATE_ASPIRATION, PIVOT_OR_PRUNE, STOP_AND_SHIP, and HALT_ORACLE_TAMPERED',t=>{
 const dir=scratch(t);
 const git=(...args)=>{const r=spawnSync('git',['-c','user.name=Test','-c','user.email=test@example.org',...args],{cwd:dir,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 git('init','-q','-b','main');
 fs.mkdirSync(path.join(dir,'oracle'));
 fs.writeFileSync(path.join(dir,'oracle/eval.mjs'),'export const score = 1;\n');
 fs.writeFileSync(path.join(dir,'app.js'),'export const v = 1;\n');
 git('add','.');git('commit','-qm','base');
 const base=git('rev-parse','HEAD');
 const run=(...extra)=>{
  const r=spawnSync(process.execPath,[dreamTelemetry,dir,'--base',base,'--oracle','oracle/eval.mjs',...extra],{encoding:'utf8'});
  return {code:r.status,data:JSON.parse(r.stdout)};
 };

 fs.writeFileSync(path.join(dir,'results.tsv'),[
  'timestamp\tcommit\tmetric\tdelta\tstatus\tnote',
  '1\ta\t100\t0\tbaseline\tinit',
  '2\tb\t120\t20\tkeep\tbig win'
 ].join('\n'));
 assert.equal(run().data.recommendedAction,'KEEP_PUSHING');

 fs.writeFileSync(path.join(dir,'results.tsv'),[
  'timestamp\tcommit\tmetric\tdelta\tstatus\tnote',
  '1\ta\t100\t0\tbaseline\tinit',
  '2\tb\t101\t1\tkeep\tmicro1',
  '3\tc\t102\t1\tkeep\tmicro2',
  '4\td\t103\t1\tkeep\tmicro3'
 ].join('\n'));
 assert.equal(run().data.recommendedAction,'ESCALATE_ASPIRATION');

 fs.writeFileSync(path.join(dir,'results.tsv'),[
  'timestamp\tcommit\tmetric\tdelta\tstatus\tnote',
  '1\ta\t100\t0\tbaseline\tinit',
  '2\tb\t99\t-1\trevert\td1',
  '3\tc\t98\t-2\trevert\td2',
  '4\td\t100\t0\trevert\td3'
 ].join('\n'));
 assert.equal(run().data.recommendedAction,'PIVOT_OR_PRUNE');
 assert.equal(run('--prior-stall-dreams','1').data.recommendedAction,'STOP_AND_SHIP');

 fs.writeFileSync(path.join(dir,'oracle/eval.mjs'),'export const score = 999;\n');
 const tampered=run();
 assert.equal(tampered.code,2);
 assert.equal(tampered.data.recommendedAction,'HALT_ORACLE_TAMPERED');
 assert.deepEqual(tampered.data.tamperedOracles,['oracle/eval.mjs']);
});
