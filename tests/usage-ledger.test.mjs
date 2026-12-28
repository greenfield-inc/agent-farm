import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import {Ledger} from '../dist/usage-ledger.js';
import {fileURLToPath} from 'node:url';

const cli=fileURLToPath(new URL('../dist/cli.js',import.meta.url));
const sentinel='SENTINEL-do-not-ledger-7f3a';
const allowed=['v','ts','machine','machine_name','source','provider','plan','model','harness','profile','launch','session','project','key','in','out','cache_read','cache_write_5m','cache_write_1h','reasoning','cost_usd'];
const attributes=values=>Object.entries(values).map(([key,value])=>({key,value:typeof value==='number'?{intValue:String(value)}:{stringValue:String(value)}}));
const jsonl=(file,rows)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,rows.map(r=>JSON.stringify(r)).join('\n')+'\n');};

function fixture(){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'af-usage-')),root=path.join(home,'config'),store=path.join(home,'store');
  fs.mkdirSync(root);
  const env={...process.env,HOME:home,USERPROFILE:home};
  for(const key of ['CLAUDE_CONFIG_DIR','CODEX_HOME','AGENT_FARM_NATIVE_CODEX_HOME','ORCHESTRA_NATIVE_CODEX_HOME'])delete env[key];
  const run=(...args)=>{const r=spawnSync(process.execPath,[cli,'usage',...args,'--config-root',root],{env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
  const ledger=()=>{
    const usage=path.join(home,'.local/state/agent-farm/usage'),machine=JSON.parse(fs.readFileSync(path.join(usage,'machine.json'),'utf8')).id;
    return fs.readdirSync(path.join(usage,machine)).filter(n=>n.endsWith('.jsonl')).flatMap(n=>fs.readFileSync(path.join(usage,machine,n),'utf8').trim().split('\n').map(l=>JSON.parse(l)));
  };
  const session=(id,harness,records,state='finished')=>{
    fs.mkdirSync(path.join(store,id),{recursive:true});
    fs.writeFileSync(path.join(store,id,'session.json'),JSON.stringify({id,startTimeUnixNano:'1',state,attributes:{'agent_farm.harness':harness,'agent_farm.profile':'team/builder','agent_farm.launch.id':'launch-'+harness,'agent_farm.project.directory':'/work/widgets/.git','process.working_directory':'/work/widgets/worktrees/'+sentinel}}));
    jsonl(path.join(store,id,'logs.jsonl'),[{resourceLogs:[{resource:{attributes:[]},scopeLogs:[{logRecords:records.map(a=>({timeUnixNano:'0',attributes:attributes(a)}))}]}]}]);
  };
  return {home,root,store,env,run,ledger,session};
}

test('usage index turns Claude and Codex telemetry into rows once, with Codex input net of cached input',()=>{
  const f=fixture();
  f.session('11111111-1111-4111-8111-111111111111','claude',[
    {'event.name':'user_prompt',prompt:sentinel,'event.timestamp':'2026-11-30T23:59:00.000Z'},
    {'event.name':'api_request','event.timestamp':'2026-11-30T23:59:59.000Z',request_id:'req_A','session.id':'claude-1',model:'claude-opus-5-6','anthropic.plan':'max',input_tokens:12,output_tokens:340,cache_read_tokens:9000,cache_creation_tokens:700,cache_creation_5m_tokens:200,cache_creation_1h_tokens:500,cost_usd:'0.25','organization.id':'org-secret'}
  ]);
  f.session('22222222-2222-4222-8222-222222222222','codex',[
    {'event.name':'codex.user_prompt',prompt:sentinel,'conversation.id':'codex-1','event.timestamp':'2026-12-01T00:00:00.000Z'},
    {'event.name':'codex.sse_event','event.kind':'response.completed','event.timestamp':'2026-12-01T00:00:01.000Z','conversation.id':'codex-1',model:'gpt-6.2-sol',input_token_count:48430,cached_token_count:42112,cache_write_token_count:0,output_token_count:303,reasoning_token_count:40},
    {'event.name':'codex.sse_event','event.kind':'response.output_text.delta','event.timestamp':'2026-12-01T00:00:01.500Z','conversation.id':'codex-1',delta:sentinel}
  ],'running');

  const first=f.run('index','--directory',f.store);
  assert.equal(first.added,2);
  assert.equal(first.telemetry.unfinished,1);
  const rows=f.ledger();
  const claude=rows.find(r=>r.harness==='claude'),codex=rows.find(r=>r.harness==='codex');
  assert.deepEqual({...claude,machine:undefined,machine_name:undefined},{v:1,ts:'2026-11-30T23:59:59.000Z',machine:undefined,machine_name:undefined,source:'agent-farm',provider:'anthropic',plan:'max',model:'claude-opus-5-6',harness:'claude',profile:'team/builder',launch:'launch-claude',session:'claude-1',project:'widgets',key:'req_A',in:12,out:340,cache_read:9000,cache_write_5m:200,cache_write_1h:500,reasoning:null,cost_usd:0.25});
  assert.deepEqual([codex.in,codex.cache_read,codex.out,codex.reasoning,codex.key,codex.session,codex.plan],[48430-42112,42112,303,40,'codex-1@2026-12-01T00:00:01.000Z','codex-1','unknown']);
  // Rows land in their UTC month.
  const machine=JSON.parse(fs.readFileSync(path.join(f.home,'.local/state/agent-farm/usage/machine.json'),'utf8')).id;
  assert.deepEqual(fs.readdirSync(path.join(f.home,'.local/state/agent-farm/usage',machine)).filter(n=>n.endsWith('.jsonl')).sort(),['2026-11.jsonl','2026-12.jsonl']);

  // The finished session is not read again; the unfinished one is, and adds nothing new.
  const second=f.run('index','--directory',f.store);
  assert.deepEqual([second.added,second.skipped,second.telemetry.already_indexed],[0,1,1]);
  assert.equal(f.ledger().length,2);
});

test('usage import reads transcripts and rollouts, skips what the ledger has, and never copies text',()=>{
  const f=fixture();
  // Already indexed from telemetry: the transcript copy of req_A and every request of Codex conversation codex-af.
  f.session('33333333-3333-4333-8333-333333333333','claude',[{'event.name':'api_request','event.timestamp':'2026-12-02T10:00:00.000Z',request_id:'req_A',model:'claude-opus-5-6','anthropic.plan':'max',input_tokens:1,output_tokens:1}]);
  f.session('44444444-4444-4444-8444-444444444444','codex',[{'event.name':'codex.sse_event','event.kind':'response.completed','event.timestamp':'2026-12-02T10:00:00.000Z','conversation.id':'codex-af',model:'gpt-6.2-sol',input_token_count:10,cached_token_count:0,output_token_count:1}]);
  f.run('index','--directory',f.store);

  const usage=(input,output,read=0,write5=0,write1=0)=>({input_tokens:input,output_tokens:output,cache_read_input_tokens:read,cache_creation_input_tokens:write5+write1,cache_creation:{ephemeral_5m_input_tokens:write5,ephemeral_1h_input_tokens:write1}});
  const repository=path.join(f.home,'repos/widgets');fs.mkdirSync(path.join(repository,'.git'),{recursive:true});
  const projects=path.join(f.home,'.claude/projects/-repos-widgets');
  jsonl(path.join(projects,'claude-2.jsonl'),[
    {type:'user',sessionId:'claude-2',cwd:repository,timestamp:'2026-12-02T09:00:00.000Z',message:{role:'user',content:sentinel}},
    // One response written as two lines: the last line carries the final counts.
    {type:'assistant',requestId:'req_B',sessionId:'claude-2',cwd:repository,timestamp:'2026-12-02T09:00:01.000Z',message:{model:'claude-opus-5-6',content:[{type:'thinking',thinking:sentinel}],usage:usage(3,1,100)}},
    {type:'assistant',requestId:'req_B',sessionId:'claude-2',cwd:repository,timestamp:'2026-12-02T09:00:02.000Z',message:{model:'claude-opus-5-6',content:[{type:'text',text:sentinel}],usage:usage(3,250,100,0,4100)}},
    {type:'assistant',requestId:'req_A',sessionId:'claude-1',cwd:repository,timestamp:'2026-12-02T10:00:00.000Z',message:{model:'claude-opus-5-6',content:[{type:'text',text:sentinel}],usage:usage(1,1)}},
    {type:'assistant',sessionId:'claude-2',timestamp:'2026-12-02T09:00:03.000Z',message:{model:'<synthetic>',content:[{type:'text',text:sentinel}],usage:usage(0,0)}}
  ]);
  // A subagent transcript repeats the parent's request: counted once.
  jsonl(path.join(projects,'claude-2/subagents/agent-x.jsonl'),[{type:'assistant',requestId:'req_B',sessionId:'claude-2',cwd:'/gone/widgets/worktrees/feature',timestamp:'2026-12-02T09:00:02.000Z',message:{model:'claude-opus-5-6',content:[],usage:usage(3,250,100,0,4100)}}]);

  const rateLimits={plan_type:'pro'};
  const tokenCount=(ts,total,last)=>({timestamp:ts,type:'event_msg',payload:{type:'token_count',info:{total_token_usage:{total_tokens:total},last_token_usage:last},rate_limits:rateLimits}});
  const record=(ts,thread,response,u)=>({timestamp:ts,type:'token_usage_record',payload:{thread_id:thread,response_id:response,model:'gpt-6.3-astra',usage:u}});
  const codexUsage={input_tokens:57609,cached_input_tokens:56251,cache_write_input_tokens:0,output_tokens:138,reasoning_output_tokens:12};
  jsonl(path.join(f.home,'.codex/sessions/2026/12/02/rollout-2026-12-02T09-00-00-codex-2.jsonl'),[
    {timestamp:'2026-12-02T09:00:00.000Z',type:'session_meta',payload:{id:'codex-2',cwd:repository,model_provider:'openai',base_instructions:{text:sentinel}}},
    {timestamp:'2026-12-02T09:00:00.100Z',type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:sentinel}]}},
    record('2026-12-02T09:00:01.000Z','codex-2','resp_1',codexUsage),
    tokenCount('2026-12-02T09:00:01.100Z',57747,codexUsage)
  ]);
  // Agent Farm's own Codex home, an old rollout without token_usage_record, and a conversation telemetry already has.
  jsonl(path.join(f.home,'.cache/agent-farm/native-proof/abc/sessions/2026/12/03/rollout-2026-12-03T09-00-00-codex-3.jsonl'),[
    {timestamp:'2026-12-03T09:00:00.000Z',type:'session_meta',payload:{id:'codex-3',cwd:'/elsewhere/not-a-repo',model_provider:'openai'}},
    {timestamp:'2026-12-03T09:00:00.000Z',type:'turn_context',payload:{model:'gpt-6.2-sol'}},
    tokenCount('2026-12-03T09:00:01.000Z',1000,{input_tokens:900,cached_input_tokens:800,output_tokens:100,reasoning_output_tokens:0}),
    tokenCount('2026-12-03T09:00:01.500Z',1000,{input_tokens:900,cached_input_tokens:800,output_tokens:100,reasoning_output_tokens:0}),
    tokenCount('2026-12-03T09:00:02.000Z',1600,{input_tokens:1500,cached_input_tokens:900,output_tokens:100,reasoning_output_tokens:0})
  ]);
  jsonl(path.join(f.home,'.cache/agent-farm/native-proof/abc/sessions/2026/12/02/rollout-2026-12-02T10-00-00-codex-af.jsonl'),[
    {timestamp:'2026-12-02T10:00:00.000Z',type:'session_meta',payload:{id:'codex-af',cwd:repository,model_provider:'openai'}},
    record('2026-12-02T10:00:00.500Z','codex-af','resp_af',{input_tokens:10,cached_input_tokens:0,output_tokens:1})
  ]);

  const result=f.run('import');
  assert.deepEqual([result.added,result.skipped],[4,3]);
  const rows=f.ledger();
  const transcript=rows.filter(r=>r.source==='claude-transcript');
  assert.deepEqual(transcript.map(r=>[r.key,r.ts,r.in,r.out,r.cache_read,r.cache_write_5m,r.cache_write_1h,r.plan,r.profile,r.project,r.session]),[['req_B','2026-12-02T09:00:02.000Z',3,250,100,0,4100,'unknown',null,'widgets','claude-2']]);
  const rollouts=rows.filter(r=>r.source==='codex-rollout').sort((a,b)=>a.ts.localeCompare(b.ts));
  assert.deepEqual(rollouts.map(r=>[r.session,r.key,r.model,r.plan,r.in,r.cache_read,r.out,r.reasoning,r.project]),[
    ['codex-2','resp_1','gpt-6.3-astra','pro',57609-56251,56251,138,12,'widgets'],
    ['codex-3','codex-3@2026-12-03T09:00:01.000Z','gpt-6.2-sol','pro',100,800,100,0,null],
    ['codex-3','codex-3@2026-12-03T09:00:02.000Z','gpt-6.2-sol','pro',600,900,100,0,null]
  ]);
  assert.equal(rows.filter(r=>r.session==='codex-af').length,1);

  assert.equal(f.run('import').added,0);
  for(const row of f.ledger())assert.deepEqual(Object.keys(row),allowed);
  const usageDir=path.join(f.home,'.local/state/agent-farm/usage');
  for(const file of fs.readdirSync(usageDir,{recursive:true}))if(fs.statSync(path.join(usageDir,file)).isFile())assert.ok(!fs.readFileSync(path.join(usageDir,file),'utf8').includes(sentinel),file);
});

