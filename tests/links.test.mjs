import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync,execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolveProfile,build} from '../dist/compiler.js';
import {validatePlugin,installPlugin} from '../dist/plugins.js';
import {command,printedPath,quoteArgument} from '../dist/runtime.js';
import {writeHarness} from './harness.mjs';
const cli=fileURLToPath(new URL('../dist/cli.js',import.meta.url));

/** A plugin whose lead links a reviewer set (launch), a pinned implementer (launch), a helper (process) and a
 *  note-taker (native), and whose reviewer links the implementer back: a launch cycle. */
function fixture(t){
 const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-links-')));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const source=path.join(base,'plugin'),root=path.join(base,'config'),target=path.join(base,'repo'),home=path.join(base,'home'),bin=path.join(base,'bin'),record=path.join(base,'launched.jsonl');
 for(const dir of [target,path.join(home,'.codex'),bin])fs.mkdirSync(dir,{recursive:true});
 const put=(p,s)=>{const f=path.join(source,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,s);};
 put('plugin.yaml','name: team\nversion: 1.0.0\ncli_major: 0\n');
 put('agents/lead.md','---\nharness: claude\nmodel: claude-opus-5-6\nsubagents:\n  reviewer: {agent: reviewer, mode: launch, description: Reviews a PR}\n  builder: {agent: implementer, mode: launch, variant: codex, model: {reasoning: high}}\n  helper: {agent: helper, mode: process}\n  notes: {agent: note-taker, mode: native}\n---\nLead.\n');
 put('agents/reviewer-claude.md','---\nharness: claude\nmodel: claude-opus-5-6\nsubagents:\n  implementer: {agent: implementer, mode: launch}\n---\nClaude reviewer.\n');
 put('agents/reviewer-codex.md','---\nharness: codex\nmodel: gpt-6.2-sol\nsubagents:\n  implementer: {agent: implementer, mode: launch}\n---\nCodex reviewer.\n');
 put('agents/reviewer.yaml','variants:\n  claude: {agent: reviewer-claude}\n  codex: {agent: reviewer-codex}\ndefault: claude\n');
 put('agents/implementer-claude.md','---\nharness: claude\nmodel: claude-opus-5-6\nsubagents:\n  reviewer: {agent: reviewer, mode: launch}\n---\nClaude implementer.\n');
 put('agents/implementer-codex.md','---\nharness: codex\nmodel: gpt-6.2-sol\nreasoning_effort: medium\nsubagents:\n  reviewer: {agent: reviewer, mode: launch}\n---\nCodex implementer.\n');
 put('agents/implementer.yaml','variants:\n  claude: {agent: implementer-claude}\n  codex: {agent: implementer-codex}\ndefault: claude\n');
 put('agents/helper.md','---\nharness: codex\nmodel: gpt-6.2-sol\nreasoning_effort: low\n---\nHelper.\n');
 put('agents/note-taker.md','---\nharness: claude\nmodel: claude-sonnet-5-6\n---\nNotes.\n');
 put('agents/writer.md','---\nharness: claude\nmodel: claude-opus-5-6\n---\nWriter.\n');
 put('agents/scout.md','---\nharness: claude\nmodel: claude-opus-5-6\nsubagents:\n  anyone: {mode: launch, any: true}\n---\nScout.\n');
 put('profiles/lead.yaml','agent: lead\n');
 installPlugin(source,root);
 for(const harness of ['claude','codex'])writeHarness(bin,harness,`require('fs').appendFileSync(${JSON.stringify(record)},JSON.stringify({harness:${JSON.stringify(harness)},parent:process.env.AGENT_FARM_PARENT,argv:process.argv.slice(2)})+'\\n');\n`);
 const env={...process.env,HOME:home,USERPROFILE:home,PATH:bin+path.delimiter+process.env.PATH,AGENT_FARM_TELEMETRY:'off',AGENT_FARM_SIGNIN_CHECK:'off'};
 for(const key of ['AGENT_FARM_PARENT','CODEX_HOME','AGENT_FARM_NATIVE_CODEX_HOME','CLAUDE_CONFIG_DIR','PANE_PANEL_ID','AGENT_FARM_REPORT_SESSION_ID'])delete env[key];
 const invoke=(args,extra={})=>spawnSync(process.execPath,[cli,'run',...args,'--config-root',root,'--directory',target,'--no-workspace'],{encoding:'utf8',env:{...env,...extra}});
 const launched=()=>fs.existsSync(record)?fs.readFileSync(record,'utf8').trim().split('\n').map(line=>JSON.parse(line)):[];
 const records=()=>{const dir=path.join(home,'.local/state/agent-farm/launches');return fs.existsSync(dir)?fs.readdirSync(dir).map(f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'))):[];};
 return {base,source,root,target,home,put,invoke,launched,records,env};
}

test('launch links are checked but not compiled, so a reviewer and implementer may link each other',t=>{
 const f=fixture(t);
 const lead=resolveProfile(f.root,'team/lead');
 assert.deepEqual(Object.keys(lead.nodes).sort(),['main','main/children/helper','main/children/notes']);
 assert.deepEqual(JSON.parse(JSON.stringify(lead.nodes.main.links)),{reviewer:{agent:'team/reviewer',variants:['claude','codex'],default_variant:'claude',description:'Reviews a PR'},builder:{agent:'team/implementer',variant:'codex',model:{reasoning:'high'}}});
 assert.equal(resolveProfile(f.root,'team/reviewer:codex').nodes.main.links.implementer.agent,'team/implementer');
 validatePlugin(f.source);
});

test('link mistakes fail validation with the link named',t=>{
 const f=fixture(t),lead=(sub)=>f.put('agents/lead.md',`---\nharness: claude\nmodel: claude-opus-5-6\nsubagents:\n  ${sub}\n---\nLead.\n`);
 for(const [sub,error] of [
  ['x: {agent: missing, mode: launch}',/Launch link x of team\/lead names missing agent team\/missing/],
  ['x: {agent: writer, mode: launch, variant: codex}',/pins variant codex, but team\/writer is a single agent with no variants/],
  ['x: {agent: reviewer, mode: launch, variant: opus}',/Agent team\/reviewer has no variant opus; choose claude or codex/],
  ['x: {agent: writer, mode: launch, any: true}',/with any: true names no agent, variant or model/],
  ['x: {agent: writer, mode: launch, harness: codex}',/Unsupported prototype fields: harness/],
  ['x: {agent: writer, mode: tab}',/Child x mode must be native, process or launch/]]){
  lead(sub);assert.throws(()=>validatePlugin(f.source),error,sub);
 }
 // A target that exists but does not resolve fails plugin validate, though its parent resolves.
 lead('x: {agent: writer, mode: launch}');f.put('agents/writer.md','---\nharness: claude\nmodel: claude-opus-5-6\nskills: [nope]\n---\nWriter.\n');
 assert.throws(()=>validatePlugin(f.source),/Launch link x of team\/lead names team\/writer, which does not resolve: Missing skill team\/nope required by team\/writer/);
});

const promptOf=launch=>launch.argv[launch.argv.indexOf('--append-system-prompt')+1];
/** The links block of a prompt: the shared command and each listed name with its variants, read the way an agent would. */
function linksBlock(prompt){
 assert.ok(prompt.startsWith('Launch links. '),prompt.slice(0,200));
 const block=prompt.slice(0,prompt.indexOf('\n\n')),lines=block.split('\n'),at=lines.findIndex(line=>line.startsWith('Names '));
 const names=lines.slice(at+1).map(line=>{const m=/^- ([^\s:]+(?::[a-z]+)?)(?: \(([^)]*)\))?(?:, your (\S+) link)?(?:: (.*))?$/.exec(line);assert.ok(m,line);return {name:m[1],variants:m[2]?.split(', ')??[],alias:m[3],description:m[4]};});
 return {block,command:lines[at-1],names};
}

test('the links block prints one shared command, then one line per link, above the agent text',t=>{
 const f=fixture(t),bundle=build(f.root,'team/lead',f.target);
 const launch=command(bundle,'main',{prepare:false,home:f.home,configRoot:f.root,launchId:'abc-123',cli:['/opt/agent-farm']}),prompt=promptOf(launch);
 const {block,command:shared,names}=linksBlock(prompt);
 assert.equal(shared,`/opt/agent-farm run NAME --config-root ${printedPath(f.root)} --parent team/lead@abc-123`);
 assert.equal(block.split('--parent').length,2,'the command is printed once');
 assert.deepEqual(names,[
  {name:'team/reviewer',variants:['claude','codex'],alias:undefined,description:'Reviews a PR'},
  {name:'team/implementer:codex',variants:[],alias:'builder',description:undefined}]);
 // Links first, then the agent's own text, its bundled children, and LAUNCH CONTEXT last.
 const order=['Launch links. ','\n\nLead.','\nBundled children (','\n\nLAUNCH CONTEXT\n'].map(part=>prompt.indexOf(part));
 assert.ok(order.every((at,i)=>at>=0&&(i===0||at>order[i-1])),String(order));
 assert.match(prompt,/LAUNCH CONTEXT\nheadless: false$/);
 assert.match(prompt,/helper: node "[^"]+dispatch[\\/]helper"/);
 assert.equal(launch.env.AGENT_FARM_PARENT,'team/lead@abc-123');assert.equal(launch.env.AGENT_FARM_CLI,'["/opt/agent-farm"]');
 assert.equal(quoteArgument('C:\\Users\\me\\config'),'C:\\Users\\me\\config');
 // Literal in the shell: no $(…), backticks or $name expand.
 assert.equal(quoteArgument('/a b/$(touch x)/it\'s','linux'),"'/a b/$(touch x)/it'\\''s'");assert.equal(quoteArgument('C:\\a b\\it\'s','win32'),"'C:\\a b\\it''s'");
});

test('an agent without links gets its own text first and no links block',t=>{
 const f=fixture(t),prompt=promptOf(command(build(f.root,'team/writer',f.target),'main',{prepare:false,home:f.home,configRoot:f.root,launchId:'id'}));
 assert.equal(prompt,'Writer.\n\nLAUNCH CONTEXT\nheadless: false');
});

test('a default variant other than the first is listed first, and any: true names its plugin',t=>{
 const f=fixture(t);
 f.put('agents/reviewer.yaml','variants:\n  claude: {agent: reviewer-claude}\n  codex: {agent: reviewer-codex}\ndefault: codex\n');installPlugin(f.source,f.root);
 const text=name=>promptOf(command(build(f.root,name,f.target),'main',{prepare:false,home:f.home,configRoot:f.root,launchId:'id',cli:['af']}));
 assert.match(text('team/lead'),/^- team\/reviewer \(codex, claude\): Reviews a PR$/m);
 assert.match(text('team/scout'),/^- team\/<agent>, any agent in team$/m);
});

test('on Windows the printed command survives Git Bash: forward slashes, and .cmd when only that file exists',{skip:process.platform!=='win32'},t=>{
 const f=fixture(t),dir=path.join(f.base,'cmd-only'),bare=path.join(dir,'agent-farm');fs.mkdirSync(dir);fs.writeFileSync(bare+'.cmd','');
 const shared=()=>linksBlock(promptOf(command(build(f.root,'team/lead',f.target),'main',{prepare:false,home:f.home,configRoot:f.root,launchId:'id',cli:[bare]}))).command;
 assert.ok(shared().startsWith(printedPath(bare+'.cmd')+' run NAME '),shared());assert.equal(shared().includes('\\'),false);
 fs.writeFileSync(bare,'');assert.ok(shared().startsWith(printedPath(bare)+' run NAME '),shared());
});

test('on Windows a printed path with a space or an apostrophe is one word in Git Bash, PowerShell and cmd',{skip:process.platform!=='win32'},()=>{
 assert.equal(printedPath("C:\\my dir\\it's"),`"C:/my dir/it's"`);assert.equal(printedPath('C:\\plain\\dir'),'C:/plain/dir');
 // Double quotes would expand these, so they stay single-quoted.
 assert.equal(printedPath('C:\\a $b\\it\'s'),"'C:/a $b/it''s'");
 const show=`"${process.execPath.replaceAll('\\','/')}" -p "process.argv[1]" ${printedPath("C:\\my dir\\it's")}`,cmd=spawnSync(show,{shell:'cmd.exe',encoding:'utf8'}),powershell=spawnSync('powershell.exe',['-NoProfile','-Command','-'],{input:'& '+show+'\n',encoding:'utf8'});
 assert.deepEqual([cmd.stdout.trim(),powershell.stdout.trim()],["C:/my dir/it's","C:/my dir/it's"]);
});

test('the greenfield orchestrator\'s links block is short, and every listed worker and variant resolves from its command',async t=>{
 const f=fixture(t);installPlugin(fileURLToPath(new URL('../plugins/greenfield',import.meta.url)),f.root);
 const profile='greenfield/orchestrator:claude',parent=profile+'@f729d5bd-f26c-4662-b77d-701b995a7038';
 const bundle=f.invoke([profile,'--build']);assert.equal(bundle.status,0,bundle.stderr);
 const launch=command(bundle.stdout.trim(),'main',{prepare:false,home:f.home,configRoot:f.root,launchId:parent.split('@')[1],cli:[process.execPath,cli]});
 const {block,command:shared,names}=linksBlock(promptOf(launch));
 const links=JSON.parse(fs.readFileSync(path.join(bundle.stdout.trim(),'manifest.json'),'utf8')).nodes.main.links;
 assert.deepEqual(names.map(n=>n.name),Object.values(links).map(l=>l.agent));assert.ok(names.length>=9);
 // The size that matters is a real Session's, whose paths are longer than this fixture's: swap in a command that long.
 const session='C:/Users/someone/.pane/bin/agent-farm-launch/agent-farm.cmd run NAME --config-root C:/Users/someone/.pane/agent-farm --snapshot C:/Users/someone/.pane/sessions/__orchestration_session_00000000-0000-0000-0000-000000000000__/.agent-farm/snapshots/000000000000000000000000 --parent '+parent;
 const size=Buffer.byteLength(block.replace(shared,session));assert.ok(size<2500,String(size));
 // Run the printed words themselves, not a rebuilt command: only NAME changes.
 const words=shared.match(/'[^']*'|"[^"]*"|\S+/g).map(word=>word.replace(/^['"]|['"]$/g,''));assert.equal(words[0],process.platform==='win32'?process.execPath.replaceAll('\\','/'):process.execPath);
 const start=name=>new Promise(done=>execFile(words[0],[...words.slice(1).map(word=>word==='NAME'?name:word),'--directory',f.target,'--no-workspace','--explain'],{encoding:'utf8',env:f.env},(error,stdout,stderr)=>done({status:error?error.code:0,stdout,stderr})));
 const queue=names.flatMap(({name,variants})=>[{wanted:name,expected:variants.length?name+':'+variants[0]:name},...variants.map(v=>({wanted:name+':'+v,expected:name+':'+v}))]);
 // Four launches at a time: each is its own process.
 await Promise.all(Array.from({length:4},async()=>{for(let next;(next=queue.shift());){
  const r=await start(next.wanted);assert.equal(r.status,0,next.wanted+r.stderr);
  assert.ok(JSON.parse(r.stdout).trace_identity.startsWith(next.expected+'@'),next.wanted);
 }}));
 const refused=await start('greenfield/business');assert.equal(refused.status,1);assert.match(refused.stderr,/greenfield\/business is not one of greenfield\/orchestrator:claude's links/);
});

