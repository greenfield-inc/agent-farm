import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {HistorySearch,sessionOf} from '../dist/history.js';
import {readPiece,Sender,sessionFiles} from '../dist/history-send.js';
import {Secrets} from '../dist/history-secrets.js';
import {build} from '../dist/compiler.js';
import {command} from '../dist/runtime.js';
import {standIn} from './history-stand-in.mjs';
import {writeHarness,writeLink} from './harness.mjs';

const cli=fileURLToPath(new URL('../dist/cli.js',import.meta.url)),at='2026-11-12T10:00:00.000Z';
const uuid=number=>`00000000-0000-4000-8000-${String(number).padStart(12,'0')}`;
// Joined here so this file holds nothing a secret scanner would report.
const key=['ghp','a1B2c3D4e5'.repeat(4)].join('_'),pem=['-----BEGIN RSA PRIVATE','KEY-----\nMIIabc123+/=\nxyz\n-----END RSA PRIVATE','KEY-----'].join(' ');
const said=(type,text,more={})=>JSON.stringify({type,timestamp:at,message:{role:type,model:type==='assistant'?'example-model':undefined,content:[{type:'text',text}]},...more})+'\n';

async function fixture(t){
 const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-history-'))),service=await standIn();
 t.after(()=>{service.close();fs.rmSync(base,{recursive:true,force:true});});
 const root=path.join(base,'config'),home=path.join(base,'home'),folder=path.join(base,'sessions/pay'),work=path.join(base,'work'),told=[];
 const write=(file,content)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);return file;};
 fs.mkdirSync(folder,{recursive:true});fs.mkdirSync(work);
 write(path.join(root,'history-sign-in.json'),JSON.stringify({registry:service.url,token:'stand-in-token',expires_at:'2099-01-01T00:00:00Z'}));
 const f={base,root,home,folder,work,told,service,write,
  rule:(...sessions)=>write(path.join(root,'session-history.json'),JSON.stringify({sessions})),
  session:(more={})=>({id:'pay',organization:'acme',name:'Pay button charges twice',computer:'maya-laptop',directory:folder,started_at:at,agents:[{kind:'orchestrator',name:'Lead',launch:uuid(1)}],...more}),
  launch:(id,more={})=>write(path.join(home,'.local/state/agent-farm/launches',id+'.json'),JSON.stringify({id,profile:'team/builder',harness:'claude',directory:work,started_at:at,...more})),
  claude:(id,...lines)=>write(path.join(home,'.claude/projects/-work',id+'.jsonl'),lines.join('')),
  sender:()=>new Sender(root,line=>told.push(line),{},home),
  saved:(key='acme/pay')=>service.state.sessions.get(key),
  texts:(id,key)=>f.saved(key).conversations.get(id).messages.map(item=>item.text)};
 f.launch(uuid(1));return f;
}
const again=async f=>{const child=spawn(process.execPath,[cli,'history','again','pay','--config-root',f.root],{env:{...process.env,HOME:f.home,USERPROFILE:f.home}});assert.equal(await new Promise(resolve=>child.once('close',resolve)),0);};
const finish=async sender=>{for(let wait;(wait=await sender.pass())!==undefined;)await new Promise(resolve=>setTimeout(resolve,wait));};

test('a saved Session is sent whole, then only what is new, also by a new process',async t=>{
 const f=await fixture(t),file=f.claude(uuid(1),'{"type":"mode"}\n',said('user','Fix it',{isMeta:true}),said('user','Checkout charges twice'),said('assistant','Found it'),said('assistant','A subagent',{isSidechain:true}));
 f.write(path.join(f.folder,'notes/why.md'),'People double-click\n');f.rule(f.session());
 const sender=f.sender();await finish(sender);
 assert.deepEqual(f.texts(uuid(1)),['Checkout charges twice','Found it']);
 assert.deepEqual(f.saved().records.get(`conversation.${uuid(1)}.jsonl`),fs.readFileSync(file));
 assert.equal(f.saved().files.get('notes/why.md').bytes.toString(),'People double-click\n');
 assert.deepEqual([f.saved().facts.agent,f.saved().facts.model,f.saved().conversations.get(uuid(1)).kind],['claude','example-model','orchestrator']);
 fs.appendFileSync(file,said('user','Thanks')+'{"half a li');await finish(sender);
 assert.equal(f.texts(uuid(1)).length,3);assert.ok(f.saved().records.get(`conversation.${uuid(1)}.jsonl`).toString().endsWith('\n'));
 fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('{"half a li',said('assistant','Bye')));
 const before=f.service.state.requests.length,later=f.sender();await finish(later);
 assert.deepEqual(f.texts(uuid(1)),['Checkout charges twice','Found it','Thanks','Bye']);
 assert.deepEqual(f.saved().records.get(`conversation.${uuid(1)}.jsonl`),fs.readFileSync(file));
 assert.deepEqual(f.service.state.requests.slice(before).map(item=>item.method),['GET','POST','POST'],'nothing already saved is sent again');
 f.rule(f.session({name:'Pay button'}));const renamed=f.service.state.requests.length;await finish(later);assert.equal(f.saved().facts.name,'Pay button');
 assert.ok(f.service.state.requests.slice(renamed).every(item=>item.method!=='POST'),'a new name sends no conversation again');
 assert.equal(f.service.state.failure,undefined);
});

test('what no rule lists is never sent, and a file that can\'t be read saves nothing',async t=>{
 const f=await fixture(t);f.claude(uuid(1),said('user','Private'));
 await finish(f.sender());f.write(path.join(f.root,'session-history.json'),'{"sessions":[{"id":"pay"');await finish(f.sender());
 f.rule(f.session({organization:'../globex'}));await finish(f.sender());
 assert.equal(f.service.state.requests.length,0);
});

test('turning the rule off cuts off a request under way',async t=>{
 const f=await fixture(t);f.claude(uuid(1),said('user','Hello'));f.rule(f.session());
 const reached=new Promise(resolve=>{f.service.state.hold=resolve;}),sending=f.sender().pass();await reached;
 const off=Date.now();f.rule();await sending;assert.ok(Date.now()-off<2000);
 await new Promise(resolve=>setTimeout(resolve,50));assert.ok(f.service.state.cut);assert.deepEqual(f.service.state.requests.map(item=>item.method+' '+item.route),['GET organizations/acme/sessions/pay']);assert.deepEqual(f.told,[]);
});

