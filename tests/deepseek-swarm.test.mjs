import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {setImmediate} from 'node:timers/promises';
import {build,resolveProfile} from '../dist/compiler.js';
import {verify} from '../dist/runtime.js';
import {classifyTrack,detectShallowOutput,runSwarm,validateManifest} from '../plugins/greenfield/skills/deepseek-swarm/scripts/run-swarm.mjs';

const root=fileURLToPath(new URL('../plugins/greenfield/',import.meta.url));
const scripts=path.join(root,'skills/deepseek-swarm/scripts');
const track=(id,model='boundless/deepseek/flash')=>({id,model,lens:'Papers',prompt:'Find counterexamples.'});
function scratch(t){
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'swarm-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('both queues fill their slots on retry, skip successful tracks and drain after a worker throws',async t=>{
  const out=scratch(t),active={boundless:0,coral:0},peak={...active};
  const tracks=[...Array.from({length:20},(_,i)=>track('b'+i)),...Array.from({length:5},(_,i)=>track('c'+i,'coral/flash'))];
  const runner=async ({id})=>{
    const pool=id.startsWith('b')?'boundless':'coral';
    peak[pool]=Math.max(peak[pool],++active[pool]);
    await setImmediate();
    active[pool]--;
    if(id==='c0')throw new Error('offline');
    return {stdout:'Source: https://example.org/'+id};
  };
  const first=await runSwarm({out,tracks,minSeconds:0,runner:async ({id})=>({
    stdout:id==='b0'?'Verified src/app.ts:4':'',exitCode:id==='b0'?0:124
  })});
  await runSwarm({out,tracks:tracks.reverse(),runner,retryFailed:true});
  assert.deepEqual(peak,{boundless:4,coral:1});
  const results=JSON.parse(fs.readFileSync(path.join(out,'manifest.json'),'utf8')).tracks;
  assert.equal(results.filter(r=>r.status==='ok').length,24);
  assert.deepEqual(results.filter(r=>r.status==='failed').map(r=>r.id),['c0']);
  assert.deepEqual(results[0],first.tracks[0]);
  assert.equal(fs.readFileSync(path.join(out,'workers/b0.md'),'utf8'),'Verified src/app.ts:4');
  assert.ok(results.slice(1).every(t=>t.attempts===2));
  assert.match(fs.readFileSync(path.join(out,'workers/c0.log'),'utf8'),/offline/);
  assert.equal(fs.readFileSync(path.join(out,'workers/c4.md'),'utf8'),'Source: https://example.org/c4');
});

test('raised slot limits run eight Boundless and two Coral tracks at once',async t=>{
  const dir=scratch(t),file=path.join(dir,'tracks.json'),active={b:0,c:0},peak={...active};
  const tracks=[...Array.from({length:9},(_,i)=>track('b'+i)),...Array.from({length:3},(_,i)=>track('c'+i,'coral/flash'))];
  fs.writeFileSync(file,JSON.stringify(tracks));
  const preview=spawnSync(process.execPath,[path.join(scripts,'run-swarm.mjs'),'--tracks',file,'--out',path.join(dir,'unused'),
    '--max-boundless','8','--max-coral','2','--dry-run'],{encoding:'utf8'});
  assert.equal(preview.status,0,preview.stderr);
  assert.deepEqual(JSON.parse(preview.stdout).waves.map(w=>w.map(({id})=>id)),
    [['b0','b1','b2','b3','b4','b5','b6','b7','c0','c1'],['b8','c2']]);
  await runSwarm({out:path.join(dir,'out'),tracks,minSeconds:0,maxBoundless:8,maxCoral:2,runner:async ({id})=>{
    peak[id[0]]=Math.max(peak[id[0]],++active[id[0]]);
    await setImmediate();
    active[id[0]]--;
    return {stdout:'Source: https://example.org/'+id};
  }});
  assert.deepEqual(peak,{b:8,c:2});
});