test('usage.directory in host settings moves the ledger and is validated',()=>{
  const f=fixture(),target=path.join(f.home,'elsewhere');
  fs.writeFileSync(path.join(f.root,'settings.json'),JSON.stringify({usage:{directory:target}}));
  assert.equal(path.dirname(f.run('index','--directory',f.store).ledger),target);
  fs.writeFileSync(path.join(f.root,'settings.json'),JSON.stringify({usage:{directory:'relative'}}));
  const bad=spawnSync(process.execPath,[cli,'usage','import','--config-root',f.root],{env:f.env,encoding:'utf8'});
  assert.notEqual(bad.status,0);
  assert.match(bad.stderr,/usage supports only directory/);
});

test('usage index retires finished agy and opencode lifecycle sessions without usage rows',()=>{
  const f=fixture();
  f.session('55555555-5555-4555-8555-555555555555','agy',[],'finished');
  f.session('66666666-6666-4666-8666-666666666666','opencode',[],'finished');
  f.session('77777777-7777-4777-8777-777777777777','opencode',[],'running');
  const first=f.run('index','--directory',f.store);
  assert.equal(first.added,0);assert.equal(first.telemetry.unreadable,0);assert.equal(first.telemetry.sessions,3);assert.equal(first.telemetry.unfinished,1);
  const second=f.run('index','--directory',f.store);
  assert.equal(second.telemetry.already_indexed,2);assert.equal(second.telemetry.unreadable,0);assert.equal(second.telemetry.sessions,1);assert.equal(second.telemetry.unfinished,1);
});

