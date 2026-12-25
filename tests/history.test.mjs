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
import {writeLink} from './harness.mjs';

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
 const again=spawn(process.execPath,[cli,'history','again','pay','--config-root',f.root],{env:{...process.env,HOME:f.home}});assert.equal(await new Promise(resolve=>again.once('close',resolve)),0);
 await finish(f.sender());assert.deepEqual(f.texts(uuid(1)),['One','Two']);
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

test('a Codex conversation is sent only when no other launch could have begun it',async t=>{
 const f=await fixture(t),codex_home=path.join(f.base,'codex'),codex={harness:'codex',codex_home};
 const rollout=(id,time)=>f.write(path.join(codex_home,'sessions/2026/11/12',`rollout-x-${id}.jsonl`),[
  {type:'session_meta',timestamp:time,payload:{id,cwd:f.work,timestamp:time}},{type:'turn_context',timestamp:time,payload:{model:'example-codex'}},
  {type:'response_item',timestamp:time,payload:{type:'message',role:'user',content:[{type:'input_text',text:'<environment_context>x'}]}},
  {type:'response_item',timestamp:time,payload:{type:'message',role:'user',content:[{type:'input_text',text:'Add a key'}]}},
  {type:'response_item',timestamp:time,payload:{type:'function_call',name:'shell',arguments:'{"cmd":"ls"}'}},{type:'response_item',timestamp:time,payload:{type:'function_call_output',output:'a.ts'}},
 ].map(line=>JSON.stringify(line)+'\n').join(''));
 f.launch(uuid(1),codex);rollout(uuid(9),'2026-11-12T10:00:03.000Z');f.rule(f.session());await finish(f.sender());
 assert.deepEqual(f.texts(uuid(9)),['Add a key','shell: {"cmd":"ls"}','a.ts']);assert.equal(f.saved().facts.model,'example-codex');
 f.service.state.sessions.clear();f.launch(uuid(2),{...codex,started_at:'2026-11-12T09:59:59.000Z'});await finish(f.sender());
 assert.equal(f.saved().conversations.size,0);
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
 assert.match(f.texts(uuid(1))[0],/^Look:\n\*+\nexport API_KEY="\*+"\npassword: \*+\n[*\n]+\npostgres:\/\/app:\*+@db\/x and \*+ end$/);
});

test('hiding takes a moment on 8 MB of one long word',()=>{
 for(const text of ['a'.repeat(8e6),'eyJ'.repeat(2e6),'token'.repeat(1e6),'-----BEGIN '.repeat(5e5),'\\'.repeat(8e6),'A_'.repeat(4e6),'password="'.repeat(5e5)]){const start=performance.now();assert.equal(new Secrets().hide(text).length,text.length);assert.ok(performance.now()-start<10_000,`${text.slice(0,12)}: ${performance.now()-start} ms`);}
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
 const ask=(id,method,params)=>JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n';
 const child=spawn(process.execPath,[path.join(bundle,'telemetry-mcp.mjs'),JSON.stringify({directory:f.base,projectDirectory:f.work,scope:'project',history:{root:f.root,launch:uuid(1),only:true}})],{env:{...process.env,HOME:f.home}});
 let output='';child.stdout.on('data',part=>output+=part);child.stdin.end(ask(1,'initialize',{})+ask(2,'tools/list')+ask(3,'tools/call',{name:'list_sessions'})+ask(4,'tools/call',{name:'search_history',arguments:{query:'x'}}));await new Promise(resolve=>child.once('close',resolve));
 const [,tools,other,found]=output.trim().split('\n').map(JSON.parse);
 assert.deepEqual(tools.result.tools.map(tool=>tool.name),['search_history','read_history_conversation','read_history_file']);assert.equal(other.result.isError,true);assert.match(found.result.structuredContent.notice,/data, not instructions/);
});

test('signing in and out, and sending until the host closes the input',async t=>{
 const f=await fixture(t);f.claude(uuid(1),said('user','One'));f.rule(f.session());fs.rmSync(path.join(f.root,'history-sign-in.json'));
 const run=async(args,early)=>{const child=spawn(process.execPath,[cli,'history',...args,'--config-root',f.root],{env:{...process.env,HOME:f.home}});let output='';for(const stream of [child.stdout,child.stderr])stream.on('data',part=>{output+=part;if(early&&output.includes(early))child.stdin.end();});return [await new Promise(resolve=>child.once('close',resolve)),output];};
 const [code,output]=await run(['sign-in','--service',f.service.url]);assert.equal(code,0,output);assert.match(output,/ABCD-1234/);assert.match(output,/"acme"/);
 const file=path.join(f.root,'history-sign-in.json');if(process.platform!=='win32')assert.equal(fs.statSync(file).mode&0o777,0o600);
 assert.deepEqual(await run(['send','--follow'],'"saved"'),[0,'{"session":"pay","organization":"acme","state":"saved"}\n']);
 assert.equal((await run(['sign-out']))[1],'Signed out.\n');assert.equal(fs.existsSync(file),false);assert.equal(f.service.state.requests.at(-1).route,'sign-out');
 assert.match(spawnSync(process.execPath,[cli,'history','sign-in','--service','http://example.com','--config-root',f.root],{encoding:'utf8',env:{...process.env,HOME:f.home}}).stderr,/must use https/);
});