test('dry runs route by model, preview smaller pools and reject unsafe batches before launch',async t=>{
  const out=path.join(scratch(t),'unused'),a=track('a'),b=track('b','coral/flash');
  assert.deepEqual(classifyTrack(a),{provider:'boundless',project:'boundless',secret:'BOUNDLESS_API_KEY'});
  assert.deepEqual(classifyTrack(b),{provider:'coral',project:'coral-bricks',secret:'CORAL_BRICKS_API_KEY'});
  const options={out,tracks:[b,a,track('c')],dryRun:true,maxBoundless:1,runner:()=>assert.fail('unexpected launch')};
  const {waves}=await runSwarm(options);
  assert.deepEqual(waves.map(w=>w.map(t=>t.id)),[['a','b'],['c']]);
  for(const limits of [{maxBoundless:9},{maxCoral:3},{maxBoundless:0},{maxCoral:0.5},
    {idleTimeout:0},{idleTimeout:1.5},{maxSteps:-1},{maxSteps:NaN},{snapshot:'old',noSnapshot:true}])
    await assert.rejects(runSwarm({...options,...limits}));
  for(const id of ['../out','..\\a','a/b','C:foo','nul','a.md','a\n','a & echo'])
    assert.throws(()=>validateManifest([track(id)]),/Invalid track id/);
  assert.throws(()=>validateManifest([a,a]),/Duplicate/);
  assert.throws(()=>validateManifest([track('a','unknown/flash')]),/model/);
  await assert.rejects(runSwarm({...options,fallbackModel:'coral/flash'}),/requires --retry-failed/);
  await assert.rejects(runSwarm({...options,retryFailed:true,fallbackModel:'unknown/flash'}),/model/);
  assert.throws(()=>validateManifest([{...a,prompt:''}]),/prompt/);
  assert.ok(!fs.existsSync(out));
});

test('a fast answer or an uncited one needs review',()=>{
  assert.equal(detectShallowOutput('https://example.org/paper',89).shallowWarning,true);
  assert.equal(detectShallowOutput('No evidence',120).shallowWarning,true);
  assert.deepEqual(detectShallowOutput('https://example.org/paper src/test.ts:12',90),{citationCount:2,shallowWarning:false});
});

test('the custom runner receives a literal prompt and preserves partial output on nonzero exit',t=>{
  const dir=scratch(t),runner=path.join(dir,'mock runner.mjs'),out=path.join(dir,'results');
  const prompt='What about "x" & $HOME | %PATH%?\n$(echo hello) > file';
  fs.writeFileSync(runner,"console.log(JSON.stringify(process.argv.slice(2))); console.error('interrupted'); process.exitCode=7;");
  fs.writeFileSync(path.join(dir,'tracks.json'),JSON.stringify([{...track('a'),prompt}]));
  const result=spawnSync(process.execPath,[path.join(scripts,'run-swarm.mjs'),'--tracks','tracks.json','--out',out,'--runner',runner],{cwd:dir,encoding:'utf8'});
  assert.equal(result.status,1,result.stderr);
  const [record]=JSON.parse(result.stdout).tracks;
  assert.deepEqual([record.status,record.exitCode],['failed',7]);
  const args=JSON.parse(fs.readFileSync(path.join(out,'workers/a.md'),'utf8'));
  const message=args.find(a=>a.startsWith('--message='));
  assert.ok(message.endsWith(prompt));
  assert.match(message,/24 focused tool calls/);
  assert.match(message,/Skip binary files.*\.webp.*visual inspection.*supports vision/);
  assert.match(message,/at most 2,500 words/);
  assert.equal(args[args.indexOf('--idle-timeout')+1],'480');
  assert.ok(!args.includes('--snapshot'));
  for(const flag of ['--exec','--isolated-db','--read-only-permissions'])assert.ok(args.includes(flag));
  assert.match(fs.readFileSync(path.join(out,'workers/a.log'),'utf8'),/interrupted/);
});