test('an unlisted name is refused before any harness starts, naming the links; with no parent it runs',t=>{
 const f=fixture(t),parent='team/lead@11111111-2222-3333-4444-555555555555';
 const refused=f.invoke(['team/writer','--exec','--message','hi','--parent',parent]);
 assert.equal(refused.status,1);assert.deepEqual(f.launched(),[]);
 assert.match(refused.stderr,/team\/writer is not one of team\/lead's links, so it can't be started from there \(parent from --parent\)\. Its links:\n  helper: agent-farm run team\/helper --parent team\/lead@1111/);
 assert.match(refused.stderr,/  builder: agent-farm run team\/implementer:codex --parent /);
 const native=f.invoke(['team/note-taker','--exec','--parent',parent]);
 assert.match(native.stderr,/native subagent notes: it runs inside your harness, use native delegation/);
 assert.equal(f.invoke(['team/writer','--exec','--message','hi']).status,0);assert.equal(f.launched().length,1);
 const inherited=f.invoke(['team/writer','--exec','--message','hi'],{AGENT_FARM_PARENT:parent});
 assert.equal(inherited.status,1);assert.match(inherited.stderr,/parent from AGENT_FARM_PARENT/);
 assert.match(f.invoke(['team/writer','--exec','--parent','nonsense']).stderr,/Invalid parent token "nonsense"/);
 assert.match(f.invoke(['team/writer','--exec','--parent','team/gone@abc']).stderr,/Parent team\/gone \(from --parent\) does not resolve here/);
});

