import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {writeHarness} from './harness.mjs';
const cli=fileURLToPath(new URL('../dist/cli.js',import.meta.url));

function fixture(t) {
 const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-resume-')));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const root=path.join(base,'config'),target=path.join(base,'repo'),home=path.join(base,'home'),bin=path.join(base,'bin'),record=path.join(base,'argv.json');
 for(const dir of [target,path.join(home,'.codex'),bin])fs.mkdirSync(dir,{recursive:true});
 const put=(p,s)=>{const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,s);};
 put('agents/planner-claude.md','---\nharness: claude\nmodel: claude-opus-5-6\n---\nClaude planner.\n');
 put('agents/planner-codex.md','---\nharness: codex\nmodel: gpt-6.3-astra\n---\nCodex planner.\n');
 put('profiles/planner.yaml','variants:\n  claude:\n    agent: planner-claude\n  codex:\n    agent: planner-codex\ndefault: codex\n');
 put('agents/reviewer-claude.md','---\nharness: claude\nmodel: claude-opus-5-6\n---\nClaude reviewer.\n');
 put('agents/reviewer-codex.md','---\nharness: codex\nmodel: gpt-6.3-astra\n---\nCodex reviewer.\n');
 put('profiles/reviewer.yaml','agent: reviewer-claude\n');
 put('profiles/auditor.yaml','agent: reviewer-codex\n');
 // Fake harnesses record the argv they were started with.
 for(const harness of ['claude','codex'])writeHarness(bin,harness,`require('fs').writeFileSync(${JSON.stringify(record)},JSON.stringify({harness:${JSON.stringify(harness)},argv:process.argv.slice(2)}));\n`);
 const env={...process.env,HOME:home,USERPROFILE:home,PATH:bin+path.delimiter+process.env.PATH,AGENT_FARM_TELEMETRY:'off',AGENT_FARM_REPORT_SESSION_ID:'1'};
 delete env.CODEX_HOME;delete env.PANE_PANEL_ID;delete env.AGENT_FARM_NATIVE_CODEX_HOME;delete env.CLAUDE_CONFIG_DIR;
 const invoke=(profile,args=[],extraEnv={})=>{
  fs.rmSync(record,{force:true});
  const result=spawnSync(process.execPath,[cli,'run',profile,'--config-root',root,'--directory',target,'--no-workspace',...args],{encoding:'utf8',env:{...env,...extraEnv}});
  return {...result,launched:fs.existsSync(record)?JSON.parse(fs.readFileSync(record,'utf8')):undefined,reported:[...result.stderr.matchAll(/^AGENT_FARM_SESSION_ID=(\S+)$/gm)].map(m=>m[1]),legacy:[...result.stderr.matchAll(/^PANE_AGENT_SESSION_ID=(\S+)$/gm)].map(m=>m[1])};
 };
 const launches=()=>{const dir=path.join(home,'.local/state/agent-farm/launches');return fs.existsSync(dir)?fs.readdirSync(dir).map(f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'))):[];};
 return {base,root,target,home,bin,invoke,launches};
}

test('a first Claude launch gets a recorded session ID and reports it to the host',t=>{
 const f=fixture(t),r=f.invoke('planner:claude');
 assert.equal(r.status,0,r.stderr);assert.equal(r.launched.harness,'claude');
 assert.equal(r.reported.length,1);const id=r.reported[0];
 assert.equal(r.launched.argv[r.launched.argv.indexOf('--session-id')+1],id);
 const [record]=f.launches();assert.deepEqual([record.id,record.profile,record.variant,record.harness,record.directory],[id,'planner','claude','claude',f.target]);
});

test('the session-ID line is printed only when a host asks for it (D-403)',t=>{
 const f=fixture(t),r=f.invoke('planner:claude',[],{AGENT_FARM_REPORT_SESSION_ID:''});
 assert.equal(r.status,0,r.stderr);assert.deepEqual(r.reported,[]);assert.deepEqual(r.legacy,[]);
 assert.ok(r.launched.argv.includes('--session-id'));assert.equal(f.launches().length,1);
});

test('older Pane builds that set only PANE_PANEL_ID still get the PANE_AGENT_SESSION_ID line; a host that sets both gets only the new one (D-403)',t=>{
 const f=fixture(t),old=f.invoke('planner:claude',[],{AGENT_FARM_REPORT_SESSION_ID:'',PANE_PANEL_ID:'panel-under-test'});
 assert.equal(old.status,0,old.stderr);assert.deepEqual(old.reported,[]);assert.equal(old.legacy.length,1);
 assert.equal(old.launched.argv[old.launched.argv.indexOf('--session-id')+1],old.legacy[0]);
 const both=f.invoke('planner:claude',[],{PANE_PANEL_ID:'panel-under-test'});
 assert.equal(both.status,0,both.stderr);assert.equal(both.reported.length,1);assert.deepEqual(both.legacy,[]);
 const resumed=f.invoke('planner',['--resume',old.legacy[0]],{AGENT_FARM_REPORT_SESSION_ID:'',PANE_PANEL_ID:'panel-under-test'});
 assert.equal(resumed.status,0,resumed.stderr);assert.equal(resumed.launched.harness,'claude');assert.deepEqual(resumed.legacy,[old.legacy[0]]);
});

test('resuming a bare profile reopens the recorded variant instead of the default',t=>{
 const f=fixture(t),id=f.invoke('planner:claude').reported[0];
 fs.mkdirSync(path.join(f.home,'.claude/projects/-repo'),{recursive:true});fs.writeFileSync(path.join(f.home,'.claude/projects/-repo',id+'.jsonl'),'{}\n');
 const r=f.invoke('planner',['--resume',id]);
 assert.equal(r.status,0,r.stderr);assert.equal(r.launched.harness,'claude','the default variant is codex; the recorded one is claude');
 assert.equal(r.launched.argv[r.launched.argv.indexOf('--resume')+1],id);assert.equal(r.launched.argv.includes('--session-id'),false);
 assert.deepEqual(r.reported,[id]);
});

test('a Claude session that never saved a conversation starts fresh under the same ID',t=>{
 const f=fixture(t),id=f.invoke('planner:claude').reported[0];
 const r=f.invoke('planner',['--resume',id]);
 assert.equal(r.status,0,r.stderr);assert.match(r.stderr,/no saved conversation/);
 assert.equal(r.launched.argv[r.launched.argv.indexOf('--session-id')+1],id);assert.equal(r.launched.argv.includes('--resume'),false);
 assert.deepEqual(r.reported,[id]);assert.equal(f.launches().length,1);
});

test('a Codex resume finds the top-level session the launch started and ignores subagent threads',t=>{
 const f=fixture(t),first=f.invoke('planner');
 assert.equal(first.status,0,first.stderr);assert.equal(first.launched.harness,'codex');assert.equal(first.launched.argv.includes('resume'),false);
 const id=first.reported[0],[record]=f.launches();assert.equal(record.variant,'codex');assert.ok(record.codex_home);
 const day=path.join(record.codex_home,'sessions','2026','09','27');fs.mkdirSync(day,{recursive:true});
 const write=(name,payload)=>fs.writeFileSync(path.join(day,name),JSON.stringify({type:'session_meta',payload})+'\n');
 const now=new Date().toISOString();
 write('rollout-a-11111111-1111-1111-1111-111111111111.jsonl',{id:'11111111-1111-1111-1111-111111111111',timestamp:now,cwd:path.join(f.base,'elsewhere'),thread_source:'user'});
 write('rollout-b-22222222-2222-2222-2222-222222222222.jsonl',{id:'22222222-2222-2222-2222-222222222222',timestamp:now,cwd:f.target,thread_source:'user'});
 write('rollout-c-33333333-3333-3333-3333-333333333333.jsonl',{id:'33333333-3333-3333-3333-333333333333',session_id:'22222222-2222-2222-2222-222222222222',parent_thread_id:'22222222-2222-2222-2222-222222222222',timestamp:now,cwd:f.target,thread_source:'subagent'});
 const r=f.invoke('planner',['--resume',id]);
 assert.equal(r.status,0,r.stderr);assert.equal(r.launched.harness,'codex');
 assert.deepEqual(r.launched.argv.slice(0,2),['resume','22222222-2222-2222-2222-222222222222']);
 assert.equal(f.launches()[0].native_session_id,'22222222-2222-2222-2222-222222222222');assert.deepEqual(r.reported,[id]);
});

test('a Codex resume opens the launch\'s own conversation, and never one another launch has',t=>{
 const f=fixture(t),tab=()=>f.invoke('planner').reported[0],record=id=>f.launches().find(item=>item.id===id),conversation=n=>`${n}`.repeat(8)+'-1111-4111-8111-'+`${n}`.repeat(12);
 const say=(n,seconds=0)=>{const day=path.join(f.launches()[0].codex_home,'sessions/2026/12/03');fs.mkdirSync(day,{recursive:true});fs.writeFileSync(path.join(day,`rollout-x-${conversation(n)}.jsonl`),JSON.stringify({type:'session_meta',payload:{id:conversation(n),timestamp:new Date(Date.now()+seconds*1000).toISOString(),cwd:f.target,thread_source:'user'}})+'\n');};
 const telemetry=(launch,...ns)=>{const folder=path.join(f.home,'.local/state/agent-farm/telemetry',launch);fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'session.json'),JSON.stringify({attributes:{'agent_farm.launch.id':launch,'agent_farm.harness':'codex'}}));fs.writeFileSync(path.join(folder,'logs.jsonl'),ns.map(n=>JSON.stringify({attributes:[{key:'conversation.id',value:{stringValue:conversation(n)}}]})+'\n').join(''));};
 const resume=id=>{const r=f.invoke('planner',['--resume',id]);assert.equal(r.status,0,r.stderr);return r.launched.argv[0]==='resume'?r.launched.argv[1]:undefined;};
 const [a,b,c,d]=[tab(),tab(),tab(),tab()];
 say(2,-3);telemetry(b,2);say(1);telemetry(a,1);
 assert.equal(resume(a),conversation(1),'its telemetry names it');assert.equal(record(a).native_session_known,true);assert.equal(resume(a),conversation(1));
 assert.equal(resume(c),undefined,'both conversations are other launches\'');
 telemetry(d,4);say(5);assert.equal(resume(d),undefined,'its own was never written to');
 assert.equal(resume(c),conversation(5),'without telemetry, one nobody else has');assert.equal(record(c).native_session_known,undefined);
});

