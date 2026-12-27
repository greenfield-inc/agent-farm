import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {exportLimits} from '../dist/telemetry-query.js';
import {exportTelemetry} from '../dist/telemetry-export.js';
import {writeLink} from './harness.mjs';

/** One OTLP logs export line per event; Codex names its events in an event.name attribute. */
const event=(name,extra=[])=>({attributes:[{key:'event.name',value:{stringValue:name}},...extra]});
const logs=(names,extra)=>names.map(name=>JSON.stringify({resourceLogs:[{resource:{attributes:[]},scopeLogs:[{scope:{name:'test'},logRecords:[event(name,extra)]}]}]})+'\n').join('');
const kinds=file=>fs.readFileSync(file,'utf8').trim().split('\n').flatMap(l=>JSON.parse(l).resourceLogs.flatMap(r=>r.scopeLogs.flatMap(s=>s.logRecords.map(x=>x.attributes.find(a=>a.key==='event.name')?.value.stringValue??x.eventName))));
function fixture(t){
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'farm-export-')));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const directory=path.join(base,'store'),projectDirectory=path.join(base,'project'),bundle=path.join(base,'bundle');
  const project=path.join(projectDirectory,'.git');
  for(const dir of [directory,projectDirectory,project,bundle])fs.mkdirSync(dir);
  const manifest={slug:'test',documents:['index.html'],published:{kind:'grain',id:'existing-artifact',url:'private'}};
  const manifestFile=path.join(bundle,'bundle.json');fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  function session(attributes={},state='finished'){
    const id=randomUUID(),dir=path.join(directory,id);fs.mkdirSync(dir);
    const metadata={id,state,startTimeUnixNano:'1700000000000000000',attributes:{'agent_farm.project.directory':project,'agent_farm.capture_content':false,...attributes}};
    fs.writeFileSync(path.join(dir,'session.json'),JSON.stringify(metadata));
    fs.writeFileSync(path.join(dir,'traces.jsonl'),'{"resourceSpans":[]}\n');
    fs.writeFileSync(path.join(dir,'logs.jsonl'),logs(['user_prompt','api_request','hook_execution_start','tool_result']));
    fs.writeFileSync(path.join(dir,'metrics.jsonl'),'{"resourceMetrics":[]}\n');
    return {id,dir,metadata};
  }
  const options={directory,projectDirectory,scope:'project'};
  return {base,bundle,manifest,manifestFile,session,options,read:()=>JSON.parse(fs.readFileSync(manifestFile))};
}

test('export keeps what happened and artifact identity, selecting only roots and descendants',t=>{
  const f=fixture(t),root=f.session(),child=f.session({'agent_farm.parent.session.id':root.id}),grandchild=f.session({'agent_farm.parent.session.id':child.id});
  const unrelated=f.session(),foreign=f.session({'agent_farm.project.directory':'/another-project','agent_farm.parent.session.id':root.id});
  const result=exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[root.id],requireFinished:true});
  assert.deepEqual(new Set(result.exported_session_ids),new Set([root.id,child.id,grandchild.id]));
  assert.equal(result.complete,true);assert.equal(result.publication,'pending');
  assert.deepEqual(f.read().published,f.manifest.published);assert.deepEqual(f.read().documents,['index.html']);
  for(const s of [root,child,grandchild]){
    const dir=path.join(f.bundle,'evidence/telemetry',s.id);
    assert.deepEqual(fs.readFileSync(path.join(dir,'metrics.jsonl')),fs.readFileSync(path.join(s.dir,'metrics.jsonl')));
    assert.deepEqual(kinds(path.join(dir,'logs.jsonl')),['user_prompt','api_request','tool_result']);
    assert.equal(fs.existsSync(path.join(dir,'traces.jsonl')),false);
    if(process.platform!=='win32')assert.equal(fs.statSync(path.join(dir,'logs.jsonl')).mode&0o777,0o600);
  }
  assert.deepEqual(result.events,{kept:{api_request:3,tool_result:3,user_prompt:3},left_out:{hook_execution_start:3}});
  assert.equal(result.contents,'events');assert.ok(result.traces_left_out_bytes>0);
  for(const s of [unrelated,foreign])assert.equal(fs.existsSync(path.join(f.bundle,'evidence/telemetry',s.id)),false);
  assert.throws(()=>exportTelemetry({...f.options,scope:'machine'},{bundle:f.bundle,sessionIds:[foreign.id]}),/scope/);
});

