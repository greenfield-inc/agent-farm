import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const script=fileURLToPath(new URL('../plugins/greenfield/skills/deepseek-swarm/scripts/run-tournament.mjs',import.meta.url));

function fixture(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'bracket-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const repo=path.join(root,'source repo'),out=path.join(root,'out');
  const runner=path.join(root,'mock runner.mjs');
  fs.mkdirSync(repo);
  const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8'});
  git('init','-q');
  fs.writeFileSync(path.join(repo,'setup.mjs'),`
    import assert from 'node:assert/strict';
    import {execFileSync} from 'node:child_process';
    import fs from 'node:fs';
    assert.equal(execFileSync('git',['config','--local','--bool','core.longpaths'],{encoding:'utf8'}).trim(),'true');
    fs.mkdirSync('node_modules');
    fs.writeFileSync('node_modules/ready',fs.existsSync('answer')?'patched':'worker');
  `);
  fs.writeFileSync(path.join(repo,'verify.mjs'),`
    import fs from 'node:fs';
    import path from 'node:path';
    const id=fs.readFileSync('answer','utf8');
    if(process.env.NEEDS_SETUP && fs.readFileSync('node_modules/ready','utf8')!=='patched')process.exit(3);
    const match=path.basename(path.dirname(process.cwd()));
    fs.writeFileSync('tested',id,{flag:'wx'});
    console.log(match+' tested '+id);
    const fail=process.env.FAIL;
    if(fail==='all' || fail===match || fail?.includes(id))process.exitCode=7;
  `);
  git('add','verify.mjs','setup.mjs');
  git('-c','user.name=Test','-c','user.email=test@example.org','commit','-qm','base');
  fs.writeFileSync(path.join(repo,'answer'),'private untracked work');
  fs.writeFileSync(runner,`
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import path from 'node:path';
    const arg=name=>process.argv[process.argv.indexOf(name)+1];
    const dir=arg('--directory'),id=path.basename(dir);
    assert.equal(process.cwd(),dir);
    assert.equal(arg('--idle-timeout'),'60');
    assert.ok(process.argv.includes('--isolated-db'));
    assert.ok(!process.argv.includes('--read-only-permissions'));
    if(process.argv.includes('greenfield/fix-mechanic')){
      if(process.env.NEEDS_SETUP)assert.equal(fs.readFileSync('node_modules/ready','utf8'),'worker');
      for(const folder of ['.agent-farm/generated','.agent-farm/snapshots']){
        fs.mkdirSync(folder,{recursive:true});
        fs.writeFileSync(folder+'/local','private launch files');
      }
      fs.writeFileSync('answer',id,{flag:'wx'});
      console.log('Implemented '+id);
    }else{
      const pair=fs.readdirSync(dir).filter(name=>/^C[1-4]$/.test(name));
      for(const candidate of pair){
        assert.equal(fs.readFileSync(candidate+'/tested','utf8'),candidate);
        assert.match(fs.readFileSync(id+'-'+candidate+'.log','utf8'),new RegExp('tested '+candidate));
      }
      const winner=process.env.PICK || (id==='S1'?'C2':'C3');
      if(process.env.REPLACE && id==='F')fs.writeFileSync(process.env.REPLACE,'unverified');
      console.log(JSON.stringify({winner,reason:pair.join(' vs '),verifiedChecks:['node verify.mjs'],status:process.env.VERDICT,prompt:process.argv.find(value=>value.startsWith('--message='))}));
    }
  `);
  function run(env={},...flags){
    const result=spawnSync(process.execPath,[script,'--runner',runner,'--directory',repo,'--out',out,
      '--idle-timeout','60','--task','Write an answer','--verify-cmd','node verify.mjs',...flags],
      {cwd:root,encoding:'utf8',env:{...process.env,...env},timeout:60000});
    assert.ifError(result.error);
    if(fs.existsSync(out))assert.ok(fs.readdirSync(out,{withFileTypes:true}).every(f=>f.isFile()));
    assert.equal(fs.readFileSync(path.join(repo,'answer'),'utf8'),'private untracked work');
    return result;
  }
  return {run,out,git,repo,read:name=>fs.readFileSync(path.join(out,name),'utf8')};
}

test('preview names four strategies and the bracket without launching or creating output',t=>{
  const {run,out}=fixture(t);
  const result=run({},'--dry-run');
  assert.equal(result.status,0,result.stderr);
  const plan=JSON.parse(result.stdout);
  assert.equal(plan.model,'boundless/deepseek/deepseek-v4.1-flash-1214');
  assert.deepEqual(plan.workers.map(w=>w.strategy),['minimal-surgical','structural-root-cause','defensive-edge-first','test-first-repro']);
  assert.deepEqual(plan.semifinals,[['C1','C2'],['C3','C4']]);
  assert.equal(fs.existsSync(out),false);
});