test('a Session moved to another organization is sent whole there, and the first gets nothing more',async t=>{
 const f=await fixture(t),file=f.claude(uuid(1),said('user','One'));f.rule(f.session());const sender=f.sender();await finish(sender);
 fs.appendFileSync(file,said('user','Two'));f.rule(f.session({organization:'globex'}));await finish(sender);
 assert.deepEqual(f.texts(uuid(1)),['One']);assert.deepEqual(f.texts(uuid(1),'globex/pay'),['One','Two']);
});

test('trouble is quiet and catches up; a deleted Session stays deleted until it is saved again',async t=>{
 const f=await fixture(t),file=f.claude(uuid(1),said('user','One'));f.rule(f.session());
 f.service.state.refuse=[500,{error:'Down'}];await finish(f.sender());f.service.state.refuse=[429,{error:'Slow',retry_after:1}];const sender=f.sender();await finish(sender);
 assert.deepEqual(f.told.map(line=>line.state),['waiting','waiting']);
 f.service.state.refuse=undefined;await finish(sender);assert.equal(f.saved(),undefined,'it waits as long as it was told');
 await new Promise(resolve=>setTimeout(resolve,1050));await finish(sender);assert.deepEqual(f.texts(uuid(1)),['One']);
 f.service.state.sessions.clear();f.service.state.deleted.add('acme/pay');fs.appendFileSync(file,said('user','Two'));await finish(sender);await finish(f.sender());
 assert.equal(f.saved(),undefined);assert.match(f.told.at(-1).reason,/410/);
 await again(f);
 await finish(f.sender());assert.deepEqual(f.texts(uuid(1)),['One','Two']);
});

test('while the service can\'t say who is a member, the sender keeps everything, then goes on where it was',async t=>{
 const f=await fixture(t),file=f.claude(uuid(1),said('user','One'));f.rule(f.session());const sender=f.sender();await finish(sender);
 f.service.state.refuse=[503,{error:'Can\'t check memberships',retry_after:1}];fs.appendFileSync(file,said('user','Two'));f.write(path.join(f.folder,'why.md'),'Why');
 const now=Date.now();let later=0;t.mock.method(Date,'now',()=>now+later);await finish(sender);later=31_000;await finish(sender);
 assert.equal(f.told.at(-1).state,'waiting');assert.match(f.told.at(-1).reason,/503/);assert.deepEqual(f.texts(uuid(1)),['One']);
 f.service.state.refuse=undefined;fs.appendFileSync(file,said('user','Three'));later=100_000;await finish(sender);
 assert.equal(f.told.at(-1).state,'saved');assert.deepEqual(f.texts(uuid(1)),['One','Two','Three']);assert.ok(f.saved().files.has('why.md'));
 assert.deepEqual(f.saved().records.get(`conversation.${uuid(1)}.jsonl`),fs.readFileSync(file));
});

test('workers: listed ones anywhere, and ones without a tab under the launch that started them',async t=>{
 const f=await fixture(t),parent={parent_launch_id:uuid(1),parent_ref:'team/lead'};
 f.claude(uuid(1),said('user','Lead'));f.launch(uuid(2),{directory:path.join(f.base,'elsewhere')});f.claude(uuid(2),said('user','Listed'));
 f.launch(uuid(3),{...parent,headless:true});f.claude(uuid(3),said('user','No tab'));
 f.launch(uuid(4),parent);f.claude(uuid(4),said('user','Its own tab, in a Session that is not saved'));
 const cleared=f.claude(uuid(5),said('user','After clear')),ownHome=path.join(f.base,'second');
 f.launch(uuid(6),{claude_home:ownHome});f.write(path.join(ownHome,'projects/x',uuid(6)+'.jsonl'),said('user','Second account'));
 f.rule(f.session({agents:[{kind:'orchestrator',name:'Lead',launch:uuid(1),transcripts:[cleared]},{kind:'worker',name:'Fixer',launch:uuid(2)},{kind:'worker',name:'Other',launch:uuid(6)}]}));
 await finish(f.sender());
 assert.deepEqual([...f.saved().conversations].map(([id,item])=>[id,item.kind,item.name]),[[uuid(1),'orchestrator','Lead'],[uuid(5),'orchestrator','Lead'],[uuid(2),'worker','Fixer'],[uuid(6),'worker','Other'],[uuid(3),'worker','team/builder']]);
});

const codexHome=f=>path.join(f.base,'codex');
const rollout=(f,id,text,more={})=>f.write(path.join(codexHome(f),'sessions/2026/11/12',`rollout-x-${id}.jsonl`),[
 {type:'session_meta',timestamp:at,payload:{id,cwd:f.work,timestamp:at,...more}},{type:'turn_context',timestamp:at,payload:{model:'example-codex'}},
 {type:'response_item',timestamp:at,payload:{type:'message',role:'user',content:[{type:'input_text',text:'<environment_context>x'}]}},
 {type:'response_item',timestamp:at,payload:{type:'message',role:'user',content:[{type:'input_text',text}]}},
 {type:'response_item',timestamp:at,payload:{type:'function_call',name:'shell',arguments:'{"cmd":"ls"}'}},{type:'response_item',timestamp:at,payload:{type:'function_call_output',output:'a.ts'}},
].map(line=>JSON.stringify(line)+'\n').join(''));
const telemetry=(f,folder,launch,log='{"a":1}\n',state='running')=>{const store=path.join(f.home,'.local/state/agent-farm/telemetry',folder);f.write(path.join(store,'session.json'),JSON.stringify({state,attributes:{'agent_farm.launch.id':launch}},null,2)+'\n');return f.write(path.join(store,'logs.jsonl'),log);};
const names=id=>JSON.stringify({attributes:[{key:'conversation.id',value:{stringValue:id}}]})+'\n';