test('running snapshots refresh using recorded roots, and completion is enforced',t=>{
  const f=fixture(t),s=f.session({},'running');
  assert.throws(()=>exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[s.id],requireFinished:true}),/not finished.*after exit.*omit --require-finished/);
  assert.equal(f.read().telemetry,undefined);
  assert.equal(exportTelemetry({...f.options,currentSession:s.id},{bundle:f.bundle,sessionIds:['current']}).complete,false);
  fs.writeFileSync(path.join(s.dir,'session.json'),JSON.stringify({...s.metadata,state:'finished'}));
  fs.appendFileSync(path.join(s.dir,'logs.jsonl'),logs(['subagent_completed']));
  assert.equal(exportTelemetry(f.options,{bundle:f.bundle,requireFinished:true}).complete,true);
  assert.ok(kinds(path.join(f.bundle,'evidence/telemetry',s.id,'logs.jsonl')).includes('subagent_completed'));
});

test('refresh preserves the prior export when a descendant disappears from the store',t=>{
  const f=fixture(t),root=f.session(),child=f.session({'agent_farm.parent.session.id':root.id});
  exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[root.id]});
  const before=f.read(),status=path.join(f.bundle,'evidence/telemetry/export-status.json'),original=fs.readFileSync(status);
  fs.rmSync(child.dir,{recursive:true});
  assert.throws(()=>exportTelemetry(f.options,{bundle:f.bundle,maxBytes:1024}),/fresh bundle/);
  assert.deepEqual(f.read(),before);
  assert.deepEqual(fs.readFileSync(status),original);
  assert.deepEqual(kinds(path.join(f.bundle,'evidence/telemetry',child.id,'logs.jsonl')),['user_prompt','api_request','tool_result']);
});

test('a refresh needs room for the session header and the 256-byte status reservation',t=>{
  const f=fixture(t),s=f.session();
  exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[s.id]});
  const before=f.read(),dir=path.join(f.bundle,'evidence/telemetry',s.id);
  const header=fs.statSync(path.join(dir,'session.json')).size;
  assert.throws(()=>exportTelemetry(f.options,{bundle:f.bundle,maxBytes:header+255}),/--max-bytes/);
  assert.deepEqual(f.read(),before);
  const result=exportTelemetry(f.options,{bundle:f.bundle,maxBytes:header+256});
  assert.equal(result.session_bytes,header);
  assert.equal(result.truncated,true);
  assert.equal(result.events_over_budget,3);
  assert.equal(result.metrics_left_out_bytes,23);
});

test('content export requires explicit consent, and rejects invalid roots and unsafe paths',t=>{
  const f=fixture(t),s=f.session({'agent_farm.capture_content':true});
  assert.throws(()=>exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[s.id]}),/include-content/);
  const malformed=f.session({'agent_farm.capture_content':'true'});
  assert.throws(()=>exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[malformed.id]}),/Invalid session capture flag/);
  assert.equal(fs.existsSync(path.join(f.bundle,'.agent-farm-export.lock')),false);
  assert.throws(()=>exportTelemetry(f.options,{bundle:f.bundle}),/explicit session/);
  assert.throws(()=>exportTelemetry(f.options,{bundle:f.bundle,sessionIds:['../secret']}),/session ID/);
  exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[s.id],includeContent:true});
  const target=path.join(f.bundle,'evidence/telemetry',s.id,'logs.jsonl');fs.unlinkSync(target);writeLink(s.dir,target);
  assert.throws(()=>exportTelemetry(f.options,{bundle:f.bundle,includeContent:true}),/symlinks/);
});

