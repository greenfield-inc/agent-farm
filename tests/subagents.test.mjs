import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {installPlugin} from '../dist/plugins.js';
import {writeHarness} from './harness.mjs';
const cli=fileURLToPath(new URL('../dist/cli.js',import.meta.url));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

/** A harness that follows orders in its message (`sleep`, `ask`, `crash`) and keeps each conversation in a file, so a
 *  reply shows what it remembers. It writes the same events the real Claude and Codex do. */
const harness=name=>`const fs=require('fs'),path=require('path'),{spawnSync}=require('child_process');
const {spawn}=require('child_process'),claude=${name==='claude'},argv=process.argv.slice(2),base=process.env.FAKE_BASE,out=o=>console.log(JSON.stringify(o));
const probe=['auth','login','mcp'].some(word=>argv.includes(word));
const message=argv.includes('--')?argv[argv.indexOf('--')+1]:probe?'':fs.readFileSync(0,'utf8'),after=flag=>argv.includes(flag)?argv[argv.indexOf(flag)+1]:undefined;
fs.appendFileSync(path.join(base,'launched.jsonl'),JSON.stringify({name:${JSON.stringify(name)},argv,message,env:process.env,pid:process.pid})+'\\n');
if(probe)process.exit(0);
const note=what=>fs.appendFileSync(path.join(base,'work.jsonl'),JSON.stringify({what,message,at:Date.now()})+'\\n');
const farm=(...args)=>JSON.parse(spawnSync(process.execPath,[process.env.FAKE_CLI,'subagents',...args],{encoding:'utf8'}).stdout);
note('start');process.on('exit',()=>note('end'));
if(message.includes('stubborn'))process.on('SIGTERM',()=>{});
if(message.includes('signed out')){out({type:'assistant',message:{model:'<synthetic>',content:[{type:'text',text:'Not logged in'}]}});out({type:'result',is_error:true,num_turns:0,result:'Not logged in'});process.exit(1);}
const resumed=after(claude?'--resume':'resume'),id=resumed??(claude?after('--session-id'):'thread-'+process.pid);
const file=claude?path.join(process.env.CLAUDE_CONFIG_DIR,'projects','p',id+'.jsonl'):path.join(base,id);
fs.mkdirSync(path.dirname(file),{recursive:true});fs.appendFileSync(file,message+'\\n');
const say=text=>out(claude?{type:'assistant',message:{content:[{type:'text',text}]}}:{type:'item.completed',item:{type:'agent_message',text}});
if(!claude)out({type:'thread.started',thread_id:id});
say('Working on: '+message);
const span=/sleep (\\d+)/.exec(message);
setTimeout(()=>{
  if(message.includes('orphan')){
    const left=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'});fs.writeFileSync(path.join(base,'left'),String(left.pid));
    return setTimeout(()=>process.kill(process.pid,'SIGKILL'),process.platform==='win32'?8000:1500);
  }
  if(message.includes('nest')){farm('start','builder','--message','inner sleep 800');farm('wait');note('returned');spawnSync(process.execPath,['-e','setTimeout(()=>{},1200)']);}
  if(message.includes('ask'))spawnSync(process.execPath,[process.env.FAKE_CLI,'subagents','report','--message','Which one?'],{stdio:'inherit'});
  if(message.includes('crash')){out(claude?{type:'result',is_error:true,result:'usage limit reached'}:{type:'turn.failed',error:{message:'usage limit reached'}});process.exit(1);}
  const reply='Heard: '+fs.readFileSync(file,'utf8').trim().split('\\n').join(' | ');
  if(claude)out({type:'result',is_error:false,result:reply});else{say(reply);out({type:'turn.completed'});}
},span?Number(span[1]):0);
`;
function fixture(t,{limit}={}){
 const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-subagents-'))),source=path.join(base,'plugin'),root=path.join(base,'config'),target=path.join(base,'repo'),home=path.join(base,'home'),bin=path.join(base,'bin');
 for(const dir of [target,path.join(home,'.codex'),bin])fs.mkdirSync(dir,{recursive:true});
 const put=(p,s)=>{const f=path.join(source,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,s);};
 put('plugin.yaml','name: team\nversion: 1.0.0\ncli_major: 0\n');
 const links='subagents:\n  builder: {agent: worker-codex, mode: launch, description: Writes code}\n  reviewer: {agent: worker-claude, mode: launch}\n  helper: {agent: worker-codex, mode: process, description: Looks things up}\n  other: {agent: worker-open, mode: launch}\n';
 put('agents/lead-claude.md',`---\nharness: claude\nmodel: claude-opus-5-6\n${links}---\nLead.\n`);
 put('agents/lead-codex.md',`---\nharness: codex\nmodel: gpt-6.2-sol\n${links}---\nLead.\n`);
 put('agents/worker-claude.md','---\nharness: claude\nmodel: claude-opus-5-6\nsubagents:\n  builder: {agent: worker-codex, mode: launch}\n---\nReview.\n');
 put('agents/worker-codex.md','---\nharness: codex\nmodel: gpt-6.2-sol\n---\nBuild.\n');
 put('agents/worker-open.md','---\nharness: opencode\nmodel: a/b\n---\nOther.\n');
 put('agents/stranger.md','---\nharness: claude\nmodel: claude-opus-5-6\n---\nNo.\n');
 put('profiles/lead.yaml','agent: lead-claude\n');
 installPlugin(source,root);if(limit)fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({subagent_limit:limit}));
 for(const name of ['claude','codex'])writeHarness(bin,name,harness(name));
 const env={...process.env,HOME:home,USERPROFILE:home,PATH:bin+path.delimiter+process.env.PATH,CLAUDE_CONFIG_DIR:path.join(home,'.claude'),FAKE_BASE:base,FAKE_CLI:cli,AGENT_FARM_TELEMETRY:'off',AGENT_FARM_SIGNIN_CHECK:'off'};
 for(const key of Object.keys(env))if(/^PANE_/.test(key)||['CODEX_HOME','AGENT_FARM_NATIVE_CODEX_HOME','AGENT_FARM_CONFIG_ROOT'].includes(key))delete env[key];
 const launched=()=>fs.readFileSync(path.join(base,'launched.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line));
 const run=(name,extra={})=>{const r=spawnSync(process.execPath,[cli,'run',name,'--exec','--message','plan','--config-root',root,'--directory',target,'--no-workspace'],{encoding:'utf8',env:{...env,...extra}});assert.equal(r.status,0,r.stderr);return launched().at(-1);};
 const lead=run('team/lead-claude').env.AGENT_FARM_PARENT.split('@')[1];
 const raw=(...args)=>spawnSync(process.execPath,[cli,'subagents',...args,'--lead',lead,'--config-root',root],{encoding:'utf8',env});
 const call=(...args)=>{const r=raw(...args);assert.equal(r.status,0,r.stderr);return args[0]==='events'?r.stdout.trim().split('\n').map(line=>JSON.parse(line)):JSON.parse(r.stdout);};
 const state=()=>JSON.parse(fs.readFileSync(path.join(home,'.local/state/agent-farm/subagents',lead,'state.json'),'utf8'));
 const children=[];
 t.after(async()=>{for(const agent of fs.existsSync(path.join(home,'.local/state/agent-farm/subagents',lead,'state.json'))?state().agents:[])if(['working','stopping'].includes(agent.status))raw('stop',agent.name);for(const child of children)child.kill();
  // A turn's process ends just after its result, and until then Windows keeps the folder it runs in.
  for(const deadline=Date.now()+15_000;;await sleep(200))try{fs.rmSync(base,{recursive:true,force:true});return;}catch(error){if(Date.now()>deadline)throw error;}
 });
 const work=()=>fs.existsSync(path.join(base,'work.jsonl'))?fs.readFileSync(path.join(base,'work.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line)).filter(item=>item.message!=='plan'):[];
 return {base,children,work,root,target,home,env,run,raw,call,state,launched,lead};
}
/** The MCP server a launch was given, spoken to as its harness would. */
function connect(f,launch){
 const argv=launch.argv,server=launch.name==='claude'?argv.filter(a=>a.startsWith('{"mcpServers"')).map(a=>JSON.parse(a).mcpServers.agent_farm_subagents).find(Boolean):undefined;
 const child=spawn(server.command,server.args,{env:launch.env,stdio:['pipe','pipe','inherit']});f.children.push(child);
 let buffer='',next=0;const pending=new Map();
 child.stdout.on('data',chunk=>{buffer+=chunk;for(let end;(end=buffer.indexOf('\n'))>=0;buffer=buffer.slice(end+1)){const reply=JSON.parse(buffer.slice(0,end));pending.get(reply.id)(reply.result);}});
 const request=(method,params)=>new Promise(resolve=>{pending.set(++next,resolve);child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:next,method,params})+'\n');});
 const ready=request('initialize',{protocolVersion:'2025-06-18'});
 return {child,request,ready,tool:async(name,args={})=>{const r=await request('tools/call',{name,arguments:args});return r.isError?{error:r.content[0].text}:JSON.parse(r.content[0].text);}};
}