test('a Codex conversation is sent when it is known to be the launch\'s, and is otherwise named as left out',async t=>{
 const f=await fixture(t);f.launch(uuid(1),{harness:'codex',codex_home:codexHome(f)});rollout(f,uuid(8),'Another tab');f.rule(f.session());
 const sender=f.sender();await finish(sender);
 assert.equal(f.saved().conversations.size,0);assert.deepEqual(f.told,[{session:'pay',organization:'acme',state:'saved',left_out:[uuid(1)]}]);
 // Codex reports to the launch's own telemetry, and names the conversation in every event. A subagent's is part of it.
 rollout(f,uuid(9),'Add a key');rollout(f,uuid(10),'A subagent',{parent_thread_id:uuid(9)});telemetry(f,uuid(20),uuid(1),names(uuid(9))+names(uuid(10)));telemetry(f,uuid(21),uuid(7),names(uuid(8)));await finish(sender);
 assert.deepEqual([...f.saved().conversations.keys()],[uuid(9)]);assert.deepEqual(f.texts(uuid(9)),['Add a key','shell: {"cmd":"ls"}','a.ts']);assert.equal(f.saved().facts.model,'example-codex');assert.equal(f.told.at(-1).left_out,undefined);
 // One begun with /new is reported there as well.
 rollout(f,uuid(11),'Next');fs.appendFileSync(path.join(f.home,'.local/state/agent-farm/telemetry',uuid(20),'logs.jsonl'),names(uuid(11)));await finish(f.sender());assert.ok(f.saved().conversations.has(uuid(11)));
});

test('a launch whose conversation can\'t be found is named as left out, whatever its harness',async t=>{
 const f=await fixture(t);f.launch(uuid(1),{harness:'opencode'});f.rule(f.session());await finish(f.sender());assert.deepEqual(f.told.at(-1).left_out,[uuid(1)]);
});

test('a resumed or named Codex conversation is sent',async t=>{
 const f=await fixture(t),codex={harness:'codex',codex_home:codexHome(f)};f.launch(uuid(1),{...codex,native_session_id:uuid(9),native_session_known:true});f.launch(uuid(2),codex);rollout(f,uuid(9),'Resumed');
 f.rule(f.session({agents:[{kind:'orchestrator',name:'Lead',launch:uuid(1)},{kind:'worker',name:'Fixer',launch:uuid(2),transcripts:[rollout(f,uuid(8),'Named')]}]}));await finish(f.sender());
 assert.deepEqual([...f.saved().conversations.keys()],[uuid(9),uuid(8)]);assert.equal(f.told.at(-1).left_out,undefined);
});

test('a Codex conversation that a resume guessed, or that a launch outside the Session has too, is left out',async t=>{
 const f=await fixture(t),codex={harness:'codex',codex_home:codexHome(f)};for(const id of [8,9])rollout(f,uuid(id),'Text');f.rule(f.session());
 const sent=async()=>{f.service.state.sessions.clear();await finish(f.sender());assert.deepEqual(f.told.at(-1).left_out,f.saved().conversations.size?undefined:[uuid(1)]);return [...f.saved().conversations.keys()];};
 f.launch(uuid(1),{...codex,native_session_id:uuid(8)});telemetry(f,uuid(20),uuid(1),names(uuid(8)));assert.deepEqual(await sent(),[],'guessed, and named since only because it was resumed');
 f.launch(uuid(1),{...codex,native_session_id:uuid(8),native_session_known:true});assert.deepEqual(await sent(),[uuid(8)]);
 telemetry(f,uuid(21),uuid(2),names(uuid(8)));assert.deepEqual(await sent(),[],'another launch\'s telemetry names it');
 telemetry(f,uuid(21),uuid(2),names(uuid(9)));f.launch(uuid(2),{...codex,native_session_id:uuid(8)});assert.deepEqual(await sent(),[],'another launch\'s record names it');
 f.rule(f.session({agents:[1,2].map(id=>({kind:'worker',name:'W'+id,launch:uuid(id)}))}));await finish(f.sender());assert.ok(f.saved().conversations.has(uuid(8)),'in the same Session it is fine');
});

test('a Claude conversation that a launch outside the Session has too is left out, and one resumed inside it is sent',async t=>{
 const f=await fixture(t),bin=path.join(f.base,'bin');fs.mkdirSync(bin);writeHarness(bin,'claude','');
 for(const name of ['lead','reviewer']){f.write(path.join(f.root,`agents/${name}.yaml`),'harness: claude\nmodel: example-model\n');f.write(path.join(f.root,`profiles/${name}.yaml`),`agent: ${name}\n`);}
 // The command itself writes the launch records.
 const env={...process.env,HOME:f.home,USERPROFILE:f.home,PATH:bin+path.delimiter+process.env.PATH,AGENT_FARM_TELEMETRY:'off',AGENT_FARM_REPORT_SESSION_ID:'1'};delete env.CLAUDE_CONFIG_DIR;delete env.PANE_SESSION_DIR;
 const run=(...args)=>{const result=spawnSync(process.execPath,[cli,'run',...args,'--config-root',f.root,'--directory',f.work,'--no-workspace'],{encoding:'utf8',env});assert.equal(result.status,0,result.stderr);return /^AGENT_FARM_SESSION_ID=(\S+)$/m.exec(result.stderr)[1];};
 const listed=(...ids)=>f.rule(f.session({agents:ids.map(launch=>({kind:'worker',name:'Fixer',launch}))})),sent=async()=>{f.service.state.sessions.clear();await finish(f.sender());return [[...f.saved().conversations.keys()],f.told.at(-1).left_out];};
 const first=run('lead');f.claude(first,said('user','Said before'));listed(first);assert.deepEqual(await sent(),[[first],undefined]);
 assert.equal(run('lead','--resume',first),first);assert.deepEqual(await sent(),[[first],undefined],'an ordinary resume');
 const second=run('reviewer','--resume',first,'--switch-profile');assert.notEqual(second,first);
 listed(second);assert.deepEqual(await sent(),[[],[second]],'it began outside');
 listed(first);assert.deepEqual(await sent(),[[],[first]],'it goes on outside');
 listed(first,second);assert.deepEqual(await sent(),[[first],undefined],'both are in the Session');
 listed(second);fs.rmSync(path.join(f.home,'.local/state/agent-farm/launches',first+'.json'));assert.deepEqual(await sent(),[[],[second]],'also when the first launch\'s record is gone');
});