test('source symlinks and locked bundles fail without a successful snapshot',t=>{
  const f=fixture(t),s=f.session(),signal=path.join(s.dir,'logs.jsonl');
  fs.unlinkSync(signal);writeLink(s.dir,signal);
  assert.throws(()=>exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[s.id]}));
  fs.writeFileSync(path.join(f.bundle,'.agent-farm-export.lock'),'');
  assert.throws(()=>exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[s.id]}),/EEXIST/);
  assert.equal(f.read().telemetry,undefined);
});

test('CLI exports explicit sessions and rejects machine-wide exports',t=>{
  const f=fixture(t),s=f.session();
  const args=['dist/cli.js','telemetry','export','--bundle',f.bundle,'--session',s.id,'--project',f.options.projectDirectory,'--directory',f.options.directory];
  const r=spawnSync(process.execPath,args,{encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).complete,true);
  const launched=f.session({'agent_farm.launch.id':'cli-launch'});
  const byLaunch=spawnSync(process.execPath,['dist/cli.js','telemetry','export','--bundle',f.bundle,'--launch','cli-launch','--require-finished','--project',f.options.projectDirectory,'--directory',f.options.directory],{encoding:'utf8'});
  assert.equal(byLaunch.status,0,byLaunch.stderr);assert.ok(JSON.parse(byLaunch.stdout).exported_session_ids.includes(launched.id));
  assert.notEqual(spawnSync(process.execPath,[...args,'--scope','machine'],{encoding:'utf8'}).status,0);
});

test('CLI limits session files and status together, and refreshes without carrying over the cap',t=>{
  const f=fixture(t),s=f.session(),target=path.join(f.bundle,'evidence/telemetry');
  const source=path.join(s.dir,'logs.jsonl');
  fs.writeFileSync(source,logs(['codex.tool_result'],[{key:'output',value:{stringValue:'界'.repeat(800)}}])+logs(['codex.tool_decision']));
  const run=(...args)=>spawnSync(process.execPath,['dist/cli.js','telemetry','export','--bundle',f.bundle,'--session',s.id,
    '--project',f.options.projectDirectory,'--directory',f.options.directory,'--config-root',path.join(f.base,'config'),...args],{encoding:'utf8'});
  const statusFile=path.join(target,'export-status.json'),dir=path.join(target,s.id);
  const limited=run('--max-bytes','2048');
  assert.equal(limited.status,0,limited.stderr);
  const status=JSON.parse(fs.readFileSync(statusFile));
  assert.equal(status.max_bytes,2048);
  assert.equal(status.complete,true);
  assert.equal(status.truncated,true);
  assert.equal(status.events_over_budget,1);
  assert.deepEqual(kinds(path.join(dir,'logs.jsonl')),['codex.tool_decision']);
  const size=fs.readdirSync(dir).reduce((n,name)=>n+fs.statSync(path.join(dir,name)).size,0);
  assert.equal(status.session_bytes,size);
  assert.ok(size+fs.statSync(statusFile).size<=2048);
  assert.equal(f.read().telemetry.truncated,true);
  const normal=run();
  assert.equal(normal.status,0,normal.stderr);
  assert.equal(JSON.parse(fs.readFileSync(statusFile)).truncated,false);
  assert.equal(JSON.parse(normal.stdout).max_bytes,209715200);
  assert.deepEqual(fs.readFileSync(path.join(dir,'logs.jsonl')),fs.readFileSync(source));
});

test('CLI rejects invalid or insufficient byte budgets before writing evidence',t=>{
  const f=fixture(t),s=f.session();
  for(const args of [['0'],['1.5'],['2e3'],['209715201'],['2048','--max-bytes','4096'],['1']]){
    const result=spawnSync(process.execPath,['dist/cli.js','telemetry','export','--bundle',f.bundle,'--session',s.id,
      '--project',f.options.projectDirectory,'--directory',f.options.directory,'--config-root',path.join(f.base,'config'),'--max-bytes',...args],{encoding:'utf8'});
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/--max-bytes/);
  }
  assert.deepEqual(f.read(),f.manifest);
  assert.equal(fs.existsSync(path.join(f.bundle,'evidence')),false);
});