test('an unrecorded ID is handed to the harness as a native session ID',t=>{
 const f=fixture(t),r=f.invoke('planner:claude',['--resume','native-session']);
 assert.equal(r.status,0,r.stderr);assert.equal(r.launched.argv[r.launched.argv.indexOf('--resume')+1],'native-session');
 assert.deepEqual(f.launches(),[]);
});

test('resume refuses headless launches, native resume arguments and a different variant',t=>{
 const f=fixture(t),id=f.invoke('planner:claude').reported[0];
 for(const [args,pattern] of [[['--resume',id,'--exec'],/cannot be combined with --exec/],[['--resume',id,'--','--continue'],/not both/]]){
  const r=f.invoke('planner',args);assert.equal(r.status,1);assert.match(r.stderr,pattern);
 }
 const r=f.invoke('planner:codex',['--resume',id]);assert.equal(r.status,1);assert.match(r.stderr,/was launched as planner:claude on claude/);
});

test('native resume arguments skip Agent Farm session IDs',t=>{
 const f=fixture(t),r=f.invoke('planner:claude',['--','--continue']);
 assert.equal(r.status,0,r.stderr);assert.equal(r.launched.argv.includes('--session-id'),false);
 assert.deepEqual(r.reported,[]);assert.deepEqual(f.launches(),[]);
});

