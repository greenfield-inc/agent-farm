import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {build,resolveProfile} from '../dist/compiler.js';
import {acpLaunch,command,nativeCommand,nativeResume} from '../dist/runtime.js';
import {loginCommand} from '../dist/mcp-auth.js';
import {loadProfile,unloadProfile} from '../dist/user-skills.js';
import {harnessTelemetry} from '../dist/telemetry.js';
import {writeHarness} from './harness.mjs';

const cli=fileURLToPath(new URL('../dist/cli.js',import.meta.url));
const model=harness=>harness==='opencode'?'anthropic/claude-test':'test-model';
function fixture(t,harness){
 const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),`agent-farm-${harness}-`)));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const root=path.join(base,'config'),target=path.join(base,'repo with spaces'),home=path.join(base,'home'),bin=path.join(base,'bin'),record=path.join(base,'record.json');
 for(const directory of [target,home,bin,path.join(root,'agents'),path.join(root,'skills/proof')])fs.mkdirSync(directory,{recursive:true});
 const put=(relative,text)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);return file;};
 put('agents/planner.yaml',`harness: ${harness}\nmodel: {name: ${model(harness)}, reasoning: high}\ninstructions: Profile instructions.\nskills: [proof]\n`);
 put('skills/proof/SKILL.md','---\nname: proof\ndescription: Test proof skill\n---\nPROOF\n');
 put('skills/proof/reference.txt','support');
 const env={...process.env,HOME:home,USERPROFILE:home,AGENT_FARM_CONFIG_ROOT:root,AGENT_FARM_TELEMETRY:'off',AGENT_FARM_SIGNIN_CHECK:'off',PATH:bin+path.delimiter+process.env.PATH,RECORD:record,SECRET_FIXTURE:'do-not-copy'};
 for(const key of ['CODEX_HOME','AGENT_FARM_NATIVE_CODEX_HOME','CLAUDE_CONFIG_DIR','OPENCODE_CONFIG','OPENCODE_CONFIG_CONTENT','OPENCODE_CONFIG_DIR','AGENT_FARM_NATIVE_OPENCODE_CONFIG_HOME','XDG_CONFIG_HOME','XDG_DATA_HOME'])delete env[key];
 const options={configRoot:root,home,env,prepare:false,signIns:false};
 const invoke=(args,profile='planner',input)=>spawnSync(process.execPath,[cli,'run',profile,'--config-root',root,'--directory',target,'--no-workspace',...args],{env,encoding:'utf8',...(input===undefined?{}:{input})});
 return {base,root,target,home,bin,record,env,options,put,invoke};
}

test('agy and opencode profiles parse, validate, inspect, and resolve as named variants',t=>{
 for(const harness of ['agy','opencode']){
  const f=fixture(t,harness);
  f.put('profiles/entry.yaml','agent: planner\n');f.put('profiles/variant.yaml',`variants:\n  ${harness}: {agent: planner}\ndefault: ${harness}\n`);
  const resolved=resolveProfile(f.root,'entry');assert.equal(resolved.nodes.main.harness,harness);assert.equal(resolved.nodes.main.model,model(harness));assert.equal(resolved.nodes.main.reasoning_effort,'high');
  assert.equal(resolveProfile(f.root,`variant:${harness}`).variant,harness);
  const inspection=f.invoke(['--explain'],'entry');assert.equal(inspection.status,0,inspection.stderr);assert.equal(JSON.parse(inspection.stdout).launch.model.name,model(harness));
  const listed=spawnSync(process.execPath,[cli,'profiles','list','--config-root',f.root],{env:f.env,encoding:'utf8'});assert.equal(listed.status,0,listed.stderr);assert.match(listed.stdout,new RegExp(`entry -> planner.*${harness}`));
 }
 const invalid=fixture(t,'opencode');invalid.put('agents/planner.yaml','harness: opencode\nmodel: missing-provider\n');
 assert.throws(()=>resolveProfile(invalid.root,'planner'),/provider\/model/);
 invalid.put('agents/planner.yaml','harness: opencode\nmodel: {name: anthropic/test, speed: fast}\n');assert.throws(()=>resolveProfile(invalid.root,'planner'),/Codex-only/);
 const agy=fixture(t,'agy');agy.put('agents/planner.yaml','harness: agy\nmodel: {name: test, reasoning: minimal}\n');assert.throws(()=>resolveProfile(agy.root,'planner'),/invalid for agy.*none, low, medium, high, xhigh, max/);
});