test('a log batch above the reader limit leaves the next complete batch readable',t=>{
  const f=fixture(t),s=f.session(),source=path.join(s.dir,'logs.jsonl');
  fs.writeFileSync(source,'{"padding":"');
  const chunk=Buffer.alloc(1024*1024,'a');
  for(let i=0;i<65;i++)fs.appendFileSync(source,chunk);
  fs.appendFileSync(source,'","resourceLogs":[]}\n'+logs(['codex.tool_result']));
  exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[s.id]});
  const target=path.join(f.bundle,'evidence/telemetry');
  const status=JSON.parse(fs.readFileSync(path.join(target,'export-status.json')));
  assert.equal(status.oversized_log_batches,1);
  assert.equal(status.truncated,true);
  assert.deepEqual(kinds(path.join(target,s.id,'logs.jsonl')),['codex.tool_result']);
});

test('one rule for every harness: Claude and Codex keep the same kinds of event, unknown kinds are left out, long fields are cut',t=>{
  const f=fixture(t),claude=f.session({'agent_farm.harness':'claude'}),codex=f.session({'agent_farm.harness':'codex'});
  const happened={claude:['user_prompt','api_request','assistant_response','tool_decision','tool_result','subagent_completed','api_error'],
    codex:['codex.user_prompt','codex.websocket_request','codex.sse_event','codex.tool_decision','codex.tool_result','codex.agent_communication','codex.conversation_starts']};
  const noise={claude:['hook_execution_start','hook_execution_complete','plugin_loaded','a_kind_from_a_future_release'],codex:['codex.startup_phase','codex.turn_ttft','codex.websocket_connect']};
  fs.writeFileSync(path.join(claude.dir,'logs.jsonl'),logs([...happened.claude,...noise.claude],[{key:'output',value:{stringValue:'x'.repeat(10000)}}]));
  // Codex also writes plain log lines, such as credential lookups, with no event.name.
  fs.writeFileSync(path.join(codex.dir,'logs.jsonl'),logs([...happened.codex,...noise.codex])+JSON.stringify({resourceLogs:[{scopeLogs:[{scope:{name:'codex_otel::auth_storage'},logRecords:[{eventName:'event auth.rs:12',body:{stringValue:'lookup'}}]}]}]})+'\n');
  const result=exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[claude.id,codex.id]});
  for(const [s,harness] of [[claude,'claude'],[codex,'codex']]){
    const dir=path.join(f.bundle,'evidence/telemetry',s.id);
    assert.deepEqual(kinds(path.join(dir,'logs.jsonl')),happened[harness]);
    assert.deepEqual(fs.readdirSync(dir).sort(),['logs.jsonl','metrics.jsonl','session.json']);
  }
  for(const kind of [...happened.claude,...happened.codex])assert.equal(result.events.kept[kind],1,kind);
  assert.deepEqual(Object.keys(result.events.left_out).sort(),[...noise.claude,...noise.codex,'log:codex_otel::auth_storage'].sort());
  const cut=fs.readFileSync(path.join(f.bundle,'evidence/telemetry',claude.id,'logs.jsonl'),'utf8');
  assert.match(cut,/x{4096}… \[5904 more characters left out\]/);assert.equal(result.shortened_fields,happened.claude.length);
});