test('a Claude launch without a tab is found by its launch ID, except when it continues a conversation',t=>{
 const f=fixture(t),r=f.invoke('planner:claude',['--exec','--','-p','Hi']);assert.equal(r.status,0,r.stderr);
 assert.equal(r.launched.argv[r.launched.argv.indexOf('--session-id')+1],f.launches()[0].id);
 for(const flag of ['-c','-pc','-cp','--continue']){const r=f.invoke('planner:claude',['--exec','--','-p',flag,'Hi']);assert.equal(r.status,0,r.stderr);assert.equal(r.launched.argv.includes('--session-id'),false,flag);}
});

test('an interactive resume never asks which variant',{skip:process.platform!=='darwin'},t=>{
 const f=fixture(t),id=f.invoke('planner:claude').reported[0];
 // script(1) gives the CLI a real terminal, where a bare profile would otherwise ask.
 const record=path.join(f.base,'argv.json');fs.rmSync(record,{force:true});
 const result=spawnSync('/usr/bin/script',['-q','/dev/null',process.execPath,cli,'run','planner','--resume',id,'--config-root',f.root,'--directory',f.target,'--no-workspace'],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:15000,env:{...process.env,HOME:f.home,PATH:f.bin+path.delimiter+process.env.PATH,AGENT_FARM_TELEMETRY:'off',PANE_PANEL_ID:'panel-under-test'}});
 assert.equal(result.error,undefined,'the launch waited for input');assert.equal(result.status,0,result.stdout);
 assert.doesNotMatch(result.stdout,/◆/,'the variant picker opened');assert.equal(JSON.parse(fs.readFileSync(record,'utf8')).harness,'claude');
});