test('agy compilation bundles prompt and skills; interactive and headless commands use real agy flags',t=>{
 const f=fixture(t,'agy'),bundle=build(f.root,'planner',f.target);
 assert.match(fs.readFileSync(path.join(bundle,'main/prompt.md'),'utf8'),/Profile instructions/);
 assert.equal(fs.readFileSync(path.join(bundle,'main/skills/proof/reference.txt'),'utf8'),'support');
 const interactive=command(bundle,'main',f.options);
  assert.equal(interactive.cwd,f.target);assert.equal(interactive.argv[0],'agy');
  for(const [flag,value] of [['--dangerously-skip-permissions',undefined],['--model','test-model'],['--effort','high']]){
   assert.ok(interactive.argv.includes(flag),flag);if(value)assert.equal(interactive.argv[interactive.argv.indexOf(flag)+1],value);
  }
  const interactivePrompt=interactive.argv.find(arg=>arg.startsWith('--prompt-interactive='));
  assert.ok(interactivePrompt);assert.match(interactivePrompt,/Selected skill files/);assert.match(interactivePrompt,/LAUNCH CONTEXT\nheadless: false/);assert.equal(interactive.argv.includes('--'),false);
  const message='Do $(not-a-command)\nwith "quotes"';
  const headless=command(bundle,'main',{...f.options,headless:true,message,args:[]});
  const print=headless.argv.find(arg=>arg.startsWith('--print='));
  assert.ok(headless.argv.includes('--output-format'));assert.ok(print);
  assert.ok(headless.argv.indexOf('--output-format')<headless.argv.indexOf(print));
  assert.equal(headless.argv[headless.argv.indexOf('--output-format')+1],'json');assert.equal(headless.argv.some(arg=>arg.startsWith('--prompt-interactive')),false);
  assert.ok(print.includes('USER REQUEST\n'+message));assert.match(print,/LAUNCH CONTEXT\nheadless: true/);assert.equal(headless.argv.includes('--'),false);
  const passthrough=command(bundle,'main',{...f.options,headless:true,message,nativeArgs:['--sandbox','--print']});
  for(const [flag,text] of [['--print','My request'],['--prompt','- summarize this']]){
   const {argv}=command(bundle,'main',{...f.options,headless:true,nativeArgs:[flag,text,'--sandbox']});
   assert.equal(argv.includes(text),false);
   assert.ok(argv.at(-2).startsWith(flag+'='+text+'\n\n'));
   assert.match(argv.at(-2),/Profile instructions/);
   assert.equal(argv.at(-1),'--sandbox');
  }
  assert.ok(passthrough.argv.includes('--sandbox'));const attached=passthrough.argv.find(arg=>arg.startsWith('--print='));assert.ok(attached);assert.ok(passthrough.argv.indexOf('--sandbox')<passthrough.argv.indexOf(attached));assert.equal(passthrough.argv.includes('--'),false);
});