test('linked Codex reviewers skip startup updates before reading the brief',t=>{
 const f=fixture(t),config=path.join(f.home,'.codex','config.toml');
 const settings='check_for_update_on_startup = true\n';
 fs.writeFileSync(config,settings);
 for(const mode of [[],['--exec']]){
  const result=f.invoke(['reviewer:codex','--parent','team/lead@abc',...mode,'--message','Review this change']);
  assert.equal(result.status,0,result.stderr);
  const {argv}=f.launched().at(-1);
  assert.equal(argv[0]==='exec',mode.length>0);
  assert.deepEqual(argv.slice(-2),['--','Review this change']);
  const at=argv.findLastIndex(arg=>arg.startsWith('check_for_update_on_startup='));
  assert.deepEqual(argv.slice(at-1,at+1),['-c','check_for_update_on_startup=false']);
 }
 assert.equal(fs.readFileSync(config,'utf8'),settings);
});

test('a listed launch runs as the link says and records its parent, even one this machine never saw',t=>{
 const f=fixture(t),parent='team/lead@11111111-2222-3333-4444-555555555555';
 // By alias, by agent name, and qualified: the pinned codex variant, with the link's reasoning.
 for(const name of ['builder','implementer','team/implementer']){
  const r=f.invoke([name,'--explain','--parent',parent]);assert.equal(r.status,0,r.stderr);
  const out=JSON.parse(r.stdout);assert.equal(out.trace_identity,'team/implementer:codex@1.0.0',name);
  assert.equal(out.variant_source,'link');
  assert.deepEqual([out.launch.model.reasoning,out.launch.model.sources.reasoning],['high','preset']);
 }
 // A flag still wins over the link.
 assert.equal(JSON.parse(f.invoke(['builder','--explain','--reasoning','low','--parent',parent]).stdout).launch.model.reasoning,'low');
 const pinned=f.invoke(['team/implementer:claude','--exec','--parent',parent]);
 assert.equal(pinned.status,1);assert.match(pinned.stderr,/Launch link builder of team\/lead pins variant codex; it refuses :claude/);
 const r=f.invoke(['reviewer:codex','--exec','--message','go','--parent',parent]);assert.equal(r.status,0,r.stderr);
 const [run]=f.launched();assert.equal(run.harness,'codex');assert.match(run.parent,/^team\/reviewer:codex@[0-9a-f-]{36}$/);
 const [rec]=f.records();
 assert.deepEqual([rec.profile,rec.variant,rec.entry_kind,rec.parent_launch_id,rec.parent_ref,rec.link,rec.headless],['team/reviewer','codex','agent','11111111-2222-3333-4444-555555555555','team/lead','reviewer',true]);
 assert.equal(run.parent,`team/reviewer:codex@${rec.id}`);
 // A headless launch is found, never resumed.
 assert.match(f.invoke(['reviewer:codex','--resume',rec.id]).stderr,/was a headless launch .*not resumed/);
});