/** A Claude launch of planner:claude with a saved transcript, so a resume has a conversation to reopen. */
function claudeSession(f){
 const id=f.invoke('planner:claude').reported[0];
 fs.mkdirSync(path.join(f.home,'.claude/projects/-repo'),{recursive:true});fs.writeFileSync(path.join(f.home,'.claude/projects/-repo',id+'.jsonl'),'{}\n');
 return id;
}

test('--switch-profile resumes a Claude conversation under another Claude profile with a new launch ID (T-171)',t=>{
 const f=fixture(t),id=claudeSession(f);
 const r=f.invoke('reviewer',['--resume',id,'--switch-profile']);
 assert.equal(r.status,0,r.stderr);assert.equal(r.launched.harness,'claude');
 assert.equal(r.launched.argv[r.launched.argv.indexOf('--resume')+1],id,'the same Claude conversation');
 assert.equal(r.launched.argv.includes('--session-id'),false);
 assert.equal(r.reported.length,1);const next=r.reported[0];assert.notEqual(next,id);
 const records=Object.fromEntries(f.launches().map(record=>[record.id,record]));
 assert.deepEqual([records[next].profile,records[next].variant,records[next].harness,records[next].native_session_id,records[next].switched_from],['reviewer',undefined,'claude',id,id]);
 assert.deepEqual([records[id].profile,records[id].variant],['planner','claude'],'the old record is kept');
 // The host keeps resuming by the new launch ID, with no flag.
 const again=f.invoke('reviewer',['--resume',next]);
 assert.equal(again.status,0,again.stderr);assert.equal(again.launched.argv[again.launched.argv.indexOf('--resume')+1],id);assert.deepEqual(again.reported,[next]);
});

test('without --switch-profile a resume under another profile is still refused',t=>{
 const f=fixture(t),id=claudeSession(f);
 const r=f.invoke('reviewer',['--resume',id]);
 assert.equal(r.status,1);assert.match(r.stderr,/was launched as planner:claude on claude; resume it with that profile and variant/);
 assert.match(r.stderr,/--switch-profile/,'the refusal names the flag');assert.equal(r.launched,undefined);
});