test('opencode compilation generates native config and runtime mounts prompt, skills, MCP, model and variant',t=>{
 const f=fixture(t,'opencode');
 f.put('agents/planner.yaml',`harness: opencode\nmodel: {name: ${model('opencode')}, reasoning: high}\ninstructions: Profile instructions.\nskills: [proof]\nargs: {mode: {values: [standard, fast], default: standard}}\nconnections:\n  remote: {type: mcp, url: "https://example.com/mcp", auth: bearer_env, env_var: SECRET_FIXTURE}\n  local: {type: mcp, command: node, args: [server.js], env_vars: [SECRET_FIXTURE]}\n`);
 const bundle=build(f.root,'planner',f.target),compiled=JSON.parse(fs.readFileSync(path.join(bundle,'main/opencode.json'),'utf8'));
 assert.equal(compiled.$schema,'https://opencode.ai/config.json');assert.equal(compiled.model,model('opencode'));assert.equal(compiled.default_agent,'agent-farm');
 assert.equal(compiled.agent['agent-farm'].mode,'primary');assert.match(compiled.agent['agent-farm'].prompt,/Profile instructions/);
 assert.deepEqual(compiled.skills,{paths:[path.join(bundle,'main/skills')]});
 assert.deepEqual(compiled.mcp.orchestra_remote,{type:'remote',url:'https://example.com/mcp',headers:{Authorization:'Bearer {env:SECRET_FIXTURE}'}});
 assert.deepEqual(compiled.mcp.orchestra_local,{type:'local',command:['node','server.js'],environment:{SECRET_FIXTURE:'{env:SECRET_FIXTURE}'}});
 const interactive=command(bundle,'main',f.options),configPath=interactive.env.OPENCODE_CONFIG;
 assert.equal(fs.existsSync(configPath),false,'--explain-style preparation writes no OpenCode config');
 for(const flag of ['--auto','--pure','--model','--agent'])assert.ok(interactive.argv.includes(flag),flag);
 assert.equal(interactive.argv[0],'opencode');assert.equal(interactive.argv.includes('run'),false);
 assert.equal(interactive.argv[interactive.argv.indexOf('--agent')+1],'agent-farm');
 assert.equal(interactive.env.OPENCODE_DISABLE_EXTERNAL_SKILLS,'1');assert.equal(interactive.env.OPENCODE_DISABLE_CLAUDE_CODE_SKILLS,'1');
 assert.equal(interactive.env.XDG_CONFIG_HOME,undefined);assert.equal(interactive.env.AGENT_FARM_NATIVE_OPENCODE_CONFIG_HOME,path.join(f.home,'.config/opencode'));
  const withMessage=command(bundle,'main',{...f.options,message:'Start literally'});assert.deepEqual(withMessage.argv.slice(-2),['--prompt','Start literally']);
  const globalSkills=path.join(f.home,'.config/opencode/skills');
  fs.mkdirSync(path.join(globalSkills,'global-proof'),{recursive:true});fs.writeFileSync(path.join(globalSkills,'global-proof/SKILL.md'),'---\nname: global-proof\ndescription: Global proof\n---\nGLOBAL');
  const prepared=command(bundle,'main',{...f.options,prepare:true,headless:true,message:'Review this',args:['mode=fast']});
  const config=JSON.parse(fs.readFileSync(prepared.env.OPENCODE_CONFIG,'utf8'));
  assert.deepEqual(config.skills.paths,[path.join(bundle,'main/skills'),globalSkills]);
  assert.match(config.agent['agent-farm'].prompt,/LAUNCH CONTEXT\nheadless: true\nmode: fast/);assert.equal(config.agent['agent-farm'].variant,'high');
 assert.ok(prepared.argv.includes('run'));assert.deepEqual(prepared.argv.slice(-2),['--','Review this']);
 assert.equal(prepared.argv[prepared.argv.indexOf('--format')+1],'json');
 const passthrough=command(bundle,'main',{...f.options,headless:true,nativeArgs:['run','--thinking']});
 assert.equal(passthrough.argv.filter(arg=>arg==='run').length,1);assert.ok(passthrough.argv.includes('--thinking'));assert.equal(passthrough.argv.includes('--format'),false);
 assert.equal(JSON.stringify(config).includes('do-not-copy'),false);
 const overridden=command(bundle,'main',{...f.options,reasoning:'max',model:'openai/gpt-test'});assert.equal(overridden.argv[overridden.argv.indexOf('--model')+1],'openai/gpt-test');
 const headless=command(bundle,'main',{...f.options,headless:true,reasoning:'max'});assert.equal(headless.argv[headless.argv.indexOf('--variant')+1],'max');
});