test('a lead starts agents on both models, answers a question and sends work they remember',t=>{
 const f=fixture(t);
 assert.equal(f.call('start','builder','--message','one').name,'builder-1');
 assert.equal(f.call('start','reviewer','--message','ask two').name,'reviewer-1');
 const results={};while(Object.keys(results).length<2)for(const r of f.call('wait').results)results[r.name]=r;
 assert.equal(results['builder-1'].reply,'Heard: one');assert.equal(results['builder-1'].status,'done');
 assert.equal(results['reviewer-1'].status,'question');assert.equal(results['reviewer-1'].question,'Which one?');
 f.call('send','reviewer-1','--message','the first');f.call('send','builder-1','--message','again');
 const next={};while(Object.keys(next).length<2)for(const r of f.call('wait').results)next[r.name]=r;
 assert.equal(next['builder-1'].reply,'Heard: one | again',JSON.stringify(next));assert.equal(next['reviewer-1'].reply,'Heard: ask two | the first',JSON.stringify(next));
 assert.deepEqual(f.call('wait'),{results:[],still_working:[]});
 f.call('start','helper','--message','look');assert.equal(f.call('wait').results[0].reply,'Heard: look');
 const listed=f.call('list');assert.equal(listed.agents.find(a=>a.name==='builder-1').last_result.reply,'Heard: one | again');
 assert.deepEqual(f.call('events').map(e=>e.seq),f.call('events').map((_,i)=>i+1));
 if(process.platform!=='win32')for(const file of fs.readdirSync(path.join(f.home,'.local/state/agent-farm/subagents',f.lead)))assert.equal(fs.statSync(path.join(f.home,'.local/state/agent-farm/subagents',f.lead,file)).mode&0o077,0,file);
});