test('--switch-profile is refused across harnesses and between Codex profiles (T-171)',t=>{
 const f=fixture(t),id=claudeSession(f);
 const cross=f.invoke('auditor',['--resume',id,'--switch-profile']);
 assert.equal(cross.status,1);assert.equal(cross.launched,undefined);
 assert.match(cross.stderr,/Session .* runs on claude and auditor runs on codex/);assert.match(cross.stderr,/agent-farm run auditor/);
 const codex=f.invoke('planner:codex').reported[0];
 const between=f.invoke('auditor',['--resume',codex,'--switch-profile']);
 assert.equal(between.status,1);assert.equal(between.launched,undefined);
 assert.match(between.stderr,/Codex keeps each profile's conversations apart/);assert.match(between.stderr,/agent-farm run auditor/);
 assert.equal(f.launches().length,2,'no record was written');
});

test('--switch-profile composes with --snapshot and --reload, and the old profile need not resolve (T-171)',t=>{
 const f=fixture(t),id=claudeSession(f);
 const snapshot=JSON.parse(spawnSync(process.execPath,[cli,'snapshot','create','--config-root',f.root,'--directory',f.target,'--json'],{encoding:'utf8',env:{...process.env,HOME:f.home}}).stdout).path;
 const pinned=f.invoke('reviewer',['--snapshot',snapshot,'--resume',id,'--switch-profile']);
 assert.equal(pinned.status,0,pinned.stderr);assert.equal(pinned.launched.argv[pinned.launched.argv.indexOf('--resume')+1],id);
 const next=pinned.reported[0],record=f.launches().find(r=>r.id===next);assert.equal(record.profile,'reviewer');assert.ok(record.snapshot);
 // A switch away from a profile that is gone works with --reload, which snapshots what is installed now.
 fs.rmSync(path.join(f.root,'profiles/planner.yaml'));
 const reloaded=f.invoke('reviewer',['--resume',id,'--switch-profile','--reload']);
 assert.equal(reloaded.status,0,reloaded.stderr);assert.equal(reloaded.launched.argv[reloaded.launched.argv.indexOf('--resume')+1],id);
});

test('--switch-profile needs --resume',t=>{
 const f=fixture(t),r=f.invoke('reviewer',['--switch-profile']);
 assert.equal(r.status,1);assert.match(r.stderr,/--switch-profile .* use it with --resume ID/);
});

test('--switch-profile refuses an ID with no launch record, starting nothing (review)',t=>{
 const f=fixture(t),id='0c6d0d57-2f8b-4c8e-9a47-5b1f9e2f3a10';
 const r=f.invoke('auditor',['--resume',id,'--switch-profile']);
 assert.equal(r.status,1);assert.equal(r.launched,undefined);assert.deepEqual(r.reported,[]);assert.deepEqual(f.launches(),[]);
 assert.match(r.stderr,new RegExp(`--switch-profile needs the launch record of ${id}`));
});

test('--switch-profile refuses a Claude session with no saved conversation, starting nothing (review)',t=>{
 const f=fixture(t),id=f.invoke('planner:claude').reported[0];
 const r=f.invoke('reviewer',['--resume',id,'--switch-profile']);
 assert.equal(r.status,1);assert.equal(r.launched,undefined);assert.deepEqual(r.reported,[]);
 assert.equal(f.launches().length,1,'no record was written');
 assert.match(r.stderr,new RegExp(`no saved conversation for ${id}`));assert.match(r.stderr,/agent-farm run reviewer/);
});

/** What the resumed Claude is told on SessionStart: runs the hook in the launch's --settings the way Claude Code does. */
function resumeHook(argv){
 const i=argv.indexOf('--settings');if(i<0)return undefined;
 assert.equal(argv.lastIndexOf('--settings'),i,'one --settings, since Claude takes the last');
 const hook=JSON.parse(argv[i+1]).hooks.SessionStart.at(-1).hooks[0];
 // Exec form: Claude spawns command with args and no shell.
 assert.ok(Array.isArray(hook.args));
 const out=spawnSync(hook.command,hook.args,{input:JSON.stringify({hook_event_name:'SessionStart',source:'resume'}),encoding:'utf8'});
 assert.equal(out.status,0,out.stderr);
 const parsed=JSON.parse(out.stdout);assert.equal(parsed.hookSpecificOutput.hookEventName,'SessionStart');
 return parsed.hookSpecificOutput.additionalContext;
}

test('a Claude resume under --switch-profile gets the new profile\'s instructions from a SessionStart hook (T-176)',t=>{
 const f=fixture(t),id=claudeSession(f);
 const r=f.invoke('reviewer',['--resume',id,'--switch-profile']);
 assert.equal(r.status,0,r.stderr);
 const context=resumeHook(r.launched.argv);
 assert.match(context,/^AGENT FARM PROFILE INSTRUCTIONS \(reviewer, \d{4}-\d\d-\d\dT[\d:.]+Z\)\nThis conversation was resumed as reviewer\. These instructions replace any earlier profile instructions/);
 assert.match(context,/Claude reviewer\./);assert.doesNotMatch(context,/Claude planner\./);
 assert.match(context,/LAUNCH CONTEXT/,'the same instructions a fresh launch gets');
 // The system prompt still carries them, for a harness that reads it on resume.
 assert.match(r.launched.argv[r.launched.argv.indexOf('--append-system-prompt')+1],/Claude reviewer\./);
});

test('a Claude --reload resume gets the instructions as they are now (T-176)',t=>{
 const f=fixture(t),id=claudeSession(f);
 fs.writeFileSync(path.join(f.root,'agents/planner-claude.md'),'---\nharness: claude\nmodel: claude-opus-5-6\n---\nClaude planner, edited.\n');
 const r=f.invoke('planner',['--resume',id,'--reload']);
 assert.equal(r.status,0,r.stderr);assert.equal(r.launched.argv[r.launched.argv.indexOf('--resume')+1],id);
 const context=resumeHook(r.launched.argv);
 assert.match(context,/resumed as planner:claude/);assert.match(context,/Claude planner, edited\./);
 // The hook prints a cached file under the launch's HOME, named by its content.
 const dir=path.join(f.home,'.cache/agent-farm/resume-context');assert.equal(fs.readdirSync(dir).length,1);
});

test('fresh Claude launches and Codex resumes pass no resume hook (T-176)',t=>{
 const f=fixture(t),fresh=f.invoke('planner:claude');
 assert.equal(fresh.status,0,fresh.stderr);assert.equal(fresh.launched.argv.includes('--settings'),false);
 assert.match(fresh.launched.argv[fresh.launched.argv.indexOf('--append-system-prompt')+1],/Claude planner\./);
 const first=f.invoke('planner'),id=first.reported[0],[record]=f.launches().filter(r=>r.harness==='codex');
 const sessions=path.join(record.codex_home,'sessions/2026/12/03');fs.mkdirSync(sessions,{recursive:true});
 const thread='44444444-4444-4444-4444-444444444444';
 fs.writeFileSync(path.join(sessions,`rollout-d-${thread}.jsonl`),JSON.stringify({type:'session_meta',payload:{id:thread,cwd:f.target,timestamp:new Date().toISOString(),thread_source:'user'}})+'\n');
 const codex=f.invoke('planner',['--resume',id]);
 assert.equal(codex.status,0,codex.stderr);assert.deepEqual(codex.launched.argv.slice(0,2),['resume',thread]);assert.equal(codex.launched.argv.includes('--settings'),false);
});

test('the resume hook runs with no shell, so any path works on every platform (review of #257)',async t=>{
 const {resumeSettings}=await import('../dist/runtime.js');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"af it's [a] $x %y% ")),file=path.join(dir,'c.json');t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.writeFileSync(file,'{"ok":true}');
 const hook=resumeSettings(file).hooks.SessionStart[0].hooks[0];
 assert.equal(hook.command,process.execPath);
 const out=spawnSync(hook.command,hook.args,{encoding:'utf8'});
 assert.equal(out.status,0,out.stderr);assert.equal(out.stdout,'{"ok":true}');
});