test('a background launch from an agent shell inherits its parent, and the reviewer and implementer start each other',t=>{
 const f=fixture(t);
 assert.equal(f.invoke(['team/lead','--exec','--message','plan']).status,0);
 const lead=f.launched()[0].parent;assert.match(lead,/^team\/lead@/);
 // The token the lead's harness saw is the environment its shell passes on.
 const reviewer=f.invoke(['reviewer','--exec','--message','review'],{AGENT_FARM_PARENT:lead});assert.equal(reviewer.status,0,reviewer.stderr);
 const child=f.records().find(r=>r.profile==='team/reviewer');assert.equal(child.parent_launch_id,lead.split('@')[1]);
 const back=f.invoke(['implementer','--exec','--message','fix'],{AGENT_FARM_PARENT:f.launched()[1].parent});assert.equal(back.status,0,back.stderr);
 assert.equal(f.records().find(r=>r.profile==='team/implementer').parent_ref,'team/reviewer:claude');
});

test('any: true lets an agent start any agent in its plugin',t=>{
 const f=fixture(t),parent='team/scout@abc';
 assert.equal(f.invoke(['writer','--exec','--parent',parent]).status,0);
 // Agents only: team/lead is also a profile, but any: true starts the lead agent.
 assert.equal(f.invoke(['team/lead','--exec','--parent',parent]).status,0);
 const rec=f.records().find(r=>r.profile==='team/lead');assert.deepEqual([rec.entry_kind,rec.link],['agent','anyone']);
 assert.equal(f.invoke(['other/writer','--exec','--parent',parent]).status,1);
});