test('two messages sent at once to a working agent wait for its turn and arrive once each',async t=>{
 const f=fixture(t),{ready,tool}=connect(f,f.launched().at(-1));await ready;
 await tool('start',{agent:'builder',message:'sleep 1500'});
 const send=message=>{const child=spawn(process.execPath,[cli,'subagents','send','builder-1','--message',message,'--lead',f.lead],{env:f.env,stdio:'ignore'});return once(child,'exit');};
 const codes=await Promise.all([send('left'),send('right')]);assert.deepEqual(codes.map(([code])=>code),[0,0]);
 let last;do last=(await tool('wait')).results.at(-1);while(last.turn<3);
 const heard=last.reply.replace('Heard: ','').split(' | ');
 assert.equal(heard[0],'sleep 1500');assert.deepEqual(heard.slice(1).sort(),['left','right']);
});

test('a failed, killed or stopped agent is reported with its last output and not restarted',async t=>{
 const f=fixture(t);
 f.call('start','reviewer','--message','crash');
 const [failed]=f.call('wait').results;assert.equal(failed.status,'failed');assert.equal(failed.error,'usage limit reached');assert.equal(failed.last_output,'Working on: crash');
 f.call('start','builder','--message','sleep 60000');f.call('start','builder','--message','sleep 60001');
 const running=()=>f.launched().filter(l=>/sleep 6000/.test(l.message));
 while(running().length<2||f.state().agents.slice(1).some(a=>!fs.readFileSync(path.join(f.home,'.local/state/agent-farm/subagents',f.lead,`${a.id}-1.jsonl`),'utf8').includes('Working')))await sleep(100);
 f.call('send','builder-1','--message','never sent');
 process.kill(f.state().agents[1].turn.pid,'SIGKILL');
 const [killed]=f.call('wait').results;assert.equal(killed.name,'builder-1');assert.equal(killed.status,'failed');assert.equal(killed.last_output,'Working on: sleep 60000');assert.deepEqual(killed.not_sent,['never sent']);
 const stopped=f.call('stop','builder-2');assert.equal(stopped.status,'stopped');assert.equal(stopped.last_result.last_output,'Working on: sleep 60001');
 assert.throws(()=>process.kill(running().find(l=>l.message==='sleep 60001').pid,0),'the harness itself is gone');
 assert.deepEqual(f.call('wait'),{results:[],still_working:[]});
 assert.equal(f.launched().filter(l=>l.message==='never sent').length,0);
 f.call('send','builder-2','--message','go on');assert.equal(f.call('wait').results[0].reply,'Heard: sleep 60001 | go on');
});