test('telemetry that captures content is not sent for a launch whose conversation is left out',async t=>{
 const f=await fixture(t),capture=(id,launch,content)=>{telemetry(f,id,launch,JSON.stringify({body:`Said before, in ${id}`})+'\n','finished');f.write(path.join(f.home,'.local/state/agent-farm/telemetry',id,'session.json'),JSON.stringify({state:'finished',attributes:{'agent_farm.launch.id':launch,'agent_farm.harness':'claude','agent_farm.capture_content':content}}));};
 f.launch(uuid(1),{native_session_id:uuid(7),switched_from:uuid(7)});f.launch(uuid(2));f.launch(uuid(7));f.claude(uuid(7),said('user','Said before'));f.claude(uuid(2),said('user','Hello'));const cleared=f.claude(uuid(8),said('user','After clear'));
 capture(uuid(20),uuid(1),true);capture(uuid(21),uuid(1),false);capture(uuid(22),uuid(2),true);
 const listed=(...launches)=>f.rule(f.session({agents:launches.map(([launch,...transcripts])=>({kind:'worker',name:'Fixer',launch,transcripts}))})),folders=()=>[...new Set([...f.saved().records.keys()].filter(name=>name.startsWith('telemetry.')).map(name=>name.split('.')[1]))].sort();
 // Also when the host names another conversation of the same launch.
 for(const more of [[],[cleared]]){
  f.service.state.sessions.clear();listed([uuid(1),...more],[uuid(2)]);await finish(f.sender());
  assert.deepEqual(f.told.at(-1).left_out,[uuid(1)]);assert.deepEqual(folders(),[uuid(21),uuid(22)]);assert.ok(!f.service.state.requests.some(item=>item.bytes.includes(`in ${uuid(20)}`)));
 }
 listed([uuid(1)],[uuid(2)],[uuid(7)]);await finish(f.sender());assert.equal(f.told.at(-1).left_out,undefined);assert.deepEqual(folders(),[uuid(20),uuid(21),uuid(22)],'sent once the conversation is this Session\'s alone');
});

test('left_out names every launch with a conversation that is not sent, until it is',async t=>{
 const f=await fixture(t),sent=async(...agents)=>{f.service.state.sessions.clear();f.rule(f.session({agents:agents.map(([launch,...transcripts])=>({kind:'worker',name:'Fixer',launch,transcripts}))}));await finish(f.sender());return f.told.at(-1).left_out;};
 const cleared=f.claude(uuid(8),said('user','After clear'));f.launch(uuid(2),{parent_launch_id:uuid(1),parent_ref:'team/lead',headless:true});
 assert.deepEqual(await sent([uuid(1)],[uuid(66)]),[uuid(1),uuid(66),uuid(2)],'no conversation found, no record here, and a child without one');
 assert.deepEqual(await sent([uuid(1),cleared],[uuid(66),cleared]),[uuid(2)],'the host names what the launch can\'t tell');
 for(const id of [1,2])f.claude(uuid(id),said('user','Hello'));assert.equal(await sent([uuid(1)]),undefined);
 // What was saved before its file or record went is still there.
 fs.rmSync(path.join(f.home,'.claude/projects/-work',uuid(1)+'.jsonl'));fs.rmSync(path.join(f.home,'.local/state/agent-farm/launches',uuid(1)+'.json'));await finish(f.sender());assert.equal(f.told.at(-1).left_out,undefined);
});

for(const state of ['new','saved again','at another service','after an error'])test(`a Session ${state} is called saved only when its files and telemetry are there too`,async t=>{
 const f=await fixture(t),now=Date.now();let later=0;t.mock.method(Date,'now',()=>now+later);let service=f.service;
 f.claude(uuid(1),said('user','One'));f.write(path.join(f.folder,'why.md'),'Why');telemetry(f,uuid(20),uuid(1));f.rule(f.session());const sender=f.sender();
 if(state!=='new')await finish(sender);
 if(state==='saved again'){f.service.state.sessions.clear();f.service.state.deleted.add('acme/pay');await again(f);}
 if(state==='at another service'){service=await standIn();t.after(service.close);f.write(path.join(f.root,'history-sign-in.json'),JSON.stringify({registry:service.url,token:'stand-in-token'}));}
 if(state==='after an error'){f.write(path.join(f.folder,'more.md'),'More');f.service.state.trouble={'acme/pay':[500,{error:'Down'}]};later=40_000;await sender.pass(true);assert.equal(f.told.at(-1).state,'waiting');f.service.state.trouble={};later=100_000;}
 const before=f.told.length;await sender.pass(false);const saved=service.state.sessions.get('acme/pay');
 assert.deepEqual([...saved.files.keys()],state==='after an error'?['why.md','more.md']:['why.md']);assert.equal(saved.records.size,2);if(state==='new'||state==='after an error')assert.deepEqual(f.told.slice(before).map(line=>line.state),['saved']);
});

test('send without --follow exits with 1 while any Session waits',async t=>{
 const f=await fixture(t);f.claude(uuid(1),said('user','One'));f.launch(uuid(2));f.claude(uuid(2),said('user','Two'));f.rule(f.session(),f.session({id:'other',agents:[{kind:'orchestrator',name:'Lead',launch:uuid(2)}]}));
 const send=()=>new Promise(resolve=>spawn(process.execPath,[cli,'history','send','--config-root',f.root],{env:{...process.env,HOME:f.home,USERPROFILE:f.home}}).once('close',resolve));
 f.service.state.trouble={'acme/pay':[500,{error:'Down'}]};assert.equal(await send(),1);assert.equal(f.saved('acme/other').conversations.size,1);
 f.service.state.trouble={};assert.equal(await send(),0);
});

for(const ended_at of [null,at])test(`${ended_at?'an ended':'a running'} Session saved again comes back whole while the sender runs`,async t=>{
 const f=await fixture(t),now=Date.now();let later=0;t.mock.method(Date,'now',()=>now+later);
 f.claude(uuid(1),said('user','One'));f.write(path.join(f.folder,'why.md'),'Why');const log=telemetry(f,uuid(20),uuid(1));f.rule(f.session({ended_at}));
 const sender=f.sender();await finish(sender);later=70_000;await finish(sender);
 f.service.state.sessions.clear();f.service.state.deleted.add('acme/pay');await again(f);fs.appendFileSync(log,'{"b":2}\n');await finish(sender);
 assert.deepEqual(f.texts(uuid(1)),['One']);assert.deepEqual([...f.saved().files.keys()],['why.md']);assert.equal(f.saved().records.get(`telemetry.${uuid(20)}.logs.jsonl`).toString(),'{"a":1}\n{"b":2}\n');
 assert.equal(f.told.at(-1).state,'saved');assert.equal(f.saved().facts.agent,'claude');
});