test('a process link started by name runs the same compiled route its dispatcher runs',t=>{
 const f=fixture(t),parent='team/lead@abc';
 const byName=f.invoke(['helper','--explain','--parent',parent]);assert.equal(byName.status,0,byName.stderr);
 // The lead built the way the CLI builds it: from a snapshot of what is installed, the same one the helper used.
 const bundle=f.invoke(['team/lead','--build']).stdout.trim();
 const dispatched=spawnSync(process.execPath,[path.join(bundle,'main/dispatch/helper'),'--explain'],{encoding:'utf8',env:{...f.env,AGENT_FARM_CONFIG_ROOT:f.root}});
 assert.equal(dispatched.status,0,dispatched.stderr);
 const [a,b]=[JSON.parse(byName.stdout),JSON.parse(dispatched.stdout)];
 assert.deepEqual(a.launch,b.launch);assert.equal(a.bundle,b.bundle);
 assert.equal(f.invoke(['helper','--exec','--message','go','--parent',parent]).status,0);
 const rec=f.records().find(r=>r.profile==='team/helper');assert.deepEqual([rec.link,rec.parent_ref,rec.headless],['helper','team/lead',true]);
});

test('a child resumes after its parent closed and the parent record is gone',t=>{
 const f=fixture(t);
 assert.equal(f.invoke(['team/lead']).status,0);
 const lead=f.records()[0];
 const child=f.invoke(['reviewer','--parent',`team/lead@${lead.id}`]);assert.equal(child.status,0,child.stderr);
 const rec=f.records().find(r=>r.profile==='team/reviewer');
 fs.rmSync(path.join(f.home,'.local/state/agent-farm/launches',lead.id+'.json'));
 // The lead is gone from this machine, and the link could even have changed: a resume is not checked again.
 f.put('agents/lead.md','---\nharness: claude\nmodel: claude-opus-5-6\n---\nLead.\n');installPlugin(f.source,f.root);
 const resumed=f.invoke(['reviewer','--resume',rec.id,'--parent',`team/lead@${lead.id}`]);
 assert.equal(resumed.status,0,resumed.stderr);
 const after=f.records().find(r=>r.id===rec.id);assert.deepEqual([after.parent_launch_id,after.link],[lead.id,'reviewer']);
});