test('judges see freshly tested patches and the winning patch reproduces the final choice',t=>{
  const {run,read,out,repo,git}=fixture(t);
  const result=run({REPLACE:path.join(out,'C3.patch')});
  assert.equal(result.status,0,result.stderr+result.stdout);
  const manifest=JSON.parse(read('tournament-manifest.json'));
  assert.deepEqual(JSON.parse(result.stdout),manifest);
  assert.deepEqual(manifest.matches.map(m=>[m.reason,m.winner]),[['C1 vs C2','C2'],['C3 vs C4','C3'],['C2 vs C3','C3']]);
  assert.deepEqual(manifest.matches[2].verifiedChecks,['node verify.mjs']);
  assert.equal(manifest.winner,'C3');
  assert.match(read('F-C2.log'),/F tested C2/);
  fs.unlinkSync(path.join(repo,'answer'));
  git('apply',path.join(out,'winning.patch'));
  assert.equal(fs.readFileSync(path.join(repo,'answer'),'utf8'),'C3');
});

test('with two passing candidates the judge is sent to the saved logs, not told to rerun the check',t=>{
  const {run,read}=fixture(t);
  const result=run();
  assert.equal(result.status,0,result.stderr+result.stdout);
  for(const [id,logs] of [['S1',['S1-C1.log','S1-C2.log']],['S2',['S2-C3.log','S2-C4.log']],['F',['F-C2.log','F-C3.log']]]){
    const {prompt}=JSON.parse(read(id+'.txt'));
    for(const log of logs)assert.ok(prompt.includes(log),id+' '+log);
    assert.match(prompt,/git diff --cached/);
    assert.match(prompt,/instead of rerunning/);
    assert.doesNotMatch(prompt,/Run node verify\.mjs/);
  }
});

test('candidate and replay clones enable long paths and omit generated files and dependencies',t=>{
  const {run,read}=fixture(t);
  const result=run({NEEDS_SETUP:'1'},'--setup-cmd','node setup.mjs');
  assert.equal(result.status,0,result.stderr+result.stdout);
  assert.deepEqual(JSON.parse(result.stdout).matches.map(m=>m.checks.map(c=>c.exitCode)),[[0,0],[0,0],[0,0]]);
  for(const id of ['C1','C2','C3','C4','winning']){
    assert.doesNotMatch(read(id+'.patch'),/\.agent-farm|node_modules/);
  }
});

test('a sole verified semifinalist wins by bye when both opponents fail',t=>{
  const {run,read}=fixture(t);
  const result=run({FAIL:'C3,C4'});
  assert.equal(result.status,0,result.stderr+result.stdout);
  const {matches,winner}=JSON.parse(read('tournament-manifest.json'));
  assert.equal(winner,'C2');
  assert.equal(matches[1].winner,null);
  assert.equal(matches[2].bye,true);
  assert.equal(read('winning.patch'),read('C2.patch'));
});

test('a semifinal with one passing candidate is a bye that never starts a judge',t=>{
  const {run,read,out}=fixture(t);
  const result=run({FAIL:'C1,C4'});
  assert.equal(result.status,0,result.stderr+result.stdout);
  const {matches,winner}=JSON.parse(result.stdout);
  assert.deepEqual(matches.map(m=>m.checks.map(c=>c.exitCode)),[[7,0],[0,7],[0,0]]);
  assert.deepEqual(matches.slice(0,2).map(m=>[m.bye,m.winner,m.reason,m.verifiedChecks]),[
    [true,'C2','Only C2 passed verification',['node verify.mjs']],
    [true,'C3','Only C3 passed verification',['node verify.mjs']]]);
  for(const id of ['S1','S2'])assert.equal(fs.existsSync(path.join(out,id+'.txt')),false,id);
  assert.ok(fs.existsSync(path.join(out,'F.txt')));
  assert.match(read('S2-C4.log'),/tested C4/);
  assert.equal(winner,'C3');
});

for(const [scenario,env,count] of [
  ['all candidates fail',{FAIL:'all'},2],
  ['the finalists both fail rechecking',{FAIL:'F'},3],
  ['a judge reports a failed check alongside a pick',{VERDICT:'failed'},2],
  ['both judges pick outside their pairs',{PICK:'C9'},2]
])test('no winning patch when '+scenario,t=>{
  const {run,out,read}=fixture(t);
  const result=run(env);
  assert.equal(result.status,1,result.stderr);
  const {winner,matches}=JSON.parse(read('tournament-manifest.json'));
  assert.equal(winner,null);
  assert.equal(matches.length,count);
  assert.ok(matches.some(m=>m.winner===null && m.reason));
  assert.equal(fs.existsSync(path.join(out,'winning.patch')),false);
});