test('an unlisted agent, another harness and a stranger’s agent are refused',t=>{
 const f=fixture(t);
 assert.match(f.raw('start','stranger','--message','x').stderr,/stranger is not one of team\/lead-claude's links.*You can start: helper: Looks things up; .*your builder link: Writes code/);
 assert.match(f.raw('start','other','--message','x').stderr,/runs on opencode\. Only Claude and Codex/);
 assert.match(f.raw('send','builder-1','--message','x').stderr,/You have no subagent "builder-1"/);
 assert.equal(f.launched().length,1);
});

test('the limit holds across the tree, and nothing queued starts once the lead has closed',async t=>{
 const f=fixture(t,{limit:1}),lead=connect(f,f.launched().at(-1));await lead.ready;
 assert.deepEqual((await lead.request('tools/list')).tools.map(tool=>tool.name),['list','start','send','wait','stop']);
 await lead.tool('start',{agent:'builder',message:'sleep 1500'});
 assert.equal((await lead.tool('start',{agent:'reviewer',message:'queued'})).status,'queued');
 lead.child.stdin.end();await once(lead.child,'exit');
 while(f.state().agents[0].status==='working')await sleep(100);
 await sleep(500);assert.equal(f.state().agents[1].status,'queued');
 const again=connect(f,f.launched()[0]);await again.ready;
 const results=[];while(results.length<2)results.push(...(await again.tool('wait')).results);
 assert.deepEqual(results.map(r=>r.reply).sort(),['Heard: queued','Heard: sleep 1500']);
});

test('launches get the tools outside Pane only, and Pane launches keep their command',t=>{
 const f=fixture(t),prompt=l=>l.name==='claude'?l.argv[l.argv.indexOf('--append-system-prompt')+1]:JSON.parse(l.argv.find(a=>a.startsWith('developer_instructions=')).slice(23));
 const outside=f.run('team/lead-codex'),server=outside.argv.find(a=>a.startsWith('mcp_servers.agent_farm_subagents='));
 assert.match(server,/"tool_timeout_sec" = 86400/);assert.match(server,/"PATH"/);assert.match(prompt(outside),/^Launch links\. Start an agent with the start tool/);
 const inside=f.run('team/lead-claude',{PANE_PANEL_ID:'p'});
 assert.equal(inside.argv.join(' ').includes('agent_farm_subagents'),false);assert.match(prompt(inside),/^Launch links\. Start an agent with this command/);
 const refused=spawnSync(process.execPath,[cli,'subagents','list','--lead',f.lead],{encoding:'utf8',env:{...f.env,PANE_PANEL_ID:'p'}});assert.match(refused.stderr,/Inside Pane, use runpane/);
});

const until=async(check,what)=>{for(const deadline=Date.now()+30_000;!check();await sleep(50))assert.ok(Date.now()<deadline,'timed out: '+what);};
const running=pid=>{try{process.kill(pid,0);return true;}catch{return false;}};
const workspace='name: demo\nconnections:\n  demo:\n    type: mcp\n    command: node\n    args: [literal-arg]\n    env: {DEMO: literal-value}\n';
const file=f=>path.join(f.home,'.local/state/agent-farm/subagents',f.lead,'state.json');

test('a stop never ends an unrelated process that now has a turn’s old pid',async t=>{
 const f=fixture(t);
 f.call('start','builder','--message','sleep 60000');
 await until(()=>f.work().length,'the harness');await sleep(1500);
 const other=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'});
 try{
  const state=f.state(),agent=state.agents[0],harness=f.launched().at(-1).pid;
  process.kill(agent.turn.pid,'SIGKILL');
  for(const item of [agent.turn,agent.turn.child&&agent.turn,agent.runner])if(item){item.pid=other.pid;if(item.child)item.child=other.pid;}
  fs.writeFileSync(file(f),JSON.stringify(state));
  f.call('stop','builder-1');await sleep(300);
  assert.equal(running(other.pid),true);
  if(running(harness))process.kill(harness,'SIGKILL');
 }finally{
  // Release the stand-in before fixture cleanup waits for the recorded pid a second time.
  if(other.kill('SIGKILL'))await once(other,'exit');
 }
});

test('a message sent while an agent is being stopped runs after the stop',async t=>{
 const f=fixture(t),{ready,tool}=connect(f,f.launched().at(-1));await ready;
 await tool('start',{agent:'builder',message:'stubborn sleep 60000'});await until(()=>f.work().length,'the harness');await sleep(300);
 const first=f.launched().at(-1).pid,stop=tool('stop',{agent:'builder-1'});
 await until(()=>f.state().agents[0].status!=='working','the stop to begin');
 await tool('send',{agent:'builder-1',message:'after'});
 const stopped=await stop;assert.equal(stopped.last_result.status,'stopped');assert.equal(running(first),false);
 const {results}=await tool('wait');assert.equal(results.length,1);assert.equal(results[0].status,'done');assert.match(results[0].reply,/\| after$/);
});

test('a crashed harness takes the commands it was running with it',async t=>{
 const f=fixture(t);f.call('start','builder','--message','orphan');
 const [failed]=f.call('wait').results;assert.equal(failed.status,'failed');
 const left=Number(fs.readFileSync(path.join(f.base,'left'),'utf8'));t.after(()=>{if(running(left))process.kill(left,'SIGKILL');});
 await sleep(200);assert.equal(running(left),false);
});

test('an agent’s shell cannot act as its lead',async t=>{
 const f=fixture(t);f.call('start','reviewer','--message','sleep 3000');await until(()=>f.work().length,'the harness');
 const env=f.launched().at(-1).env;
 for(const args of [['list'],['start','builder','--message','x'],['send','reviewer-1','--message','x'],['stop','reviewer-1']]){
  const r=spawnSync(process.execPath,[cli,'subagents',...args,'--lead',f.lead,'--config-root',f.root],{encoding:'utf8',env});
  assert.notEqual(r.status,0);assert.match(r.stderr,/belongs to an agent/);
 }
 assert.equal(f.state().agents.length,1);
});

test('a lead returns from wait only once it has a place among those at work',async t=>{
 const f=fixture(t,{limit:1}),{ready,tool}=connect(f,f.launched().at(-1));await ready;
 await tool('start',{agent:'reviewer',message:'nest'});await until(()=>f.work().some(w=>w.message.startsWith('inner')),'the nested agent');
 await tool('start',{agent:'builder',message:'outer sleep 2500'});
 for(const message of ['nest','outer'])await until(()=>f.work().some(w=>w.what==='end'&&w.message.startsWith(message)),message);
 const at=(what,message)=>f.work().find(w=>w.what===what&&w.message.startsWith(message)).at;
 assert.ok(at('end','nest')<=at('start','outer')||at('returned','nest')>=at('end','outer'),'both were at work');
});

test('nested work waits for the top lead, and continues when it is back',async t=>{
 const f=fixture(t),top=connect(f,f.launched().at(-1));await top.ready;
 await top.tool('start',{agent:'reviewer',message:'nest sleep 1500'});await until(()=>f.work().length,'the nested lead');
 top.child.stdin.end();await once(top.child,'exit');
 await until(()=>f.state().agents.length===2,'the nested start');await sleep(1500);
 assert.equal(f.state().agents[1].status,'queued');
 const again=connect(f,f.launched()[0]);await again.ready;
 const {results}=await again.tool('wait');assert.equal(results[0].status,'done');assert.equal(f.state().agents[1].status,'done');
});

test('neither messages nor workspace connection values reach a command line',async t=>{
 const f=fixture(t);fs.writeFileSync(path.join(f.root,'workspace.yaml'),workspace);
 const launch=spawnSync(process.execPath,[cli,'run','team/lead-claude','--exec','--message','plan','--config-root',f.root,'--directory',f.target],{encoding:'utf8',env:f.env});assert.equal(launch.status,0,launch.stderr);
 const argv=f.launched().at(-1).argv.join(' ');assert.match(argv,/agent_farm_subagents/);assert.doesNotMatch(argv,/literal-arg|literal-value/);
 for(const name of ['builder','reviewer'])f.call('start',name,'--message','quokka sleep 3000');
 await until(()=>f.work().filter(w=>w.message.startsWith('quokka')).length===2,'both harnesses');
 for(const l of f.launched())assert.doesNotMatch(l.argv.join(' '),/quokka/);
 if(process.platform!=='win32')assert.doesNotMatch(spawnSync('ps',['-A','-ww','-o','args='],{encoding:'utf8'}).stdout,/quokka/);
});

test('a harness that fails before reading the message leaves delivery unclear',t=>{
 const f=fixture(t);f.call('start','reviewer','--message','signed out');
 const [failed]=f.call('wait').results;assert.equal(failed.status,'failed');assert.equal(failed.message,'unclear');assert.equal(failed.error,'Not logged in');
});

test('a lead launched with --no-workspace starts agents in an untrusted checkout',async t=>{
 const f=fixture(t),{ready,tool}=connect(f,f.launched().at(-1));await ready;
 fs.mkdirSync(path.join(f.target,'.agent-farm'),{recursive:true});fs.writeFileSync(path.join(f.target,'.agent-farm/workspace.yaml'),workspace);spawnSync('git',['init','-q'],{cwd:f.target});
 assert.equal((await tool('list')).error,undefined);assert.equal((await tool('start',{agent:'builder',message:'hi',directory:f.target})).error,undefined);
 assert.equal((await tool('wait')).results[0].reply,'Heard: hi');
});

test('a finished stop does not start waiting work once the lead has closed',async t=>{
 const f=fixture(t),top=connect(f,f.launched().at(-1));await top.ready;
 await top.tool('start',{agent:'builder',message:'stubborn sleep 60000'});await until(()=>f.work().length,'the harness');await sleep(300);
 top.tool('stop',{agent:'builder-1'});await until(()=>f.state().agents[0].status==='stopping','the stop to begin');
 await top.tool('send',{agent:'builder-1',message:'after'});
 top.child.stdin.end();await until(()=>!f.state().open[f.lead].length,'the lead to close');
 assert.equal(f.state().agents[0].status,'stopping');
 await until(()=>f.state().agents[0].status!=='stopping','the stop to finish');await sleep(1500);
 assert.equal(f.state().agents[0].status,'queued');assert.equal(f.work().some(w=>w.message==='after'),false);
 const again=connect(f,f.launched()[0]);await again.ready;
 assert.match((await again.tool('wait')).results[0].reply,/\| after$/);
});

/** Starts agents that ignore SIGTERM, with a `ps` the test can make fail. Only macOS uses ps: Linux reads /proc. */
async function withPs(t,count){
 const f=fixture(t),down=path.join(f.base,'ps-down');
 fs.writeFileSync(path.join(f.base,'bin/ps'),`#!/bin/sh\n[ -e '${down}' ] && exit 1\nexec /bin/ps "$@"\n`,{mode:0o755});
 const {ready,tool}=connect(f,f.launched().at(-1));await ready;
 for(let i=0;i<count;i++)await tool('start',{agent:'builder',message:'stubborn sleep 60000'});
 const tracked=agent=>{try{return JSON.parse(fs.readFileSync(path.join(path.dirname(file(f)),agent.id+'-1.jsonl.pids'),'utf8')).map(p=>p.pid);}catch{return [];}};
 const harness=agent=>f.launched().find(l=>l.message.startsWith('stubborn')&&tracked(agent).includes(l.pid))?.pid;
 await until(()=>f.work().length===count&&f.state().agents.every(harness),'the harnesses to be tracked');await sleep(300);
 const pids=f.state().agents.map(harness);t.after(()=>{for(const pid of pids)if(running(pid))process.kill(pid,'SIGKILL');});
 return {f,tool,pids,down};
}
const macOnly={skip:process.platform==='darwin'?false:'only macOS looks processes up with ps'};

test('a stop gets through a moment when processes cannot be looked up',macOnly,async t=>{
 const {f,tool,pids,down}=await withPs(t,2);
 fs.writeFileSync(down,'');const stops=['builder-1','builder-2'].map(agent=>tool('stop',{agent}));await until(()=>f.state().agents.every(a=>a.status==='stopping'),'the stops to begin');
 process.kill(f.state().agents[1].turn.pid,'SIGKILL');
 await sleep(1500);fs.rmSync(down);
 for(const stopped of await Promise.all(stops)){assert.equal(stopped.status,'stopped');assert.equal(stopped.last_result.error,undefined);}
 assert.deepEqual(pids.map(running),[false,false]);
});

test('a stop that cannot check what is left says so',macOnly,async t=>{
 const {f,tool,pids,down}=await withPs(t,2);
 fs.writeFileSync(down,'');const stops=['builder-1','builder-2'].map(agent=>tool('stop',{agent}));await until(()=>f.state().agents.every(a=>a.status==='stopping'),'the stops to begin');
 process.kill(f.state().agents[0].turn.pid,'SIGKILL');
 for(const stopped of await Promise.all(stops)){assert.equal(stopped.status,'stopped');assert.match(stopped.last_result.error,/may still be running/);}
 assert.equal(running(pids[0]),true,'nothing unverified was signalled');
});