test('a resume by link alias reopens the recorded agent, with the link model only while the link still points there',t=>{
 const f=fixture(t);
 assert.equal(f.invoke(['team/lead']).status,0);
 const lead=f.records()[0],parent=`team/lead@${lead.id}`;
 assert.equal(f.invoke(['builder','--parent',parent]).status,0);
 const child=f.records().find(r=>r.link==='builder');assert.deepEqual([child.profile,child.variant],['team/implementer','codex']);
 const explain=()=>{const r=f.invoke(['builder','--parent',parent,'--resume',child.id]);assert.equal(r.status,0,r.stderr);return f.launched().at(-1);};
 assert.equal(explain().harness,'codex');
 // A writer agent named like the alias does not capture the resume.
 f.put('agents/builder.md','---\nharness: claude\nmodel: claude-opus-5-6\n---\nNot the implementer.\n');installPlugin(f.source,f.root);
 assert.equal(explain().harness,'codex');
 assert.match(f.invoke(['builder:claude','--parent',parent,'--resume',child.id]).stderr,/error:/);
});

test('a dispatched process child records itself as an agent with its link',t=>{
 const f=fixture(t),bundle=build(f.root,'team/lead',f.target);
 const r=spawnSync(process.execPath,[path.join(bundle,'main/dispatch/helper'),'--message','go'],{encoding:'utf8',env:{...f.env,AGENT_FARM_CONFIG_ROOT:f.root,AGENT_FARM_PARENT:'team/lead@abc'}});
 assert.equal(r.status,0,r.stderr);
 const rec=f.records().find(x=>x.profile==='team/helper');assert.deepEqual([rec.entry_kind,rec.link,rec.parent_ref,rec.headless],['agent','helper','team/lead',true]);
});

