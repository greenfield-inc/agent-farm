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
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swarm-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('both queues fill their slots and drain after a worker throws',async t=>{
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
  await runSwarm({out,tracks:tracks.reverse(),runner});
  assert.deepEqual(peak,{boundless:4,coral:1});
  const results=JSON.parse(fs.readFileSync(path.join(out,'manifest.json'),'utf8')).tracks;
  assert.equal(results.filter(r=>r.status==='ok').length,24);
  assert.deepEqual(results.filter(r=>r.status==='failed').map(r=>r.id),['c0']);
  assert.equal(results[0].id,'b0');
  assert.match(fs.readFileSync(path.join(out,'workers/c0.log'),'utf8'),/offline/);
  assert.equal(fs.readFileSync(path.join(out,'workers/c4.md'),'utf8'),'Source: https://example.org/c4');
});

test('dry runs route by model, preview smaller pools and reject unsafe batches before launch',async t=>{
  const out=path.join(scratch(t),'unused'),a=track('a'),b=track('b','coral/flash');
  assert.deepEqual(classifyTrack(a),{provider:'boundless',project:'boundless',secret:'BOUNDLESS_API_KEY'});
  assert.deepEqual(classifyTrack(b),{provider:'coral',project:'coral-bricks',secret:'CORAL_BRICKS_API_KEY'});
  const options={out,tracks:[b,a,track('c')],dryRun:true,maxBoundless:1,runner:()=>assert.fail('unexpected launch')};
  const {waves}=await runSwarm(options);
  assert.deepEqual(waves.map(w=>w.map(t=>t.id)),[['a','b'],['c']]);
  for(const limits of [{maxBoundless:5},{maxCoral:2},{maxBoundless:0},{maxCoral:0.5}])
    await assert.rejects(runSwarm({...options,...limits}));
  for(const id of ['../out','..\\a','a/b','C:foo','nul','a.md','a\n','a & echo'])
    assert.throws(()=>validateManifest([track(id)]),/Invalid track id/);
  assert.throws(()=>validateManifest([a,a]),/Duplicate/);
  assert.throws(()=>validateManifest([track('a','unknown/flash')]),/model/);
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
  assert.ok(args.some(arg=>arg.startsWith('--message=') && arg.endsWith(prompt)));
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
  const result=spawnSync(process.execPath,[path.join(scripts,'run-swarm.mjs'),'--tracks','tracks.json','--out',out],{cwd:dir,env,encoding:'utf8'});
  assert.equal(result.status,1,result.stderr);
  const args=JSON.parse(fs.readFileSync(path.join(out,'workers/x.log'),'utf8'));
  assert.deepEqual(args.slice(0,7),['secrets','exec','--project','coral-bricks','--only','CORAL_BRICKS_API_KEY','--']);
  assert.equal(fs.readFileSync(path.join(out,'workers/x.md'),'utf8'),'One report');
  const [ok,partial]=JSON.parse(result.stdout).tracks;
  assert.deepEqual([ok.status,ok.citationCount],['ok',0]);
  assert.deepEqual([partial.status,partial.exitCode],['failed',0]);
  assert.equal(fs.readFileSync(path.join(out,'workers/y.md'),'utf8'),'One report');
});

test('the decision page sorts by lens then id and treats all evidence as text',t=>{
  const dir=scratch(t),payload='<script>alert("test")</script>\u2014';
  const row={provider:'boundless',durationSec:42,citationCount:1,shallowWarning:true,status:'ok'};
  const tracks=[{...row,id:'z',lens:'A'},{...row,id:'a',lens:payload+' Z'},{...row,id:'b',lens:'A'}];
  fs.mkdirSync(path.join(dir,'workers'));
  fs.writeFileSync(path.join(dir,'workers/z.md'),'Worker '+payload);
  fs.writeFileSync(path.join(dir,'synthesis.json'),JSON.stringify({summary:'Result '+payload,dissent:'Still disputed',spike:'12 ms'}));
  function render(rows){
    fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({tracks:rows}));
    const result=spawnSync(process.execPath,[path.join(scripts,'render-swarm.mjs'),'manifest.json','--synthesis','synthesis.json'],{cwd:dir,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    return result.stdout;
  }
  const html=render(tracks);
  assert.equal(render(tracks.reverse()),html);
  assert.doesNotMatch(html,/<script\b|\u2014/i);
  for(const text of ['Result &lt;script&gt;','Worker &lt;script&gt;','Still disputed','12 ms','Shallow run'])assert.ok(html.includes(text));
  assert.match(html,/<h3>a .*<h3>b .*<h3>z /s);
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