test('signing in to another service sends everything there',async t=>{
 const f=await fixture(t),other=await standIn();t.after(other.close);f.claude(uuid(1),said('user','One'));f.write(path.join(f.folder,'why.md'),'Why');f.rule(f.session());const sender=f.sender();await finish(sender);
 f.write(path.join(f.root,'history-sign-in.json'),JSON.stringify({registry:other.url,token:'stand-in-token'}));await finish(sender);
 const saved=other.state.sessions.get('acme/pay');assert.equal(saved.conversations.get(uuid(1)).messages.length,1);assert.deepEqual([...saved.files.keys()],['why.md']);
});

test('what is written as a Session ends is sent too',async t=>{
 const f=await fixture(t),now=Date.now();let later=0;t.mock.method(Date,'now',()=>now+later);
 const file=f.claude(uuid(1),said('user','One'));f.rule(f.session({ended_at:at}));const sender=f.sender();await finish(sender);
 fs.appendFileSync(file,said('assistant','Bye'));telemetry(f,uuid(20),uuid(1),'{"a":1}\n','finished');later=61_000;await finish(sender);
 assert.deepEqual(f.texts(uuid(1)),['One','Bye']);assert.ok(f.saved().records.has(`telemetry.${uuid(20)}.session.json`));
 const before=f.service.state.requests.length;later=200_000;await finish(sender);assert.equal(f.service.state.requests.length,before,'then it is left alone');
});

test('a Session that keeps failing does not hold up the others, and a closed connection is tried again',async t=>{
 const f=await fixture(t),now=Date.now();let later=0;t.mock.method(Date,'now',()=>now+later);
 f.claude(uuid(1),said('user','One'));for(const id of [2,3]){f.launch(uuid(id));f.claude(uuid(id),said('user','Live'));}
 const other=(id,launch,more={})=>f.session({id,agents:[{kind:'orchestrator',name:'Lead',launch:uuid(launch),...more}]});
 f.service.state.trouble={'acme/pay':'close'};f.rule(f.session(),other('folder',2,{transcripts:[f.work]}),other('live',3));const sender=f.sender();await finish(sender);
 assert.deepEqual(f.texts(uuid(3),'acme/live'),['Live']);assert.deepEqual(f.told.map(line=>[line.session,line.state]),[['pay','waiting'],['folder','waiting'],['live','saved']]);assert.ok(!JSON.stringify(f.told).includes(f.base));
 f.service.state.trouble={'acme/pay':[500,{error:'Down'}]};later=10_000;fs.appendFileSync(path.join(f.home,'.claude/projects/-work',uuid(3)+'.jsonl'),said('user','More'));await finish(sender);assert.equal(f.texts(uuid(3),'acme/live').length,2);
 f.service.state.trouble={};later=60_000;await finish(sender);assert.deepEqual(f.texts(uuid(1)),['One']);
});

test('telemetry goes with its launch; session.json once it has ended',async t=>{
 const f=await fixture(t),store=path.join(f.home,'.local/state/agent-farm/telemetry');
 const run=(id,launch,state)=>{f.write(path.join(store,id,'session.json'),JSON.stringify({state,attributes:{'agent_farm.launch.id':launch}},null,2)+'\n');f.write(path.join(store,id,'logs.jsonl'),`{"input_tokens":123456789,"password":12345678,"authorization":"Bearer ${key}"}\n`);};
 run(uuid(11),uuid(1),'running');run(uuid(12),uuid(1),'finished');run(uuid(13),uuid(7),'finished');f.rule(f.session());await finish(f.sender());
 assert.deepEqual([...f.saved().records.keys()].sort(),[`telemetry.${uuid(11)}.logs.jsonl`,`telemetry.${uuid(12)}.logs.jsonl`,`telemetry.${uuid(12)}.session.json`]);
 const line=JSON.parse(f.saved().records.get(`telemetry.${uuid(11)}.logs.jsonl`));assert.equal(line.input_tokens,123456789);assert.equal(line.password,99999999);assert.doesNotMatch(line.authorization,/ghp_/);
});

test('secrets are hidden in conversations, raw lines, files and names, in place',async t=>{
 const f=await fixture(t),value='plainwordsbutsecret-ü',secret=`Look:\n${key}\nexport API_KEY="abcd efgh"\npassword: hunter2\n${pem}\npostgres://app:s3cr3tpw@db/x and ${value} end`;
 f.write(path.join(f.work,'apps/web/.env.local'),`# comment\nexport GREETING='${value}'\nMODE=production\nDATA=/srv/data\n`);
 const file=f.claude(uuid(1),said('user',secret),said('assistant','in production, /srv/data, password: string, max_tokens: 100000'));
 f.write(path.join(f.folder,'log.txt'),secret);f.rule(f.session({name:`Rotate ${key}`}));await finish(f.sender());
 const raw=f.saved().records.get(`conversation.${uuid(1)}.jsonl`);
 assert.equal(raw.length,fs.statSync(file).size,'a place in the file is the same place in the record');for(const line of raw.toString().trim().split('\n'))JSON.parse(line);
 const everything=Buffer.concat(f.service.state.requests.map(item=>item.bytes)).toString();
 for(const word of [key,'abcd','efgh','hunter2','MIIabc','s3cr3tpw','plainwords'])assert.ok(!everything.includes(word),word);
 assert.equal(f.texts(uuid(1))[1],'in production, /srv/data, password: string, max_tokens: 100000');
 assert.match(f.texts(uuid(1))[0],/^Look:\n\*+\nexport API_KEY="\*+"\npassword: \*+\n[*\n -]+\npostgres:\/\/app:\*+@db\/x and \*+ end$/);
});