test('--launch exports every session of a launch, refuses one still running, and a worker cannot finish its own export',t=>{
  const f=fixture(t),launch='3f0c2a1e-0000-4000-8000-000000000001';
  const first=f.session({'agent_farm.launch.id':launch}),resumed=f.session({'agent_farm.launch.id':launch}),child=f.session({'agent_farm.parent.session.id':resumed.id}),other=f.session({'agent_farm.launch.id':'another-launch'});
  const result=exportTelemetry(f.options,{bundle:f.bundle,launchIds:[launch],requireFinished:true});
  assert.equal(result.complete,true);assert.deepEqual(result.launch_ids,[launch]);
  assert.deepEqual(new Set(result.exported_session_ids),new Set([first.id,resumed.id,child.id]));
  assert.equal(fs.existsSync(path.join(f.bundle,'evidence/telemetry',other.id)),false);
  assert.throws(()=>exportTelemetry(f.options,{bundle:f.bundle,launchIds:['no-such-launch']}),/No recorded sessions for launch no-such-launch/);
  const running=f.session({'agent_farm.launch.id':'running-launch'},'running');
  assert.throws(()=>exportTelemetry(f.options,{bundle:f.bundle,launchIds:['running-launch'],requireFinished:true}),/has not finished/);
  assert.throws(()=>exportTelemetry({...f.options,currentSession:running.id},{bundle:f.bundle,sessionIds:['current'],requireFinished:true}),/your orchestrator exports it after you exit/);
});

test('a hand-written telemetry key is replaced with the export record, keeping every other field',t=>{
  for(const written of ['evidence/telemetry/',{directory:'evidence/telemetry',sessions:['by hand']}]){
    const f=fixture(t),s=f.session();
    fs.writeFileSync(f.manifestFile,JSON.stringify({...f.manifest,telemetry:written}));
    const result=exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[s.id]});
    assert.match(result.note,/did not write; replaced it/);
    const manifest=f.read();assert.equal(manifest.telemetry.version,1);assert.deepEqual(manifest.telemetry.session_ids,[s.id]);
    assert.deepEqual(manifest.published,f.manifest.published);assert.deepEqual(manifest.documents,f.manifest.documents);
  }
});

test('re-exporting removes a traces file an earlier export left',t=>{
  const f=fixture(t),s=f.session(),dir=path.join(f.bundle,'evidence/telemetry',s.id);
  fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'traces.jsonl'),'old raw spans\n');
  exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[s.id]});
  assert.equal(fs.existsSync(path.join(dir,'traces.jsonl')),false);
});

test('refresh accepts original v1 records and round trips current launch roots',t=>{
  const f=fixture(t),first=f.session(),second=f.session({'agent_farm.launch.id':'review'});
  const telemetry={version:1,session_ids:[first.id],exported_session_ids:[first.id],directory:'evidence/telemetry',
    exported_at:'2026-11-03T00:00:00Z',complete:true,publication:'pending',extra:'future field'};
  fs.writeFileSync(f.manifestFile,JSON.stringify({...f.manifest,telemetry}));
  exportTelemetry(f.options,{bundle:f.bundle,launchIds:['review']});
  const refreshed=exportTelemetry(f.options,{bundle:f.bundle});
  assert.deepEqual(refreshed.session_ids,[first.id,second.id]);
  assert.deepEqual(refreshed.launch_ids,['review']);
  assert.deepEqual(f.read().published,f.manifest.published);
});

test('corrupt or unsupported records cannot silently replace roots or select current',t=>{
  const f=fixture(t),s=f.session();
  for(const bad of [{version:2},{session_ids:null},{session_ids:[]},{session_ids:['current']},{session_ids:['../private']},
    {launch_ids:[1]},{exported_session_ids:[null]},{exported_session_ids:[randomUUID()]},{directory:'../outside'},{complete:'yes'}]){
    const telemetry={version:1,session_ids:[s.id],...bad};
    fs.writeFileSync(f.manifestFile,JSON.stringify({...f.manifest,telemetry}));
    assert.throws(()=>exportTelemetry({...f.options,currentSession:s.id},{bundle:f.bundle,sessionIds:[s.id]}),/bundle telemetry metadata/);
    assert.deepEqual(f.read().telemetry,telemetry);
    assert.equal(fs.existsSync(path.join(f.bundle,'evidence')),false);
  }
});