test('the host receives just the selected key name and only worker text becomes evidence',t=>{
  const dir=scratch(t),out=path.join(dir,'results'),host=path.join(dir,'host.mjs');
  fs.writeFileSync(host,`
    if(Object.keys(process.env).some(key=>/^(boundless|coral_bricks)_api_key$/i.test(key)))throw new Error('Unexpected inherited key');
    console.error(JSON.stringify(process.argv.slice(2)));
    console.log(JSON.stringify({type:'tool_use',part:{text:'https://example.org/noise'}}));
    console.log(JSON.stringify({type:'text',part:{text:'One '}}));
    console.log(JSON.stringify({type:'text',part:{text:'report'}}));
    if(process.argv.includes('boundless'))console.log(JSON.stringify({type:'error',message:'incomplete'}));
  `);
  if(process.platform==='win32')fs.writeFileSync(path.join(dir,'agent-farm.cmd'),'"%dp0%\\\\cli.js" %*');
  fs.writeFileSync(path.join(dir,'tracks.json'),JSON.stringify([track('x','coral/flash'),track('y')]));
  const env={...process.env,SWARM_SECRETS_CLI:host};
  env.Boundless_Api_Key='fixture';
  const key=Object.keys(env).find(k=>k.toUpperCase()==='PATH');
  env[key]=dir+path.delimiter+env[key];
  const result=spawnSync(process.execPath,[path.join(scripts,'run-swarm.mjs'),'--tracks','tracks.json','--out',out,'--no-snapshot'],{cwd:dir,env,encoding:'utf8'});
  assert.equal(result.status,1,result.stderr);
  const args=JSON.parse(fs.readFileSync(path.join(out,'workers/x.log'),'utf8'));
  assert.ok(!args.includes('--snapshot'));
  assert.deepEqual(args.slice(0,7),['secrets','exec','--project','coral-bricks','--only','CORAL_BRICKS_API_KEY','--']);
  assert.equal(fs.readFileSync(path.join(out,'workers/x.md'),'utf8'),'One report');
  const [ok,partial]=JSON.parse(result.stdout).tracks;
  assert.deepEqual([ok.status,ok.citationCount],['ok',0]);
  assert.deepEqual([partial.status,partial.exitCode],['failed',0]);
  assert.equal(fs.readFileSync(path.join(out,'workers/y.md'),'utf8'),'One report');
  assert.equal(partial.rawTrace,'workers/y.ndjson');
});