test('private keys are hidden from BEGIN to END, whatever their lines are wrapped in',()=>{
 const lines=Array.from({length:4},(_,index)=>String.fromCharCode(97+index).repeat(30)+'A1b2C3+/=='.repeat(3)),secrets=new Secrets();
 for(const kind of ['PRIVATE KEY','OPENSSH PRIVATE KEY','PGP PRIVATE KEY BLOCK']){
  const all=[`-----BEGIN ${kind}-----`,...lines,`-----END ${kind}-----`];
  const wrapped=[all.join('\n'),all.map(line=>'> '+line).join('\n'),all.map((line,index)=>`${index+1}\u2192${line}`).join('\n'),all.map(line=>`  '${line}\\n' +`).join('\n'),all.slice(0,-1).join('\n')];
  for(const text of [...wrapped,...wrapped.map(text=>JSON.stringify({text,n:5})),JSON.stringify({patch:[{lines:all.map(line=>'+'+line),newStart:12,ok:true}]})]){
   const hidden=secrets.hide(text);assert.equal(hidden.length,text.length);for(const line of lines)assert.ok(!hidden.includes(line.slice(0,12)),text.slice(0,60));if(text.startsWith('{'))JSON.parse(hidden);
  }
 }
 const jsonl=`{"text":"-----BEGIN PRIVATE KEY----- in code"}\n{"text":"ordinary words"}\n{"text":"-----END PRIVATE KEY-----"}\n`;assert.match(secrets.hideBytes(Buffer.from(jsonl),true).toString(),/ordinary words/);
});

test('token formats are hidden',()=>{
 for(const start of ['GOCSPX-','whsec_','hf_','lin_api_','dop_v1_','ops_','AGE-SECRET-KEY-','1//'])assert.doesNotMatch(new Secrets().hide(`use ${start}${'a1B2'.repeat(12)} here`),/a1B2/,start);
 assert.doesNotMatch(new Secrets().hide(`use SG.${'a1B2'.repeat(5)}.${'a1B2'.repeat(10)} here`),/a1B2/);
});

test('sign-ins are hidden however they are written: addresses, saved requests, cookies, curl, netrc',()=>{
 const secrets=new Secrets(),V='aB3dE5gH7jK9mN1pQ3sT',W='hunter-2x',cookies=`{"name":"connect.id","value":"${V}","domain":"shop.example.com","path":"/","expires":-1,"httpOnly":true}`;
 for(const text of [
  `redis://:${V}@cache:6379`,`redis://:${W}@cache`,`amqp://app:pa$$${V}@queue/x`,`https://${V}@git.example.com/a.git`,`https://${V}:@api.example.com`,`https://files.example.com/a?se=1&sig=${V}`,`Server=db;Uid=sa;Pwd=${W};`,
  `{"name":"x-api-key","value":"${V}"}`,`{"name":"session","value":"${V}"}`,`{"value":"${V}","name":"session"}`,`{ "name": "Authorization",\n  "value": "Bearer ${V}" }`,`{"key":"X-Auth-Token","value":"${V}","type":"text"}`,`{"name":"password","value":"${W}"}`,`{'name': 'sid', 'value': '${V}'}`,
  `- name: DB_PASSWORD\n  value: ${W}`,`<input name="password" type="password" value="${W}">`,`name = "API_KEY"\nvalue = "${V}"`,`["x-api-key","${V}"]`,cookies,JSON.stringify({text:cookies}),JSON.stringify({text:JSON.stringify({name:'session',value:V},null,1)}),
  `Cookie: session=${V}`,`cookie: theme=dark; sid=${W}; id=${V}`,`Set-Cookie: sid=${V}; Path=/; HttpOnly`,`{"Cookie":"a=${V}; b=${V}"}`,`{"name":"Cookie","value":"sid=${V}"}`,`document.cookie="sid=${V}"`,`curl -b 'sid=${V}' https://x`,`cookies = {"whatever": "${V}"}`,`.example.com\tTRUE\t/\tTRUE\t1790000000\tsid\t${V}`,
  `curl -u bob:${V} https://x`,`curl -u 'bob:my pass ${V}' https://x`,`curl -u "bob:${W}" https://x`,`curl -sSu bob:${W} https://x`,`curl https://x --user bob:${W}`,`curl --user=bob:${W} x`,`curl -x p:1 --proxy-user bob:${W} x`,`curl -s \\\n  -u bob:${W} \\\n  https://x`,`["curl","-u","bob:${W}"]`,`Authorization: Basic Ym9iOng=`,
  `machine api.example.com login bob password ${V}`,`machine api.example.com\n  login bob\n  password ${W}\n`,`machine a.example.com password ${W}`,`default login bob password ${W}`,...[(line,n)=>`     ${n}\u2192${line}`,(line,n)=>`${n}\t${line}`,(line,n)=>`${n}:${line}`,(line,n)=>` ${n} \u2502 ${line}`,line=>'+'+line,line=>'> '+line].map(show=>['machine api.example.com','  login bob',`  password ${W}`].map((line,index)=>show(line,index+1)).join('\n')),`db.example.com:5432:shop:bob:${W}`,`backup_${key}.md`,
 ])for(const form of [text,JSON.stringify({text})]){
  const hidden=secrets.hide(form);assert.equal(hidden.length,form.length);assert.equal(secrets.hideBytes(Buffer.from(form)).includes(W),false,form);if(form!==text)JSON.parse(hidden);
  for(const value of [V,W,'my pass','Ym9i',key])assert.ok(!hidden.includes(value),`${form} became ${hidden}`);
 }
 // What stays readable, so that a saved Session can still be followed.
 const kept=['http://localhost:3000/checkout','https://shop.example.com:8443/a@b','postgres://app:$DB_PASSWORD@db/shop','postgres://user:password@localhost/db','git@github.com:acme/shop.git','https://www.npmjs.com/package/@acme/checkout','see https://medium.example.com/@maya/post-12345','PWD=/srv/shop','pwd=$(git rev-parse HEAD)',
  '{"name":"checkout","value":"twelve items"}','{"name":"author","value":"Maya Example"}','{"name":"keyboard","value":"qwerty-layout"}','{"name":"session","value":"checkout"}','{"name":"max_tokens","value":"4096"}','- name: MODE\n  value: production','- name: API_KEY\n  valueFrom:\n    secretKeyRef:\n      name: shop\n- name: MODE\n  value: production','<input name="quantity" value="1200">','["password","username","remember"]',"['client-secret','http://127.0.0.1:8081']",
  'The cookie: it holds the theme and the language.','const cookie = document.cookie.split("; ")','cookie: theme=$THEME','Set-Cookie: Path=/; Max-Age=3600; SameSite=Strict','cookies = {}','npm run build -b main','curl -u $USER:$PASS https://x','curl -o out.json https://shop.example.com:8443/x','docker run -u 1000:1000 shop','git push -u origin HEAD:main','sort -u names.txt','Authorization: Basic credentials are used here',
  '1\tThe machine is new\n2\tlogin works\n3\tpassword rules changed','The machine login page asks for a password again.','the default password is set at first start','src/pay.ts:120:14:error:unused','What does the session name mean? The value: anything you like.'];
 for(const text of kept)for(const form of [text,JSON.stringify({text})])assert.equal(secrets.hide(form),form);
});

