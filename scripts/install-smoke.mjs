// Installs the packed CLI the way a user does (npm i -g) and runs first-use commands
// against fake claude/codex npm packages, so Windows exercises real .cmd shims.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,execSync,spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

const windows=process.platform==='win32';
const root=fileURLToPath(new URL('..',import.meta.url));
const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-install-smoke-')));
process.on('exit',()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:3}));
const prefix=path.join(base,'prefix'),home=path.join(base,'home'),repo=path.join(base,'repo'),fake=path.join(base,'fake-harness'),record=path.join(base,'record.jsonl');
for(const dir of [prefix,home,repo,fake])fs.mkdirSync(dir,{recursive:true});
// Keep temp paths out of the shell command, including on Windows where npm is a .cmd shim.
execSync('npm pack --loglevel=warn',{cwd:root,env:{...process.env,npm_config_pack_destination:base},stdio:'inherit'});
fs.renameSync(path.join(base,fs.readdirSync(base).find(f=>f.endsWith('.tgz'))),path.join(base,'cli.tgz'));
fs.writeFileSync(path.join(fake,'package.json'),JSON.stringify({name:'fake-harness',version:'1.0.0',bin:{claude:'harness.js',codex:'harness.js'}}));
fs.writeFileSync(path.join(fake,'harness.js'),"#!/usr/bin/env node\nrequire('node:fs').appendFileSync(process.env.FAKE_RECORD,JSON.stringify({args:process.argv.slice(2),cwd:process.cwd()})+'\\n');\n");
execSync('npm install --global --prefer-offline --prefix ./prefix ./cli.tgz ./fake-harness',{cwd:base,stdio:'inherit'});

const bin=windows?prefix:path.join(prefix,'bin');
for(const name of ['agent-farm','claude','codex']){
 const installed=path.join(bin,windows?name+'.cmd':name);
 assert.ok(fs.existsSync(installed),`Missing npm executable: ${installed}`);
}
const pathKey=Object.keys(process.env).find(k=>k.toUpperCase()==='PATH')??'PATH';
const env={...process.env,HOME:home,USERPROFILE:home,FAKE_RECORD:record,AGENT_FARM_SIGNIN_CHECK:'off',AGENT_FARM_CONFIG_ROOT:path.join(home,'.config','agent-farm'),[pathKey]:bin+path.delimiter+process.env[pathKey]};
for(const key of ['AGENT_FARM_PARENT','AGENT_FARM_SNAPSHOT','AGENT_FARM_CLI','CODEX_HOME','AGENT_FARM_NATIVE_CODEX_HOME','ORCHESTRA_NATIVE_CODEX_HOME','CLAUDE_CONFIG_DIR'])delete env[key];
execFileSync('git',['init','-q'],{cwd:repo});
const cli=path.join(prefix,windows?'':'lib','node_modules','@greenfieldco','agent-farm','dist','cli.js');
// The npm bin shim must start the CLI; later calls skip cmd.exe so arguments keep their spaces.
const shim=spawnSync('agent-farm --help',{cwd:repo,env,encoding:'utf8',shell:true});
assert.equal(shim.status,0,shim.stderr);
const agentFarm=(...args)=>{
 const result=spawnSync(process.execPath,[cli,...args],{cwd:repo,env,encoding:'utf8'});
 assert.equal(result.status,0,`agent-farm ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
 return result.stdout;
};
const launches=()=>fs.existsSync(record)?fs.readFileSync(record,'utf8').trim().split('\n').map(line=>JSON.parse(line)):[];

assert.match(agentFarm('doctor'),/claude\s.*found/);
agentFarm('plugin','install');
// greenfield's four profiles; its other roles, such as implementer and reviewer, are agents and run by name below.
assert.deepEqual(agentFarm('profiles','list').trim().split('\n').map(line=>line.split(' ')[0]),['greenfield/autonomous','greenfield/business','greenfield/orchestrator','greenfield/seo']);
for(const [profile,flag] of [['greenfield/implementer:claude','--append-system-prompt'],['greenfield/implementer:codex','developer_instructions']]){
 const before=launches().length;
 agentFarm('run',profile,'--exec','--message','hello from the smoke test');
 const launch=launches()[before];
 assert.ok(launch,`${profile} did not reach the harness`);
 assert.equal(fs.realpathSync(launch.cwd),repo);
 assert.ok(launch.args.some(a=>a.includes(flag)),`${profile} lost its instructions`);
 assert.equal(launch.args.at(-1),'hello from the smoke test');
}
// greenfield/reviewer:claude keeps a process child, so the dispatch shim still runs.
const bundle=agentFarm('run','greenfield/reviewer:claude','--build').trim();
const dispatch=spawnSync(process.execPath,[path.join(bundle,'main','dispatch','codebase-explorer'),'--print-launch'],{cwd:repo,env,encoding:'utf8'});
assert.equal(dispatch.status,0,dispatch.stderr);
agentFarm('set','global','greenfield/implementer:claude','--harness','claude');
assert.match(agentFarm('status','global'),/managed/i);
agentFarm('unset','global','greenfield/implementer:claude','--harness','claude');
console.log('Install smoke passed');