test('large Codex streams keep messages, tool decisions and completion with exact omission counts',t=>{
  const f=fixture(t),s=f.session({'agent_farm.harness':'codex'});
  const field=(key,stringValue)=>({key,value:{stringValue}});
  const delta=event('codex.sse_event',[field('event.kind','response.output_text.delta'),field('delta','x'.repeat(4096))]);
  const batch=JSON.stringify({resourceLogs:[{scopeLogs:[{logRecords:Array(256).fill(delta)}]}]})+'\n';
  const source=path.join(s.dir,'logs.jsonl');
  fs.writeFileSync(source,logs(['codex.user_prompt'],[field('prompt','Which checks passed?')]));
  for(let i=0;i<48;i++)fs.appendFileSync(source,batch);
  const tail=[event('codex.tool_decision',[field('tool_name','exec_command')]),delta,
    event('codex.tool_result',[field('output','passed '+'a'.repeat(6000))]),
    event('codex.sse_event',[field('event.kind','response.completed'),field('message','All checks passed')])];
  fs.appendFileSync(source,JSON.stringify({resourceLogs:[{scopeLogs:[{logRecords:tail}]}]})+'\n');
  assert.ok(fs.statSync(source).size>48*1024*1024);
  const result=exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[s.id]});
  const target=path.join(f.bundle,'evidence/telemetry',s.id,'logs.jsonl'),text=fs.readFileSync(target,'utf8');
  assert.ok(Buffer.byteLength(text)<8192);
  assert.deepEqual(kinds(target),['codex.user_prompt','codex.tool_decision','codex.tool_result','codex.sse_event']);
  assert.match(text,/Which checks passed/);assert.match(text,/exec_command/);assert.match(text,/passed a+.*more characters left out/);assert.match(text,/All checks passed/);
  assert.equal(result.delta_events_left_out,12289);assert.equal(result.shortened_fields,1);
  assert.deepEqual(result.events.left_out,{'codex.sse_event':12289});
  assert.deepEqual(exportTelemetry(f.options,{bundle:f.bundle}).events,result.events);
  assert.equal(fs.readFileSync(target,'utf8'),text);
});

test('file and total budgets skip whole batches and reserve room for later sessions',t=>{
  const f=fixture(t),first=f.session(),last=f.session();
  const limits={...exportLimits};
  t.after(()=>Object.assign(exportLimits,limits));
  Object.assign(exportLimits,{file:2048,total:4096});
  const big=logs(['codex.tool_result'],[{key:'output',value:{stringValue:'x'.repeat(5000)}}]);
  const metric=JSON.stringify({resourceMetrics:[],padding:'x'.repeat(1800)})+'\n';
  for(const s of [first,last]){
    fs.writeFileSync(path.join(s.dir,'logs.jsonl'),big+logs(['codex.tool_decision']));
    fs.writeFileSync(path.join(s.dir,'metrics.jsonl'),metric+'{"resourceMetrics":[]}\n');
  }
  const result=exportTelemetry(f.options,{bundle:f.bundle,sessionIds:[first.id,last.id]});
  assert.equal(result.events_over_budget,2);assert.equal(result.shortened_fields,0);
  assert.deepEqual(result.events,{kept:{'codex.tool_decision':2},left_out:{'codex.tool_result':2}});
  assert.equal(result.metrics_left_out_bytes,1836);
  let total=0;
  for(const s of [first,last]){
    const dir=path.join(f.bundle,'evidence/telemetry',s.id);
    assert.deepEqual(kinds(path.join(dir,'logs.jsonl')),['codex.tool_decision']);
    assert.equal(fs.readFileSync(path.join(dir,'metrics.jsonl'),'utf8'),(s===last?metric:'')+'{"resourceMetrics":[]}\n');
    for(const file of fs.readdirSync(dir)){
      const size=fs.statSync(path.join(dir,file)).size;
      assert.ok(size<=2048);total+=size;
    }
  }
  assert.ok(total<=4096);
});