test('an alias wins over another link to the same agent, and duplicate targets print their aliases',t=>{
 const f=fixture(t);
 f.put('agents/lead.md','---\nharness: claude\nmodel: claude-opus-5-6\nsubagents:\n  fast: {agent: writer, mode: launch, model: {reasoning: low}, description: Quick writer}\n  careful: {agent: writer, mode: launch, model: {reasoning: high}}\n  writer: {agent: writer, mode: launch, model: {reasoning: medium}}\n---\nLead.\n');installPlugin(f.source,f.root);
 const parent='team/lead@abc',effort=name=>JSON.parse(f.invoke([name,'--explain','--parent',parent]).stdout).launch.model.reasoning;
 assert.deepEqual([effort('fast'),effort('careful'),effort('writer'),effort('team/writer')],['low','high','medium','low']);
 const bundle=build(f.root,'team/lead',f.target),prompt=promptOf(command(bundle,'main',{prepare:false,home:f.home,configRoot:f.root,launchId:'id',cli:['af']}));
 assert.match(prompt,/^- fast: Quick writer$/m);assert.match(prompt,/^- careful$/m);
 // The link's description replaces the agent's on the launched entry.
 const built=f.invoke(['fast','--build','--parent',parent]);assert.equal(built.status,0,built.stderr);
 assert.equal(JSON.parse(fs.readFileSync(path.join(built.stdout.trim(),'manifest.json'),'utf8')).nodes.main.description,'Quick writer');
});

test('a parent ref that names a profile and an agent with different links is refused',t=>{
 const f=fixture(t);
 f.put('profiles/reviewer.yaml','agent: writer\n');installPlugin(f.source,f.root);
 const r=f.invoke(['implementer','--exec','--parent','team/reviewer@abc']);
 assert.equal(r.status,1);assert.match(r.stderr,/Parent team\/reviewer names both a profile and an agent with different links/);
 // The usual case, a profile whose agent has its name, is not ambiguous.
 assert.equal(f.invoke(['reviewer','--explain','--parent','team/lead@abc']).status,0);
});