test('a reasoning cap leaves a partial trace and a fallback retry switches only failed tracks',t=>{
  const dir=scratch(t),out=path.join(dir,'results'),host=path.join(dir,'host.mjs');
  fs.writeFileSync(host,`
    const model=process.argv[process.argv.indexOf('--model')+1];
    const capped=model==='boundless/deepseek/flash';
    console.log(JSON.stringify({type:'step_finish',part:{reason:capped?'length':'stop',tokens:{reasoning:32000,output:0}}}));
    const project=process.argv[process.argv.indexOf('--project')+1];
    if(!capped)console.log(JSON.stringify({type:'text',part:{text:project+' '+model}}));
  `);
  fs.writeFileSync(path.join(dir,'tracks.json'),'\uFEFF'+JSON.stringify([track('a'),track('b','boundless/kimi')]));
  const start=(...flags)=>spawnSync(process.execPath,[path.join(scripts,'run-swarm.mjs'),
    '--tracks','tracks.json','--out',out,'--agent-farm','unused.mjs','--no-snapshot',...flags],
    {cwd:dir,encoding:'utf8',env:{...process.env,SWARM_SECRETS_CLI:host}});
  const first=start();
  assert.equal(first.status,1,first.stderr);
  const {batchHash,tracks:[a,b]}=JSON.parse(first.stdout);
  assert.deepEqual([a.status,a.exitCode,a.reasoningCapHit,a.partialTrace],['failed',0,true,true]);
  assert.match(fs.readFileSync(path.join(out,'workers/a.md'),'utf8'),/^# Partial trace .*reasoning cap hit/);
  assert.equal(b.status,'ok');
  assert.ok(!b.reasoningCapHit);

  fs.writeFileSync(path.join(out,'manifest.json'),'\uFEFF'+first.stdout);
  const flags=['--retry-failed','--fallback-model','coral/flash'];
  assert.deepEqual(JSON.parse(start(...flags,'--dry-run').stdout).waves,[[{id:'a',provider:'coral',model:'coral/flash'}]]);
  const retry=start(...flags);
  assert.equal(retry.status,0,retry.stderr);
  const manifest=JSON.parse(fs.readFileSync(path.join(out,'manifest.json'),'utf8'));
  assert.equal(manifest.batchHash,batchHash);
  const [fixed,skipped]=manifest.tracks;
  assert.deepEqual(skipped,b);
  assert.deepEqual([fixed.originalModel,fixed.model,fixed.provider,fixed.attempts,fixed.status],
    ['boundless/deepseek/flash','coral/flash','coral',2,'ok']);
  assert.equal(fs.readFileSync(path.join(out,'workers/a.md'),'utf8'),'coral-bricks coral/flash');
  assert.equal(fs.readFileSync(path.join(out,'workers/b.md'),'utf8'),'boundless boundless/kimi');
});

test('a single clean snapshot feeds both providers and a timeout keeps recoverable evidence',t=>{
  const dir=scratch(t),target=path.join(dir,'target repo'),out=path.join(dir,'results');
  fs.mkdirSync(target);
  const agentFarm=path.join(dir,'local build.mjs'),host=path.join(dir,'host.mjs');
  const checkEnv=`
    if(Object.keys(process.env).some(key=>/^(AGENT_FARM_(SNAPSHOT|PARENT)|(BOUNDLESS|CORAL_BRICKS)_API_KEY)$/i.test(key)))
      throw new Error('Inherited a session or provider key');
  `;
  fs.writeFileSync(agentFarm,checkEnv+`
    import fs from 'node:fs';
    import path from 'node:path';
    import os from 'node:os';
    if(process.argv[2]==='snapshot'){
      fs.writeFileSync('creation.json',JSON.stringify(process.argv.slice(2)),{flag:'wx'});
      fs.mkdirSync(path.join(process.argv.at(-1),'resolved'));
      console.log(path.join(process.argv.at(-1),'resolved'));
      process.exit(0);
    }
    fs.accessSync(process.argv[process.argv.indexOf('--snapshot')+1]);
    const {XDG_DATA_HOME:data,LOCALAPPDATA:local}=process.env;
    console.error(JSON.stringify({args:process.argv.slice(1),home:os.homedir(),data,local}));
    fs.writeFileSync(path.join(data,'opencode.db'),'private',{flag:'wx'});
    console.log('Provider ready');
    const emit=event=>console.log(JSON.stringify(event));
    if(process.argv.includes('boundless/deepseek/flash') && !process.argv.includes('900')){
      emit({type:'tool_use',part:{tool:'read',state:{input:{filePath:'src/queue.ts'}}}});
      emit({type:'tool_use',part:{tool:'bash',state:{input:{command:'git log -1'}}}});
      emit({type:'reasoning',part:{text:'private note'}});
      process.exitCode=124;
    }else emit({type:'text',part:{text:'See src/a.ts:4'}});
  `);
  fs.writeFileSync(host,checkEnv+`
    import assert from 'node:assert/strict';
    import {spawnSync} from 'node:child_process';
    assert.equal(process.env.XDG_DATA_HOME,process.cwd());
    const [file,...args]=process.argv.slice(process.argv.indexOf('--')+1);
    process.exitCode=spawnSync(file,args,{stdio:'inherit'}).status??1;
  `);
  fs.writeFileSync(path.join(dir,'tracks.json'),JSON.stringify([track('a'),track('b','coral/flash')]));
  const env={...process.env,XDG_DATA_HOME:dir,SWARM_SECRETS_CLI:host,SWARM_AGENT_FARM_CLI:'missing.mjs',
    AGENT_FARM_PARENT:'stale',AGENT_FARM_SNAPSHOT:'stale',CORAL_BRICKS_API_KEY:'fixture'};
  const start=(...flags)=>spawnSync(process.execPath,[path.join(scripts,'run-swarm.mjs'),
    '--tracks','tracks.json','--out',out,...flags],{cwd:dir,env,encoding:'utf8'});
  const read=name=>fs.readFileSync(path.join(out,name),'utf8');
  const launch=id=>JSON.parse(read('workers/'+id+'.log').split('\n')[0]);
  const result=start('--agent-farm',agentFarm,'--directory','target repo','--max-steps','12');
  assert.equal(result.status,1,result.stderr);
  const {targetDir,tracks:[a,b]}=JSON.parse(result.stdout);
  assert.equal(targetDir,target);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'creation.json'),'utf8')),
    ['snapshot','create','--directory',path.join(out,'_snapshot')]);
  assert.ok(!fs.existsSync(path.join(out,'_snapshot')));
  assert.notEqual(launch('a').home,launch('b').home);
  assert.notEqual(launch('a').data,launch('b').data);
  for(const {args,data,local} of [launch('a'),launch('b')]){
    assert.notEqual(data,dir);
    assert.ok(!fs.existsSync(data),'private data cleaned up after failure and success');
    if(process.platform==='win32')assert.equal(local,data);
    assert.ok(args.includes(agentFarm));
    assert.equal(args[args.indexOf('--snapshot')+1],path.join(out,'_snapshot','resolved'));
    assert.equal(args[args.indexOf('--directory')+1],target);
    assert.match(args.find(a=>a.startsWith('--message=')),/12 focused tool calls.*Exclusion Ledger/);
  }
  assert.match(result.stderr,/\[swarm\] start a \(boundless\/deepseek\/flash\)/);
  assert.match(result.stderr,/\[swarm\] done a status=failed .* citations=0 shallow=true/);
  assert.deepEqual([a.status,a.exitCode,a.partialTrace,a.attempts],['failed',124,true,1]);
  assert.equal(a.rawTrace,'workers/a.ndjson');
  assert.match(read(a.rawTrace),/private note/);
  assert.match(read('workers/a.md'),/^# Partial trace \(status: failed, exitCode: 124\).*src\/queue.ts.*git log -1/s);
  assert.doesNotMatch(read('workers/a.md'),/private note/);
  assert.equal(b.status,'ok');
  assert.equal(read('workers/b.md'),'See src/a.ts:4');
  assert.match(read('workers/b.log'),/Provider ready/);
  assert.ok(!fs.existsSync(path.join(out,'workers/b.ndjson')));
  assert.deepEqual(fs.readdirSync(target),[]);

  env.SWARM_AGENT_FARM_CLI=agentFarm;
  fs.mkdirSync(path.join(dir,'pinned'));
  const retry=start('--retry-failed','--snapshot','pinned','--idle-timeout','900','--keep-traces');
  assert.equal(retry.status,0,retry.stderr);
  assert.ok(fs.existsSync(path.join(dir,'pinned')));
  assert.doesNotMatch(retry.stderr,/start b /);
  const manifest=JSON.parse(read('manifest.json'));
  assert.deepEqual(manifest,JSON.parse(retry.stdout));
  const [fixed,skipped]=manifest.tracks;
  assert.deepEqual(skipped,b);
  assert.deepEqual([fixed.attempts,fixed.status,fixed.partialTrace],[2,'ok',undefined]);
  assert.match(read(fixed.rawTrace),/See src/);
  assert.equal(read('workers/a.md'),'See src/a.ts:4');
  const {args}=launch('a');
  assert.ok(args.includes(agentFarm));
  assert.equal(args[args.indexOf('--directory')+1],target);
  assert.equal(args[args.indexOf('--snapshot')+1],path.join(dir,'pinned'));
  assert.equal(args[args.indexOf('--idle-timeout')+1],'900');
  assert.deepEqual(JSON.parse(start('--retry-failed').stdout),manifest);
});