test('simultaneous first runs use one persisted machine identity',async t=>{
  const f=fixture();t.after(()=>fs.rmSync(f.home,{recursive:true,force:true}));
  const runs=await Promise.all(Array.from({length:4},()=>promisify(execFile)(process.execPath,[cli,'usage','index','--directory',f.store,'--config-root',f.root],{env:f.env})));
  const saved=JSON.parse(fs.readFileSync(path.join(f.home,'.local/state/agent-farm/usage/machine.json')));
  assert.match(saved.id,/^m_[0-9a-f]{12}$/);
  for(const run of runs)assert.deepEqual(JSON.parse(run.stdout).machine,saved);
});

test('closing a ledger preserves a successor lock even under the same PID',t=>{
  const f=fixture();t.after(()=>fs.rmSync(f.home,{recursive:true,force:true}));
  const ledger=new Ledger(f.home),lock=path.join(ledger.folder,'.lock');
  assert.equal(Number(fs.readFileSync(lock,'utf8')),process.pid,'older CLIs must see a live PID');
  fs.renameSync(lock,lock+'.previous');
  fs.writeFileSync(lock,String(process.pid));
  ledger.close();
  assert.equal(fs.readFileSync(lock,'utf8'),String(process.pid));
});

test('retrying a complete row without its final newline counts the request once',t=>{
  const f=fixture();t.after(()=>fs.rmSync(f.home,{recursive:true,force:true}));
  f.session('11111111-1111-4111-8111-111111111111','claude',[
    {'event.name':'api_request','event.timestamp':'2026-11-30T23:59:59Z',request_id:'complete'}
  ],'running');
  const {ledger}=f.run('index','--directory',f.store),month=path.join(ledger,'2026-11.jsonl');
  fs.truncateSync(month,fs.statSync(month).size-1);
  assert.equal(f.run('index','--directory',f.store).added,0);
  assert.deepEqual(f.ledger().map(row=>row.key),['complete']);
  assert.ok(fs.readFileSync(month,'utf8').endsWith('\n'));
});