test('five standalone OpenCode jobs keep providers and share neither host identity nor SQLite files',async t=>{
 const f=fixture(t,'opencode'),native=path.join(f.home,'native/opencode');
 fs.mkdirSync(native,{recursive:true});
 fs.writeFileSync(path.join(native,'opencode.json'),JSON.stringify({provider:{custom:{name:'Custom'}}}));
 Object.assign(f.env,{AGENT_FARM_PARENT:'stale',AGENT_FARM_SNAPSHOT:'missing',PANE_PANEL_ID:'caller',AGENT_FARM_SESSION_ID:'caller',
  AGENT_FARM_NATIVE_OPENCODE_CONFIG_HOME:native,XDG_CONFIG_HOME:path.join(f.home,'isolated'),OPENCODE_DB:'shared.db'});
 writeHarness(f.bin,'opencode',`
  const fs=require('node:fs'),db=process.env.OPENCODE_DB;
  fs.writeFileSync(db,'private',{flag:'wx'});
  console.log(JSON.stringify({db,cwd:process.cwd(),auto:process.argv.includes('--auto'),keys:Object.keys(process.env).filter(k=>/^(PANE_|AGENT_FARM_)/i.test(k)),
    provider:JSON.parse(fs.readFileSync(process.env.OPENCODE_CONFIG)).provider}));
 `);
 const git=(...args)=>{const result=spawnSync('git',args,{cwd:f.target,env:f.env,encoding:'utf8'});assert.equal(result.status,0,result.stderr);return result.stdout;};
 git('init','-q');
 const before=git('status','--porcelain');
 const jobs=await Promise.all(Array.from({length:5},async(_,i)=>{
  const {stdout}=await promisify(execFile)(process.execPath,[cli,'run','planner','--config-root',f.root,'--directory',f.target,'--no-workspace','--exec','--isolated-db',...(i===0?['--read-only-permissions']:[]),'--idle-timeout','360','--message','check'],
   {env:{...f.env,AGENT_FARM_TELEMETRY:i===0?'on':'off'},timeout:30000});
  return JSON.parse(stdout);
 }));
 assert.equal(git('status','--porcelain'),before);
 assert.equal(fs.existsSync(path.join(f.target,'.agent-farm')),false);
 assert.equal(new Set(jobs.map(job=>job.db)).size,5);
 assert.deepEqual(jobs.map(job=>job.auto),[false,true,true,true,true]);
 for(const job of jobs){
  assert.equal(job.cwd,f.target);assert.deepEqual(job.keys,[]);
  assert.deepEqual(job.provider,{custom:{name:'Custom'}});
  assert.ok(path.isAbsolute(job.db));assert.ok(!fs.existsSync(path.dirname(job.db)));
 }
 const bundle=build(f.root,'planner',f.target);
 const resume=command(bundle,'main',{...f.options,nativeArgs:['--session','existing']});
 assert.equal(resume.env.OPENCODE_DB,'shared.db');assert.equal(resume.env.PANE_PANEL_ID,'caller');
 assert.match(f.invoke(['--exec','--isolated-db','--parent','explicit']).stderr,/standalone/);
 assert.match(f.invoke(['--exec','--isolated-db','--','run','--attach','http://localhost']).stderr,/without native arguments/);
});