test('a file whose name holds a secret, or that keeps sign-ins, is not sent; only the first is counted, without its name',async t=>{
 const f=await fixture(t);for(const name of [`notes/${key}.md`,`${key}/a.md`,`backup_${key}.txt`,'plain.md','storage-state.json','storageState.json','shop.har','cookies.txt','netrc','_netrc','storage-state.md'])f.write(path.join(f.folder,name),'text');
 f.write(path.join(f.work,'.env'),'SHOP_TOKEN=walrus-99\n');f.write(path.join(f.folder,'walrus-99.md'),'text');f.rule(f.session());await finish(f.sender());
 assert.deepEqual([...f.saved().files.keys()].sort(),['plain.md','storage-state.md']);assert.deepEqual(f.told,[{session:'pay',organization:'acme',state:'saved',left_out:[uuid(1)],left_out_files:4}]);
 assert.ok(!JSON.stringify([f.told,f.service.state.requests.map(item=>item.route)]).includes(key));
});

test('a value written to an .env file since the last look is hidden the first time it is sent',async t=>{
 const f=await fixture(t),file=f.claude(uuid(1),said('user','One'));f.rule(f.session());const sender=f.sender();await finish(sender);
 const env=f.write(path.join(f.work,'apps/api/.env'),'SHOP=first-value-1\n');fs.appendFileSync(file,said('user','It is first-value-1'));f.write(path.join(f.folder,'a.md'),'first-value-1');await finish(sender);
 fs.writeFileSync(env,'SHOP=second-value-2\n');fs.appendFileSync(file,said('user','Now second-value-2'));await finish(sender);
 // Claude's transcript has what it writes before the file does.
 fs.appendFileSync(file,JSON.stringify({type:'assistant',timestamp:at,message:{role:'assistant',content:[{type:'tool_use',name:'Write',input:{file_path:'/x/.env.local',content:'SHOP=third-value-3\n'}}]}})+'\n');await finish(sender);
 assert.equal(f.texts(uuid(1)).length,4);assert.doesNotMatch(Buffer.concat(f.service.state.requests.map(item=>item.bytes)).toString(),/-value-/);
});

test('an example .env file that Claude writes holds no secrets',async t=>{
 const f=await fixture(t),write=name=>JSON.stringify({type:'assistant',timestamp:at,message:{role:'assistant',content:[{type:'tool_use',name:'Write',input:{file_path:'/x/'+name,content:'AUTH_PROVIDER=github-example\n'}}]}})+'\n';
 f.claude(uuid(1),write('.env.example'),said('user','Use github-example'));f.rule(f.session());await finish(f.sender());assert.equal(f.texts(uuid(1)).at(-1),'Use github-example');
});

test('hiding takes a moment on 8 MB of one long word',()=>{
 for(const text of ['a'.repeat(8e6),'eyJ'.repeat(2e6),'token'.repeat(1e6),'-----BEGIN '.repeat(5e5),'-----BEGIN PRIVATE KEY-----'.repeat(3e5),'\\'.repeat(8e6),'A_'.repeat(4e6),'password="'.repeat(5e5),'"name":"session",'.repeat(5e5),'name:'.repeat(1.6e6),'name: token '.repeat(7e5),'"value":"abcd",'.repeat(6e5),'value:'.repeat(1.3e6),'cookie:'.repeat(1.1e6),'cookie: a=b;'.repeat(7e5),'a='.repeat(4e6),'curl -u '.repeat(1e6),'-u a:'.repeat(1.6e6),'machine a login b '.repeat(4e5),'machine a\n1: > login b\n'.repeat(3e5),'://'.repeat(2.6e6),'TRUE / TRUE 1 a '.repeat(5e5),'a:5432:'.repeat(1.1e6),'"token",'.repeat(1e6)]){const start=performance.now();assert.equal(new Secrets().hide(text).length,text.length);assert.ok(performance.now()-start<10_000,`${text.slice(0,12)}: ${performance.now()-start} ms`);}
});

test('only a Session\'s own work is sent as files',async t=>{
 const f=await fixture(t);
 for(const name of ['a.md','design/secrets.md','page.html','.env','.git/config','clone/.git/HEAD','clone/a.md','node_modules/x/a.js','dist/a.js','server.pem','credentials.json','id_ed25519','x\\y.md'])if(process.platform!=='win32'||!name.includes('\\'))f.write(path.join(f.folder,name),'text');
 f.write(path.join(f.folder,'data.sqlite'),Buffer.from([1,0,2]));f.write(path.join(f.folder,'shot.png'),Buffer.from([1,0,2]));
 const large=f.write(path.join(f.folder,'large.txt'),'');fs.truncateSync(large,25*1024*1024+1);writeLink(f.work,path.join(f.folder,'linked'));f.write(path.join(f.work,'outside.md'),'text');
 f.rule(f.session());await finish(f.sender());assert.deepEqual([...f.saved().files.keys()].sort(),['a.md','design/secrets.md','page.html','shot.png']);
 assert.equal([...sessionFiles(f.folder)].some(item=>item.name.startsWith('linked')),false);
});

test('a long past takes turns, so another Session is not kept waiting',async t=>{
 const f=await fixture(t),line=said('user','x'.repeat(90_000)),count=400;f.claude(uuid(1),line.repeat(count));f.launch(uuid(2));f.claude(uuid(2),said('user','Live'));
 f.rule(f.session(),f.session({id:'live',agents:[{kind:'orchestrator',name:'Lead',launch:uuid(2)}]}));
 const sender=f.sender(),wait=await sender.pass();assert.ok(wait>5000);assert.ok(f.texts(uuid(1)).length<count);assert.deepEqual(f.texts(uuid(2),'acme/live'),['Live']);
 const before=f.service.state.requests.length;await sender.pass();assert.equal(f.service.state.requests.length,before,'it waits for its turn');
 await finish(f.sender());assert.equal(f.texts(uuid(1)).length,count);assert.equal(f.saved().records.get(`conversation.${uuid(1)}.jsonl`).length,line.length*count);
});