test('a truncated event keeps the trace and changed assignments cannot reuse earlier reports',async t=>{
  const dir=scratch(t),out=path.join(dir,'results'),host=path.join(dir,'host.mjs');
  fs.writeFileSync(host,`console.log(JSON.stringify({type:'text',part:{text:'First chunk'}}));process.stdout.write('{"type":"error"');`);
  fs.writeFileSync(path.join(dir,'tracks.json'),JSON.stringify([track('a')]));
  const result=spawnSync(process.execPath,[path.join(scripts,'run-swarm.mjs'),'--tracks','tracks.json','--out',out,
    '--agent-farm','unused.mjs','--no-snapshot'],{cwd:dir,encoding:'utf8',env:{...process.env,SWARM_SECRETS_CLI:host}});
  assert.equal(result.status,1,result.stderr);
  const [record]=JSON.parse(result.stdout).tracks;
  assert.equal(record.status,'failed');
  assert.equal(fs.readFileSync(path.join(out,'workers/a.md'),'utf8'),'First chunk');
  assert.match(fs.readFileSync(path.join(out,record.rawTrace),'utf8'),/\{"type":"error"$/);
  await assert.rejects(runSwarm({out,tracks:[{...track('a'),prompt:'New question'}],retryFailed:true}),/original tracks/);
});

test('the decision page sorts by lens then id and treats all evidence as text',t=>{
  const dir=scratch(t),payload='<script>alert("test")</script>\u2014';
  const row={provider:'boundless',durationSec:42,citationCount:1,shallowWarning:true,status:'ok'};
  const tracks=[{...row,id:'z',lens:'A',model:'boundless/flash'},{...row,id:'a',lens:payload+' Z'},
    {...row,id:'b',lens:'A',model:'boundless/flash',status:'failed',attempts:2,partialTrace:true,reasoningCapHit:true,citationCount:0}];
  fs.mkdirSync(path.join(dir,'workers'));
  fs.writeFileSync(path.join(dir,'workers/z.md'),'Worker '+payload);
  fs.writeFileSync(path.join(dir,'synthesis.json'),'\uFEFF'+JSON.stringify({summary:'Result '+payload,dissent:'Still disputed',spike:'12 ms'}));
  function render(rows){
    fs.writeFileSync(path.join(dir,'manifest.json'),'\uFEFF'+JSON.stringify({targetDir:'repo '+payload,tracks:rows}));
    const result=spawnSync(process.execPath,[path.join(scripts,'render-swarm.mjs'),'manifest.json','--synthesis','synthesis.json'],{cwd:dir,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    return result.stdout;
  }
  const html=render(tracks);
  assert.equal(render(tracks.reverse()),html);
  assert.doesNotMatch(html,/<script\b|\u2014/i);
  for(const text of ['Result &lt;script&gt;','Worker &lt;script&gt;','Still disputed','12 ms','Shallow run'])assert.ok(html.includes(text));
  assert.match(html,/<h3>a .*<h3>b .*<h3>z /s);
  assert.match(html,/repo &lt;script&gt;/);
  assert.match(html,/boundless\/flash.*1 of 2 completed · 1 citation/);
  assert.match(html,/<h3>b .*Failed.*Reasoning cap hit.*Partial trace.*2 attempts · 42.0 s · 0 citations/s);
});

test('research-swarm compiles as a standalone Neon lead with a GLM proof gate',t=>{
  const {nodes}=resolveProfile(root,'research-swarm',undefined,{agentOnly:true});
  const lead=nodes.main;
  assert.deepEqual([lead.harness,lead.model,lead.reasoning_effort],['agy','gemini-4-neon-xhigh','xhigh']);
  assert.deepEqual(lead.skills.sort(),['cold-read','deepseek-swarm','page','research-and-product-design']);
  assert.deepEqual(Object.keys(lead.children).sort(),['cold-reader','copy-editor','prior-art-harvester','proof-auditor']);
  assert.equal(nodes[lead.children['proof-auditor']].model,'boundless/z-ai/glm-5.3');
  verify(build(root,'research-swarm',scratch(t)));
});