test('OpenCode patrol permissions apply to both the bundle and the effective launch',t=>{
 const f=fixture(t,'opencode');
 f.env.OPENCODE_PERMISSION='{"*":"allow"}';
 const printed=f.invoke(['--print-launch','--read-only-permissions']);
 assert.equal(printed.status,0,printed.stderr);
 const {bundle,env,argv}=JSON.parse(printed.stdout);
 assert.ok(!argv.includes('--auto'));assert.equal(env.OPENCODE_PERMISSION,'{}');
 for(const file of [path.join(bundle,'main/opencode.json'),env.OPENCODE_CONFIG]){
  const {permission}=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(permission.edit,'deny');assert.equal(permission.external_directory,'deny');
  // Exercise the emitted rules on literal inputs. OpenCode parses shell commands separately.
  const match=(rules,value)=>Object.entries(rules).findLast(([pattern])=>{
   // OpenCode 1.19 normalizes separators and lets a trailing " *" match no arguments.
   const parts=pattern.split('*').map(part=>part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
   const source=parts.join('.*').replace(/ \.\*$/,'( .*)?');
   return new RegExp('^'+source+'$',process.platform==='win32'?'si':'s').test(value.replaceAll('\\','/'));
  })?.[1];
  for(const cmd of [
   'git fetch','git fetch origin main','git show HEAD','git status','git status --short','git cat-file blob FETCH_HEAD:src/cli.ts',
   'gh pr view','gh pr diff','gh pr checks','gh issue view',
   "gh pr view 42 -R owner/repo --json title,reviews --jq '.title'",
   'gh pr diff 42 --repo owner/repo --name-only','gh pr diff 42 --patch',
   'gh pr checks 42 -R owner/repo --required --json name,state',
   'gh pr view 42 -R owner/hello-world','gh pr checks 42 --watch',
   "gh issue view 7 --repo owner/repo --json title --template '{{.title}}'"
  ])
   assert.equal(match(permission.bash,cmd),'allow',cmd);
  for(const cmd of [
   'node app.js','npm start','npx playwright test','playwright test','touch file','git push origin main',
   'printenv SECRET','git show HEAD:API_KEY','git show --output=file','git status > out','runpane report',
   'gh pr merge 2','gh pr create','gh pr edit 2','gh pr close 2','gh pr review 2 --approve','gh pr comment 2 -b ok',
   'gh issue create','gh issue edit 7','gh issue close 7','gh api repos/owner/repo','gh pr view-other 1',
   'gh pr view 1 --web','gh pr diff -w 1','gh pr checks 1 --web=true','gh issue view 7 -cw',
   'gh pr view 1 --"web"','gh issue view 7 -\\w',"gh pr checks 1 '-w'",'gh pr diff 1 --allow-escape-sequences',
   'gh pr view {1,-w}','gh issue view 7 -{w..w}',
   'gh pr diff 1 --output=out.patch','gh pr diff 1 > out.patch','gh pr checks 1 >> log','gh issue view 7 < file',
   'gh pr view 1 && rm -rf x','gh pr diff 1 | sh','gh pr checks 1 || touch x','gh issue view 7; touch x',
   'gh pr view 1\ntouch x','gh pr view $(touch x)','gh pr checks `touch x`','gh pr diff 1 --exclude .env'
  ])
   assert.equal(match(permission.bash,cmd),'deny',cmd);
  assert.equal(match(permission.read,'README.md'),'allow');assert.equal(match(permission.read,'.env.local'),'deny');
 }
});

test('idle timeout restarts on both streams and preserves partial output on exit 124',t=>{
 const f=fixture(t,'opencode');
 writeHarness(f.bin,'opencode',`
  setTimeout(()=>process.stdout.write('first'),100);
  setTimeout(()=>process.stderr.write('progress'),250);
  setTimeout(()=>{require('node:fs').writeFileSync(process.env.RECORD,String(Date.now()));process.stdout.write(' last');},400);
  setTimeout(()=>process.exit(9),5000);
 `);
 const result=f.invoke(['--exec','--idle-timeout','0.3','--message','check']);
 assert.equal(result.status,124,result.stderr);
 const elapsed=Date.now()-Number(fs.readFileSync(f.record,'utf8'));
 assert.ok(elapsed>=280 && elapsed<3500,`stopped ${elapsed}ms after last output`);
 assert.equal(result.stdout,'first last');
 const [progress,note]=result.stderr.trim().split(/\r?\n/).slice(-2);
 assert.equal(progress,'progress');
 assert.deepEqual(JSON.parse(note),{event:'stall',idleSeconds:0.3,exitCode:124});
});

test('fake agy and opencode executables receive literal Windows/POSIX argv, cwd, and prepared env',t=>{
 for(const harness of ['agy','opencode']){
  const f=fixture(t,harness);
  writeHarness(f.bin,harness,`const fs=require('node:fs');fs.writeFileSync(process.env.RECORD,JSON.stringify({args:process.argv.slice(2),cwd:process.cwd(),config:process.env.OPENCODE_CONFIG??null}));process.exit(7);\n`);
  const result=f.invoke(['--exec','--message','literal $(value)']);assert.equal(result.status,7,result.stderr);
  const launched=JSON.parse(fs.readFileSync(f.record,'utf8'));assert.equal(launched.cwd,f.target);assert.ok(launched.args.some(arg=>String(arg).includes('literal $(value)')));
  if(harness==='opencode')assert.equal(JSON.parse(fs.readFileSync(launched.config,'utf8')).default_agent,'agent-farm');
 }
});

test('OpenCode --exec without --message passes stdin through to opencode run',t=>{
  const f=fixture(t,'opencode');
  writeHarness(f.bin,'opencode',`let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',()=>{require('node:fs').writeFileSync(process.env.RECORD,JSON.stringify({args:process.argv.slice(2),input}));});`);
  const result=f.invoke(['--exec'],'planner','prompt from stdin');
  assert.equal(result.status,0,result.stderr);
  const launched=JSON.parse(fs.readFileSync(f.record,'utf8'));
  assert.equal(launched.input,'prompt from stdin');assert.ok(launched.args.includes('run'));assert.equal(launched.args.includes('--'),false);
});

test('OpenCode launch and login keep native runtime files but isolate user, project and inherited MCP sources',t=>{
  const f=fixture(t,'opencode'),xdg=path.join(f.home,'xdg'),native=path.join(xdg,'opencode');
  fs.mkdirSync(path.join(native,'node_modules'),{recursive:true});
  fs.writeFileSync(path.join(native,'service.json'),'{}');
  fs.writeFileSync(path.join(native,'opencode.json'),JSON.stringify({provider:{custom:{name:'Custom'}}}));
  const poison=JSON.stringify({mcp:{leaked:{type:'local',command:['bad']}}});
  const dot=path.join(f.home,'.opencode'),file=path.join(dot,'opencode.json');
  fs.mkdirSync(dot);fs.writeFileSync(file,poison);fs.writeFileSync(path.join(f.target,'opencode.json'),poison);
  const env={...f.env,PWD:f.base,XDG_CONFIG_HOME:xdg,OPENCODE_CONFIG:file,OPENCODE_CONFIG_DIR:dot,OPENCODE_CONFIG_CONTENT:poison};
  const bundle=build(f.root,'planner',f.target);
  f.put('workspace.yaml','connections:\n  remote: {type: mcp, url: "https://example.com/mcp", auth: native}\n');
  for(const userConfig of [false,true]){
    if(userConfig)fs.writeFileSync(path.join(native,'opencode.jsonc'),poison);
    const launch=command(bundle,'main',{...f.options,env,prepare:true});
    const login=loginCommand(f.root,f.target,'remote','opencode',{home:f.home,env});
    for(const child of [launch,login]){
      const e=child.env;
      assert.equal(e.PWD,f.target);assert.equal(e.AGENT_FARM_NATIVE_OPENCODE_CONFIG_HOME,native);
      if(userConfig)assert.equal(fs.existsSync(path.join(e.XDG_CONFIG_HOME,'opencode/opencode.jsonc')),false);
      else assert.equal(e.XDG_CONFIG_HOME,xdg);
      assert.equal(e.OPENCODE_DISABLE_PROJECT_CONFIG,'1');assert.equal(e.OPENCODE_CONFIG_CONTENT,'{}');
      assert.equal(fs.existsSync(path.join(e.OPENCODE_CONFIG_DIR,'opencode.json')),false);
      assert.equal(fs.existsSync(path.join(e.OPENCODE_TEST_HOME,'.opencode/opencode.json')),false);
      const config=JSON.parse(fs.readFileSync(e.OPENCODE_CONFIG,'utf8'));
      assert.deepEqual(Object.keys(config.mcp??{}),child===login?['orchestra_remote']:[]);
    }
  }
});

test('unsupported new-harness features fail explicitly instead of falling into Codex behavior',t=>{
 for(const harness of ['agy','opencode']){
  const f=fixture(t,harness);
  const bin=path.join(f.base,'acp-bin');fs.mkdirSync(bin,{recursive:true});writeHarness(bin,harness,'process.exit(0);\n');
  const acp=acpLaunch(build(f.root,'planner',f.target),'main',{...f.options,env:{...f.env,PATH:bin}});
  assert.equal(acp.harness,harness);
  assert.deepEqual(acp.adapter,{bin:harness,native:true});
  f.put('agents/helper.yaml',`harness: ${harness}\nmodel: ${model(harness)}\n`);
  f.put('agents/native.yaml',`harness: ${harness}\nmodel: ${model(harness)}\nsubagents: {helper: {agent: helper, mode: native}}\n`);
  assert.throws(()=>build(f.root,'native',f.target),/Native children.*process/);
  f.put('settings.json',JSON.stringify({provider:{name:'gateway',base_url:'https://gateway.example',api_key_env:'SECRET_FIXTURE'}}));
  assert.throws(()=>command(build(f.root,'planner',f.target),'main',f.options),/provider.*claude.*codex|provider.*not supported/i);
 }
 const agy=fixture(t,'agy');agy.put('workspace.yaml','connections:\n  remote: {type: mcp, url: "https://example.com/mcp", auth: none}\n');
 assert.throws(()=>command(build(agy.root,'planner',agy.target),'main',agy.options),/agy.*MCP.*not supported|agy.*connections.*not supported/i);
 const opencode=fixture(t,'opencode');assert.throws(()=>command(build(opencode.root,'planner',opencode.target),'main',{...opencode.options,mcp:'inherit'}),/inherit-mcp.*opencode.*not supported|opencode.*inherit-mcp.*not supported/i);
});

test('OpenCode OAuth uses its real mcp auth command; agy login and global skills fail cleanly',t=>{
 const f=fixture(t,'opencode');
 f.put('workspace.yaml','connections:\n  remote: {type: mcp, url: "https://example.com/mcp", auth: native}\n');
 const login=loginCommand(f.root,f.target,'remote','opencode',{home:f.home,env:f.env});
  assert.deepEqual(login.argv,['opencode','--pure','mcp','auth','orchestra_remote']);assert.equal(login.cwd,f.target);
  const config=JSON.parse(fs.readFileSync(login.env.OPENCODE_CONFIG,'utf8'));assert.equal(config.mcp.orchestra_remote.type,'remote');assert.equal(config.mcp.orchestra_remote.url,'https://example.com/mcp');
  assert.equal(login.env.XDG_CONFIG_HOME,undefined);
 assert.throws(()=>loginCommand(f.root,f.target,'remote','agy',{home:f.home,env:f.env}),/agy.*OAuth.*not supported|agy.*no.*OAuth/i);
 const destination=path.join(f.home,'.config/opencode/skills/proof');assert.equal(fs.existsSync(destination),false);
 loadProfile(f.root,'planner',{home:f.home,env:f.env});assert.equal(fs.readFileSync(path.join(destination,'SKILL.md'),'utf8').includes('PROOF'),true);
 unloadProfile('planner',{home:f.home,env:f.env});assert.equal(fs.existsSync(destination),false);
 const agy=fixture(t,'agy');assert.throws(()=>loadProfile(agy.root,'planner',{home:agy.home,env:agy.env}),/agy.*global skills.*not supported|Global skills.*agy/i);
});

test('status global lists OpenCode alongside Claude and Codex',t=>{
  const f=fixture(t,'opencode');
  const result=spawnSync(process.execPath,[cli,'status','global','--config-root',f.root],{env:f.env,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  for(const harness of ['claude','codex','opencode'])assert.match(result.stdout,new RegExp('^'+harness+': \\d+ global skill\\(s\\)$','m'));
});

test('new harnesses have native resume passthrough, explicit Agent Farm resume errors, and no Codex telemetry injection',t=>{
  assert.equal(nativeResume(['--conversation','abc'],'agy'),true);assert.equal(nativeResume(['--session','abc'],'opencode'),true);
  assert.equal(nativeResume(['-c'],'agy'),true);assert.equal(nativeResume(['-c'],'opencode'),true);assert.equal(nativeResume(['-c','model=x'],'opencode'),true);assert.equal(nativeResume(['-c','model=x'],'codex'),false);
  assert.equal(nativeResume(['-r=abc'],'agy'),true);assert.equal(nativeResume(['-s=abc'],'opencode'),true);
 for(const [harness,flag] of [['agy','--conversation'],['opencode','--session']]){
  const f=fixture(t,harness);
  const resumed=f.invoke(['--explain','--resume','native-id']);assert.equal(resumed.status,1);assert.match(resumed.stderr,new RegExp(`--resume.*${harness}|${harness}.*--resume`));
  const passthrough=f.invoke(['--explain','--',flag,'abc']);assert.equal(passthrough.status,0,passthrough.stderr);assert.ok(JSON.parse(passthrough.stdout).argv.includes(flag));
 }
});

test('new harness telemetry keeps the lifecycle environment but adds no Codex CLI settings',()=>{
 const session={traceparent:'00-'+'a'.repeat(32)+'-'+'b'.repeat(16)+'-01',endpoint:'http://127.0.0.1:1234/token'};
 for(const harness of ['agy','opencode']){
  const original=[harness,'--model','model'];const result=harnessTelemetry(harness,[...original],{KEEP:'yes'},session);
  assert.deepEqual(result.argv,original);assert.equal(result.env.KEEP,'yes');assert.equal(result.env.TRACEPARENT,session.traceparent);assert.equal(result.env.CODEX_HOME,undefined);
 }
});

test('OpenCode keeps the SDK and model from a Windows provider config while excluding user plugins and MCP',t=>{
  const f=fixture(t,'opencode'),nativeDir=path.join(f.home,'.config/opencode');
  for(const dir of ['plugins','node_modules'])fs.mkdirSync(path.join(nativeDir,dir),{recursive:true});
  for(const file of ['service.json','package.json','package-lock.json','opencode.json.bak-dec26'])fs.writeFileSync(path.join(nativeDir,file),'{}');
  fs.writeFileSync(path.join(nativeDir,'plugins/status.js'),'throw Error("user plugin loaded")');
  const provider={custom:{name:'Custom',npm:'@ai-sdk/openai-compatible',options:{baseURL:'https://inference.example/v1',apiKey:'{env:SECRET_FIXTURE}'},models:{m:{name:'M'}}}};
  fs.writeFileSync(path.join(nativeDir,'opencode.json'),'\uFEFF'+JSON.stringify({provider,plugin:['unwanted'],mcp:{leaked:{type:'local',command:['bad']}}}));
  const bundle=build(f.root,'planner',f.target);
  for(const env of [f.env,{...f.env,XDG_CONFIG_HOME:'relative'}]){
    const prepared=command(bundle,'main',{...f.options,env,prepare:true,headless:true,model:'custom/m'});
    const config=JSON.parse(fs.readFileSync(prepared.env.OPENCODE_CONFIG,'utf8'));
    assert.equal(config.model,'custom/m');
    assert.deepEqual(config.provider,provider);
    assert.equal(config.mcp,undefined);
    assert.equal(config.plugin,undefined);
    assert.ok(path.isAbsolute(prepared.env.XDG_CONFIG_HOME));
    for(const dir of [path.join(prepared.env.XDG_CONFIG_HOME,'opencode'),prepared.env.OPENCODE_CONFIG_DIR]){
      assert.equal(fs.existsSync(path.join(dir,'plugins/status.js')),false);
      assert.equal(fs.existsSync(path.join(dir,'service.json')),false);
    }
  }
});

test('agy spills large prompts over 16 KiB to a cache file to avoid Windows ENAMETOOLONG',t=>{
  const f=fixture(t,'agy'),longText='A'.repeat(18_000);
  f.put('agents/planner.yaml',`harness: agy\nmodel: {name: ${model('agy')}, reasoning: high}\ninstructions: ${longText}\n`);
  const prepared=command(build(f.root,'planner',f.target),'main',{...f.options,prepare:true,headless:true,message:'Do the thing'});
  const flag=prepared.argv.find(arg=>arg.startsWith('--print='));
  assert.ok(flag);
  assert.ok(flag.length<300,`expected compact file pointer, got ${flag.length} chars`);
  const match=flag.match(/instructions in (.+?) before acting\./);
  assert.ok(match,'expected prompt file path in pointer');
  const saved=fs.readFileSync(match[1],'utf8');
  assert.ok(saved.includes(longText));
  assert.ok(saved.includes('USER REQUEST\nDo the thing'));
});

test('nativeCommand runs a Windows .cmd shim directly when it wraps a native .exe binary instead of Node JS',t=>{
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-win-cmd-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const exePath=path.join(dir,'bin','opencode.exe'),jsPath=path.join(dir,'bin','tool.js');
  fs.mkdirSync(path.dirname(exePath),{recursive:true});
  fs.writeFileSync(exePath,'MZ');
  fs.writeFileSync(jsPath,'console.log(1);');
  const exeCmd=path.join(dir,'opencode.cmd'),jsCmd=path.join(dir,'tool.cmd');
  fs.writeFileSync(exeCmd,'@ECHO off\r\n"%dp0%\\bin\\opencode.exe" %*\r\n',{mode:0o755});
  fs.writeFileSync(jsCmd,'@ECHO off\r\nnode "%dp0%\\bin\\tool.js" %*\r\n',{mode:0o755});
  const env={PATH:dir,PATHEXT:'.CMD;.EXE'};
  const shim=name=>process.platform==='win32'?name:name+'.cmd';
  assert.deepEqual(nativeCommand([shim('opencode'),'run','--model','boundless/moonshotai/kimi-k3.1-pro'],env),[exePath,'run','--model','boundless/moonshotai/kimi-k3.1-pro']);
  assert.deepEqual(nativeCommand([shim('tool'),'--version'],env),[process.execPath,jsPath,'--version']);
  fs.writeFileSync(exeCmd,'@ECHO off\r\n"%~dp0\\bin\\Native Tool.COM"   %*\r\n');
  assert.deepEqual(nativeCommand([shim('opencode'),'two words'],env),[path.join(dir,'bin','Native Tool.COM'),'two words']);
});