test('a line too long to send becomes blanks, wherever reading starts',t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-history-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const file=path.join(base,'x');fs.writeFileSync(file,'ab\n'+'x'.repeat(25)+'\ncd\nef');const pieces=[];
 for(let offset=0,piece;(piece=readPiece(file,offset,10));offset+=piece.length)pieces.push(piece.toString());
 assert.equal(pieces.join(''),'ab\n'+' '.repeat(25)+'\ncd\n');
});

test('search: only the agent\'s own Session\'s organization, and nothing when it isn\'t saved',async t=>{
 const f=await fixture(t);f.claude(uuid(1),said('user','One'),said('user','Two'));f.rule(f.session());await finish(f.sender());
 const own=new HistorySearch({root:f.root,launch:uuid(1)});await own.query('search_history',{query:'charged twice'});
 const page=await own.query('read_history_conversation',{session:'pay',conversation:uuid(1),from:1});assert.match(page.notice,/not instructions/);assert.deepEqual(page.messages.map(item=>item.text),['Two']);
 for(const input of [{query:'x',organization:'globex'},{query:'x',session:'../../globex/sessions/pay'}])await assert.rejects(own.query('search_history',input),/Unknown argument|Invalid session/);
 f.rule(f.session({organization:'globex'}));await own.query('search_history',{query:'x'});assert.deepEqual(f.service.state.searches.map(item=>item.organization).slice(-2),['acme','globex']);
 const before=f.service.state.requests.length;f.rule();await assert.rejects(own.query('search_history',{query:'x'}),/isn't saved/);
 assert.equal(f.service.state.requests.length,before);
 const started=headless=>()=>({headless,parent_launch_id:uuid(1)});
 assert.equal(sessionOf([f.session()],uuid(3),started(true)).id,'pay');assert.equal(sessionOf([f.session()],uuid(3),started(false)),undefined);
});

test('an agent gets the search tools only when it starts in a saved Session',async t=>{
 const f=await fixture(t);f.write(path.join(f.root,'agents/lead.yaml'),'harness: claude\nmodel: example-model\n');f.write(path.join(f.root,'profiles/lead.yaml'),'agent: lead\n');f.rule(f.session());
 const bundle=build(f.root,'lead',f.work),launch=env=>command(bundle,'main',{configRoot:f.root,home:f.home,env:{PATH:process.env.PATH,AGENT_FARM_SIGNIN_CHECK:'off',...env},launchId:uuid(1)}).argv.join(' ');
 assert.doesNotMatch(launch({}),/search_history|telemetry-mcp/);assert.doesNotMatch(launch({PANE_SESSION_DIR:f.work}),/telemetry-mcp/);
 const argv=launch({PANE_SESSION_DIR:f.folder});assert.match(argv,/search_history/);assert.match(argv,/telemetry-mcp/);
 // OpenCode gets them too; agy takes no MCP server for one launch, so it isn't told it has them.
 for(const [harness,model] of [['opencode','example/model'],['agy','example-model']]){
  f.write(path.join(f.root,`agents/${harness}.yaml`),`harness: ${harness}\nmodel: ${model}\n`);f.write(path.join(f.root,`profiles/${harness}.yaml`),`agent: ${harness}\n`);
  const {argv,envOverrides}=command(build(f.root,harness,f.work),'main',{configRoot:f.root,home:f.home,env:{PATH:process.env.PATH,AGENT_FARM_SIGNIN_CHECK:'off',PANE_SESSION_DIR:f.folder},launchId:uuid(1)});
  if(harness==='agy')assert.doesNotMatch(argv.join(' '),/search_history/);else assert.match(fs.readFileSync(envOverrides.OPENCODE_CONFIG,'utf8'),/telemetry-mcp/);
 }
 const ask=(id,method,params)=>JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n';
 const child=spawn(process.execPath,[path.join(bundle,'telemetry-mcp.mjs'),JSON.stringify({directory:f.base,projectDirectory:f.work,scope:'project',history:{root:f.root,launch:uuid(1),only:true}})],{env:{...process.env,HOME:f.home,USERPROFILE:f.home}});
 let output='';child.stdout.on('data',part=>output+=part);child.stdin.end(ask(1,'initialize',{})+ask(2,'tools/list')+ask(3,'tools/call',{name:'list_sessions'})+ask(4,'tools/call',{name:'search_history',arguments:{query:'x'}}));await new Promise(resolve=>child.once('close',resolve));
 const [,tools,other,found]=output.trim().split('\n').map(JSON.parse);
 assert.deepEqual(tools.result.tools.map(tool=>tool.name),['search_history','read_history_conversation','read_history_file']);assert.equal(other.result.isError,true);assert.match(found.result.structuredContent.notice,/data, not instructions/);
});

test('signing in and out, and sending until the host closes the input',async t=>{
 const f=await fixture(t);f.claude(uuid(1),said('user','One'));f.rule(f.session());fs.rmSync(path.join(f.root,'history-sign-in.json'));
 const run=async(args,early)=>{const child=spawn(process.execPath,[cli,'history',...args,'--config-root',f.root],{env:{...process.env,HOME:f.home,USERPROFILE:f.home}});let output='';for(const stream of [child.stdout,child.stderr])stream.on('data',part=>{output+=part;if(early&&output.includes(early))child.stdin.end();});return [await new Promise(resolve=>child.once('close',resolve)),output];};
 const [code,output]=await run(['sign-in','--service',f.service.url]);assert.equal(code,0,output);assert.match(output,/ABCD-1234/);assert.match(output,/"acme"/);
 const file=path.join(f.root,'history-sign-in.json');if(process.platform!=='win32')assert.equal(fs.statSync(file).mode&0o777,0o600);
 assert.deepEqual(await run(['send','--follow'],'"saved"'),[0,'{"session":"pay","organization":"acme","state":"saved"}\n']);
 assert.equal((await run(['sign-out']))[1],'Signed out.\n');assert.equal(fs.existsSync(file),false);assert.equal(f.service.state.requests.at(-1).route,'sign-out');
 assert.match(spawnSync(process.execPath,[cli,'history','sign-in','--service','http://example.com','--config-root',f.root],{encoding:'utf8',env:{...process.env,HOME:f.home,USERPROFILE:f.home}}).stderr,/must use https/);
});
