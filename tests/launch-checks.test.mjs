import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parse} from 'smol-toml';
import {installPlugin} from '../dist/plugins.js';
import {build} from '../dist/compiler.js';
import {checkDisk,command} from '../dist/runtime.js';
import {applyOverlay,resolveWorkspace} from '../dist/workspaces.js';
import {writeHarness} from './harness.mjs';

function scratch(t){
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'af-check-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

const cli=fileURLToPath(new URL('../dist/cli.js',import.meta.url));
function reviewer(home,variant,...flags){
  const root=path.join(home,'config');
  if(!fs.existsSync(root))installPlugin(path.resolve('plugins/greenfield'),root);
  const options={cwd:home,encoding:'utf8',env:{...process.env,HOME:home,USERPROFILE:home,AGENT_FARM_CONFIG_ROOT:root,AGENT_FARM_TELEMETRY:'off',AGENT_FARM_SIGNIN_CHECK:'off'}};
  const result=spawnSync(process.execPath,[cli,'run','greenfield/reviewer:'+variant,'--config-root',root,'--print-launch',...flags],options);
  assert.equal(result.status,0,result.stderr);
  return {...JSON.parse(result.stdout),options};
}

test('Claude reviewer keeps its Codex process explorer until a model override selects Claude',t=>{
  const home=scratch(t);
  const run=(...flags)=>{
    const {argv,bundle,options}=reviewer(home,'claude',...flags);
    const result=spawnSync(process.execPath,[path.join(bundle,'main','dispatch','codebase-explorer'),'--print-launch'],options);
    assert.equal(result.status,0,result.stderr);
    const child=JSON.parse(result.stdout);
    return [argv[argv.indexOf('--model')+1],argv[argv.indexOf('--effort')+1],child.argv[0],child.launch.model.name,child.launch.model.reasoning];
  };
  assert.deepEqual(run('--reasoning','high'),['claude-opus-5-6','high','codex','gpt-6.3-astra','high']);
  assert.deepEqual(run('--model','alternate'),['alternate','medium','claude','alternate','medium']);
  assert.deepEqual(run(),['claude-opus-5-6','medium','codex','gpt-6.3-astra','medium']);
});

test('workspace reviewer settings reach Codex native TOML and a flag wins per field',t=>{
  const home=scratch(t);
  installPlugin(path.resolve('plugins/greenfield'),path.join(home,'config'));
  fs.writeFileSync(path.join(home,'config/workspace.yaml'),'models:\n  greenfield/reviewer:codex: {name: chosen, reasoning: low}\n');
  for(const [flags,effort] of [[['--reasoning','high'],'high'],[[],'low']]){
    const {argv,launch}=reviewer(home,'codex',...flags);
    assert.deepEqual([launch.model.name,launch.model.reasoning],['chosen',effort]);
    const file=argv.find(arg=>arg.startsWith('agents.codebase-explorer.config_file='));
    const child=parse(fs.readFileSync(JSON.parse(file.slice(file.indexOf('=')+1)),'utf8'));
    assert.deepEqual([child.model,child.model_reasoning_effort],['chosen',effort]);
  }
});

test('personal overlay updates only the requested reviewer field, including the default variant',t=>{
  const home=scratch(t);
  fs.writeFileSync(path.join(home,'workspace.yaml'),'models:\n  greenfield/reviewer:claude: {name: preferred, reasoning: low}\n');
  const workspace=resolveWorkspace(home,{directory:home});
  const overlay=applyOverlay(workspace,'models:\n  greenfield/reviewer:claude: {reasoning: high}\n','overlay.yaml',{});
  const bundle=build('plugins/greenfield','reviewer',home,{...workspace,...overlay});
  const child=command(bundle,'main/children/codebase-explorer',{home,prepare:false});
  assert.deepEqual([child.launch.model.name,child.launch.model.reasoning],['preferred','high']);
});

test('disk thresholds use available bytes on the target volume',t=>{
  const dir=scratch(t);
  let blocks=2000n;
  t.mock.method(fs,'statfsSync',volume=>{
    assert.equal(volume,dir);
    return {bavail:blocks,bsize:1000000n};
  });
  const warnings=t.mock.method(console,'error',()=>{});
  checkDisk(dir);
  assert.equal(warnings.mock.callCount(),0);
  blocks=500n;
  checkDisk(dir);
  assert.match(warnings.mock.calls[0].arguments[0],/500000000 bytes free/);
  blocks=289n;
  assert.throws(()=>checkDisk(dir),/289000000 bytes free.*--directory/);
});

for(const harness of ['claude','codex'])test(harness+' sign-in gates real launches and doctor reports the remedy',t=>{
  const home=scratch(t),root=path.join(home,'.config','agent-farm');
  fs.mkdirSync(path.join(root,'agents'),{recursive:true});
  fs.writeFileSync(path.join(root,'agents','worker.yaml'),'harness: '+harness+'\nmodel: test\n');
  writeHarness(home,harness,`
    const args=process.argv.slice(2);
    if(args.includes('status')){
      if(process.env.SIGNED==='unknown'){ console.error('status unavailable'); process.exit(2); }
      const ok=process.env.SIGNED==='yes';
      if(args[0]==='auth') console.log(JSON.stringify({loggedIn:ok}));
      else console.error(ok?'Logged in':'Not logged in');
      process.exit(ok?0:1);
    }
    console.log('worker started');
  `);
  const env={HOME:home,USERPROFILE:home,PATH:home,SystemRoot:process.env.SystemRoot,AGENT_FARM_TELEMETRY:'off'};
  const run=(...args)=>spawnSync(process.execPath,[cli,...args],{env,cwd:home,encoding:'utf8'});
  const worker=['run','worker','--config-root',root];
  const login=harness==='claude'?'claude auth login':'codex login';
  assert.ok(run('doctor').stdout.includes(login));
  const blocked=run(...worker,'--exec');
  assert.equal(blocked.status,1,blocked.stderr);
  assert.ok(blocked.stderr.includes(login),blocked.stderr);
  assert.equal(blocked.stdout,'');
  for(const flag of ['--print-launch','--explain']){
    const result=run(...worker,flag);
    assert.equal(result.status,0,result.stderr);
    assert.equal(JSON.parse(result.stdout).launch.model.name,'test');
  }
  if(harness==='codex'){
    const project=path.join(home,'project');
    fs.mkdirSync(path.join(project,'.codex'),{recursive:true});
    fs.writeFileSync(path.join(project,'.codex/config.toml'),'model_provider = "private"');
    assert.match(run(...worker,'--directory',project,'--exec').stdout,/worker started/);
    fs.writeFileSync(path.join(project,'.codex/config.toml'),'model_provider = "openai"');
    assert.match(run(...worker,'--directory',project,'--exec').stderr,/codex login/);
  }
  env.SIGNED='yes';
  assert.match(run('doctor').stdout,/signed in/);
  assert.match(run(...worker,'--exec').stdout,/worker started/);
  env.SIGNED='unknown';
  assert.match(run(...worker,'--exec').stdout,/worker started/);
  delete env.SIGNED;
  const key=harness==='claude'?'ANTHROPIC_API_KEY':'OPENAI_API_KEY';
  env[key]='fixture';
  assert.match(run(...worker,'--exec').stdout,/worker started/);
  delete env[key];
  fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({provider:{name:'custom',api_key_env:'CUSTOM_TOKEN',base_url:'https://provider.invalid'}}));
  env.CUSTOM_TOKEN='fixture';
  assert.match(run(...worker,'--exec').stdout,/worker started/);
});