test('an interrupted row and marker leave the next request readable and indexed',t=>{
  const f=fixture();t.after(()=>fs.rmSync(f.home,{recursive:true,force:true}));
  const {ledger}=f.run('index','--directory',f.store),month=path.join(ledger,'2026-11.jsonl');
  fs.writeFileSync(month,'{"v":');
  fs.writeFileSync(path.join(ledger,'indexed-sessions'),'incomplete');
  f.session('11111111-1111-4111-8111-111111111111','claude',[
    {'event.name':'api_request','event.timestamp':'2026-11-30T23:59:59Z',request_id:'next'}
  ]);
  assert.equal(f.run('index','--directory',f.store).added,1);
  assert.equal(JSON.parse(fs.readFileSync(month,'utf8').split('\n')[1]).key,'next');
  assert.equal(f.run('index','--directory',f.store).telemetry.already_indexed,1);
});

test('a lock left by a killed run does not block the next one',()=>{
  const f=fixture();
  const first=f.run('index','--directory',f.store),dead=spawnSync(process.execPath,['-e','']).pid;
  fs.writeFileSync(path.join(first.ledger,'.lock'),String(dead));
  assert.equal(f.run('index','--directory',f.store).added,0);
  assert.ok(!fs.existsSync(path.join(first.ledger,'.lock')));
});