test('a native --settings keeps its own settings and hooks and gains the resume hook (review of #257)',t=>{
 const f=fixture(t),id=claudeSession(f);
 const own={model:'x',hooks:{SessionStart:[{matcher:'startup',hooks:[{type:'command',command:'true'}]}],Stop:[{hooks:[{type:'command',command:'true'}]}]}};
 fs.writeFileSync(path.join(f.target,'mine.json'),JSON.stringify(own));
 const check=(args)=>{
  const r=f.invoke('reviewer',['--resume',id,'--switch-profile',...args]);
  assert.equal(r.status,0,r.stderr);
  const settings=JSON.parse(r.launched.argv[r.launched.argv.indexOf('--settings')+1]);
  assert.equal(settings.model,'x');assert.deepEqual(settings.hooks.Stop,own.hooks.Stop);
  assert.deepEqual(settings.hooks.SessionStart[0],own.hooks.SessionStart[0]);assert.equal(settings.hooks.SessionStart.length,2);
  assert.match(resumeHook(r.launched.argv),/Claude reviewer\./);
 };
 check(['--','--settings','mine.json']);
 check(['--native-arg=--settings='+JSON.stringify(own)]);
 const bad=f.invoke('reviewer',['--resume',id,'--switch-profile','--','--settings','missing.json']);
 assert.equal(bad.status,1);assert.equal(bad.launched,undefined);assert.match(bad.stderr,/Could not read --settings missing\.json/);
});

test('each SessionStart gets a time-stamped context, since Claude drops one it has already seen (review of #257)',t=>{
 const f=fixture(t),id=claudeSession(f);
 const r=f.invoke('reviewer',['--resume',id,'--switch-profile']);
 assert.equal(r.status,0,r.stderr);
 const first=resumeHook(r.launched.argv);
 const later=Date.now()+5;while(Date.now()<later);
 const second=resumeHook(r.launched.argv);
 assert.notEqual(first,second);assert.equal(first.split('\n').slice(1).join('\n'),second.split('\n').slice(1).join('\n'));
 assert.doesNotMatch(first,/@@AGENT_FARM_DELIVERED_AT@@/);
});
