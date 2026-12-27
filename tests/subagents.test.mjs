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
const claude=${name==='claude'},argv=process.argv.slice(2),base=process.env.FAKE_BASE,out=o=>console.log(JSON.stringify(o));
const message=argv[argv.indexOf('--')+1]??'',after=flag=>argv.includes(flag)?argv[argv.indexOf(flag)+1]:undefined;
fs.appendFileSync(path.join(base,'launched.jsonl'),JSON.stringify({name:${JSON.stringify(name)},argv,env:process.env,pid:process.pid})+'\\n');
if(argv.includes('auth')||argv.includes('login')||argv.includes('mcp'))process.exit(0);
const resumed=after(claude?'--resume':'resume'),id=resumed??(claude?after('--session-id'):'thread-'+process.pid);
const file=claude?path.join(process.env.CLAUDE_CONFIG_DIR,'projects','p',id+'.jsonl'):path.join(base,id);
fs.mkdirSync(path.dirname(file),{recursive:true});fs.appendFileSync(file,message+'\\n');
const say=text=>out(claude?{type:'assistant',message:{content:[{type:'text',text}]}}:{type:'item.completed',item:{type:'agent_message',text}});
if(!claude)out({type:'thread.started',thread_id:id});
say('Working on: '+message);
const span=/sleep (\\d+)/.exec(message);
setTimeout(()=>{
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
 t.after(async()=>{for(const agent of fs.existsSync(path.join(home,'.local/state/agent-farm/subagents',lead,'state.json'))?state().agents:[])if(agent.status==='working')raw('stop',agent.name);fs.rmSync(base,{recursive:true,force:true,maxRetries:10,retryDelay:200});});
 return {base,root,target,home,env,run,raw,call,state,launched,lead};
}
/** The MCP server a launch was given, spoken to as its harness would. */
function connect(t,f,launch){
 const argv=launch.argv,server=launch.name==='claude'?JSON.parse(argv[argv.indexOf('--mcp-config')+1]).mcpServers.agent_farm_subagents:undefined;
 const child=spawn(server.command,server.args,{env:launch.env,stdio:['pipe','pipe','inherit']});t.after(()=>child.kill());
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
 assert.equal(next['builder-1'].reply,'Heard: one | again');assert.equal(next['reviewer-1'].reply,'Heard: ask two | the first');
 assert.deepEqual(f.call('wait'),{results:[],still_working:[]});
 f.call('start','helper','--message','look');assert.equal(f.call('wait').results[0].reply,'Heard: look');
 const listed=f.call('list');assert.equal(listed.agents.find(a=>a.name==='builder-1').last_result.reply,'Heard: one | again');
 assert.deepEqual(f.call('events').map(e=>e.seq),f.call('events').map((_,i)=>i+1));
 if(process.platform!=='win32')for(const file of fs.readdirSync(path.join(f.home,'.local/state/agent-farm/subagents',f.lead)))assert.equal(fs.statSync(path.join(f.home,'.local/state/agent-farm/subagents',f.lead,file)).mode&0o077,0,file);
});

test('two messages sent at once to a working agent wait for its turn and arrive once each',async t=>{
 const f=fixture(t),{ready,tool}=connect(t,f,f.launched().at(-1));await ready;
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
 const running=()=>f.launched().filter(l=>/sleep 6000/.test(l.argv.at(-1)));
 while(running().length<2||f.state().agents.slice(1).some(a=>!fs.readFileSync(path.join(f.home,'.local/state/agent-farm/subagents',f.lead,`${a.id}-1.jsonl`),'utf8').includes('Working')))await sleep(100);
 f.call('send','builder-1','--message','never sent');
 process.kill(f.state().agents[1].turn.pid,'SIGKILL');
 const [killed]=f.call('wait').results;assert.equal(killed.name,'builder-1');assert.equal(killed.status,'failed');assert.equal(killed.last_output,'Working on: sleep 60000');assert.deepEqual(killed.not_sent,['never sent']);
 const stopped=f.call('stop','builder-2');assert.equal(stopped.status,'stopped');assert.equal(stopped.last_result.last_output,'Working on: sleep 60001');
 assert.throws(()=>process.kill(running().find(l=>l.argv.at(-1)==='sleep 60001').pid,0),'the harness itself is gone');
 assert.deepEqual(f.call('wait'),{results:[],still_working:[]});
 assert.equal(f.launched().filter(l=>l.argv.at(-1)==='never sent').length,0);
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
 const f=fixture(t,{limit:1}),lead=connect(t,f,f.launched().at(-1));await lead.ready;
 assert.deepEqual((await lead.request('tools/list')).tools.map(tool=>tool.name),['list','start','send','wait','stop']);
 await lead.tool('start',{agent:'builder',message:'sleep 1500'});
 assert.equal((await lead.tool('start',{agent:'reviewer',message:'queued'})).status,'queued');
 lead.child.stdin.end();await once(lead.child,'exit');
 while(f.state().agents[0].status==='working')await sleep(100);
 await sleep(500);assert.equal(f.state().agents[1].status,'queued');
 const again=connect(t,f,f.launched()[0]);await again.ready;
 const results=[];while(results.length<2)results.push(...(await again.tool('wait')).results);
 assert.deepEqual(results.map(r=>r.reply).sort(),['Heard: queued','Heard: sleep 1500']);
});

test('launches get the tools outside Pane only, and Pane launches keep their command',t=>{
 const f=fixture(t),prompt=l=>l.name==='claude'?l.argv[l.argv.indexOf('--append-system-prompt')+1]:JSON.parse(l.argv.find(a=>a.startsWith('developer_instructions=')).slice(23));
 const outside=f.run('team/lead-codex'),server=outside.argv.find(a=>a.startsWith('mcp_servers.agent_farm_subagents='));
 assert.match(server,/"tool_timeout_sec" = 600/);assert.match(server,/"PATH"/);assert.match(prompt(outside),/^Launch links\. Start an agent with the start tool/);
 const inside=f.run('team/lead-claude',{PANE_PANEL_ID:'p'});
 assert.equal(inside.argv.join(' ').includes('agent_farm_subagents'),false);assert.match(prompt(inside),/^Launch links\. Start an agent with this command/);
 const refused=spawnSync(process.execPath,[cli,'subagents','list','--lead',f.lead],{encoding:'utf8',env:{...f.env,PANE_PANEL_ID:'p'}});assert.match(refused.stderr,/Inside Pane, use runpane/);
});
