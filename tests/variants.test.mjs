import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {build,resolveProfile} from '../dist/compiler.js';
import {listProfiles,inspectProfile} from '../dist/inspect.js';
import {validatePlugin,installPlugin} from '../dist/plugins.js';
import {ProfileManager} from '../dist/profile-manager.js';
import {loadProfile,loadedProfiles,unloadProfile} from '../dist/user-skills.js';
import {chooseVariant} from '../dist/interactive.js';
import {writeHarness} from './harness.mjs';
const cli=fileURLToPath(new URL('../dist/cli.js',import.meta.url));

function fixture(t) {
 const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-variants-')));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const root=path.join(base,'config'),target=path.join(base,'repo');fs.mkdirSync(target);
 const put=(p,s)=>{const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,s);};
 put('agents/planner-claude.md','---\nharness: claude\nmodel: claude-fable-5-2\n---\nClaude planner.\n');
 put('agents/planner-codex.md','---\nharness: codex\nmodel: gpt-6.3-astra\n---\nCodex planner.\n');
 put('profiles/planner.yaml','variants:\n  claude:\n    agent: planner-claude\n  codex:\n    agent: planner-codex\n    model: {reasoning: high}\ndefault: codex\n');
 put('profiles/plain.yaml','agent: planner-claude\n');
 return {base,root,target,put};
}

test('a profile resolves its default variant or the one named after a colon',t=>{
 const f=fixture(t);
 const byDefault=resolveProfile(f.root,'planner');
 assert.equal(byDefault.variant,'codex');assert.equal(byDefault.nodes.main.harness,'codex');assert.equal(byDefault.nodes.main.reasoning_effort,'high');
 assert.deepEqual(byDefault.variants,['claude','codex']);assert.equal(byDefault.default_variant,'codex');
 const named=resolveProfile(f.root,'planner:claude');
 assert.equal(named.variant,'claude');assert.equal(named.nodes.main.harness,'claude');assert.equal(named.profile,'planner');
 assert.equal(resolveProfile(f.root,'plain').variant,undefined);
});

test('variant mistakes fail with the accepted choices',t=>{
 const f=fixture(t);
 assert.throws(()=>resolveProfile(f.root,'planner:gemini'),/no variant gemini; choose claude or codex/);
 assert.throws(()=>resolveProfile(f.root,'plain:codex'),/Profile plain has no variants/);
 assert.throws(()=>resolveProfile(f.root,'planner-claude:codex'),/is a single agent with no variants; run it without :codex/);
 f.put('profiles/planner.yaml','variants:\n  claude:\n    agent: planner-claude\ndefault: codex\n');
 assert.throws(()=>resolveProfile(f.root,'planner'),/default must name one of its variants: claude/);
 f.put('profiles/planner.yaml','agent: planner-claude\nvariants:\n  claude:\n    agent: planner-claude\ndefault: claude\n');
 assert.throws(()=>resolveProfile(f.root,'planner'),/Unsupported prototype fields: agent/);
});

test('each variant builds its own bundle and records its identity',t=>{
 const f=fixture(t);
 const codex=build(f.root,'planner',f.target),claude=build(f.root,'planner:claude',f.target);
 assert.notEqual(codex,claude);assert.match(path.basename(claude),/^planner--claude-/);
 const manifest=JSON.parse(fs.readFileSync(path.join(claude,'manifest.json'),'utf8'));
 assert.equal(manifest.profile,'planner');assert.equal(manifest.variant,'claude');assert.equal(manifest.trace_identity,'local/planner:claude@local');
 const report=inspectProfile(f.root,'planner:claude',{directory:f.target});
 assert.equal(report.trace_identity,'local/planner:claude@local');assert.equal(report.agents.main.harness,'claude');
});

test('listings show one entry per profile with its variants, default first',t=>{
 const f=fixture(t);
 const planner=listProfiles(f.root).find(p=>p.profile==='planner');
 assert.deepEqual(planner.variants,['claude','codex']);assert.equal(planner.default_variant,'codex');assert.equal(planner.harness,'codex');
 const result=spawnSync(process.execPath,[cli,'profiles','list','--config-root',f.root],{encoding:'utf8',env:{...process.env,AGENT_FARM_TELEMETRY:'off'}});
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/^planner \(codex \[default\]: gpt-6.3-astra high · claude: claude-fable-5-2\) -> planner-codex/m);
 assert.match(result.stdout,/^plain -> planner-claude/m);
});

test('plugin validation checks every variant, not only the default',t=>{
 const f=fixture(t);
 f.put('plugin.yaml','name: fixture\nversion: 1.0.0\ncli_major: 0\n');
 assert.deepEqual(validatePlugin(f.root).profiles.find(p=>p.profile==='planner').variants,['claude','codex']);
 f.put('profiles/planner.yaml','variants:\n  claude:\n    agent: missing-agent\n  codex:\n    agent: planner-codex\ndefault: codex\n');
 assert.throws(()=>validatePlugin(f.root),/missing agent/);
});

function withPlugin(t,f){
 const source=path.join(f.base,'plugin'),host=path.join(f.base,'host');
 const put=(p,text)=>{const file=path.join(source,p);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);};
 put('plugin.yaml','name: fixture\nversion: 1.0.0\ncli_major: 0\n');
 put('agents/planner-claude.md','---\nharness: claude\nmodel: claude-fable-5-2\n---\nPlugin Claude planner.\n');
 put('agents/planner-codex.md','---\nharness: codex\nmodel: gpt-6.3-astra\n---\nPlugin Codex planner.\n');
 put('profiles/planner.yaml','variants:\n  claude:\n    agent: planner-claude\n  codex:\n    agent: planner-codex\ndefault: claude\n');
 installPlugin(source,host);return host;
}

test('duplicating a plugin profile with variants qualifies every variant agent',t=>{
 const f=fixture(t),host=withPlugin(t,f),manager=new ProfileManager(host,f.target);
 const {source}=manager.duplicate('fixture/planner');
 assert.match(source,/agent: fixture\/planner-claude/);assert.match(source,/agent: fixture\/planner-codex/);
 const preview=manager.preview({name:'my-planner',source,revision:null});
 assert.equal(preview.resolved.harness,'claude');
 assert.throws(()=>manager.compose({source,agent:'x',model:'',reasoning:'',speed:'',args:'{}'}),/edit them in the YAML source/);
});

test('unload and loaded understand NAME:VARIANT',t=>{
 const f=fixture(t),home=path.join(f.base,'home');fs.mkdirSync(home);const options={home,env:{}};
 loadProfile(f.root,'planner:claude',options);
 assert.deepEqual(loadedProfiles(options).map(p=>[p.profile,p.variant]),[['planner','claude']]);
 assert.equal(unloadProfile('planner:claude',options).length,1);
 assert.deepEqual(loadedProfiles(options),[]);
});

test('default_plugin picks the plugin for a bare NAME:VARIANT',t=>{
 const f=fixture(t),host=withPlugin(t,f);
 fs.cpSync(path.join(f.root,'agents'),path.join(host,'agents'),{recursive:true});fs.cpSync(path.join(f.root,'profiles'),path.join(host,'profiles'),{recursive:true});
 assert.throws(()=>resolveProfile(host,'planner:codex'),/Ambiguous profile planner/);
 fs.writeFileSync(path.join(host,'settings.json'),'{"default_plugin":"fixture"}\n');
 const resolved=resolveProfile(host,'planner:codex');
 assert.equal(resolved.plugin,'fixture');assert.equal(resolved.variant,'codex');
 assert.throws(()=>resolveProfile(host,'planner:gemini'),/Profile fixture\/planner has no variant gemini/);
});

test('the variant question is skipped when a variant is named or there is only one',async t=>{
 const f=fixture(t);
 assert.equal(await chooseVariant(f.root,'planner:claude'),'planner:claude');
 assert.equal(await chooseVariant(f.root,'plain'),'plain');
});

/** Runs `agent-farm run` against fake harnesses; `harnesses` limits which ones are on PATH. */
function launcher(t,{harnesses=['claude','codex']}={}){
 const f=fixture(t),home=path.join(f.base,'home'),bin=path.join(f.base,'bin'),record=path.join(f.base,'launched.json');
 for(const dir of [path.join(home,'.codex'),bin])fs.mkdirSync(dir,{recursive:true});
 for(const harness of harnesses)writeHarness(bin,harness,`require('fs').writeFileSync(${JSON.stringify(record)},${JSON.stringify(harness)});\n`);
 const env={...process.env,HOME:home,USERPROFILE:home,PATH:bin,AGENT_FARM_TELEMETRY:'off'};
 for(const key of ['CODEX_HOME','AGENT_FARM_NATIVE_CODEX_HOME','CLAUDE_CONFIG_DIR','PANE_PANEL_ID','AGENT_FARM_REPORT_SESSION_ID'])delete env[key];
 const args=(profile,extra=[])=>[cli,'run',profile,'--config-root',f.root,'--directory',f.target,'--no-workspace',...extra];
 const launched=()=>fs.existsSync(record)?fs.readFileSync(record,'utf8'):undefined;
 const invoke=(profile,extra)=>{fs.rmSync(record,{force:true});const result=spawnSync(process.execPath,args(profile,extra),{encoding:'utf8',env});return {...result,launched:launched()};};
 return {...f,env,args,record,launched,invoke};
}
// script(1) takes the command last on macOS and as one -c string on Linux.
const scriptArgv=command=>process.platform==='darwin'?['-q','/dev/null',...command]:['-qec',command.map(a=>`'${a.replaceAll("'","'\\''")}'`).join(' '),'/dev/null'];
const script='/usr/bin/script',hasScript=process.platform!=='win32' && fs.existsSync(script) && spawnSync(script,scriptArgv(['true']),{stdio:'ignore'}).status===0;

test('a bare name on a terminal launches the default variant without asking',{skip:!hasScript && 'needs script(1) for a pseudo-terminal'},t=>{
 const f=launcher(t),command=[process.execPath,...f.args('planner')];
 // script(1) gives the CLI a real TTY on stdin and stderr; a picker would wait on it and never launch.
 const result=spawnSync(script,scriptArgv(command),{encoding:'utf8',env:f.env,stdio:['ignore','pipe','pipe'],timeout:20000});
 assert.equal(result.error,undefined);assert.equal(result.status,0,result.stdout+result.stderr);
 assert.equal(f.launched(),'codex');
 assert.match(result.stdout+result.stderr,/Using planner:codex \(default\)\. Other variants: agent-farm run planner:claude/);
 assert.doesNotMatch(result.stdout+result.stderr,/Which .*variant/);
});

test('a copied config and a previous launch of another variant leave the declared default in effect',t=>{
 const f=launcher(t);
 const previous=f.invoke('planner:claude');
 assert.equal(previous.status,0,previous.stderr);assert.equal(previous.launched,'claude');
 const original=path.join(f.base,'original');
 fs.renameSync(f.root,original);
 fs.cpSync(original,f.root,{recursive:true});
 const result=f.invoke('planner',['--exec','--message','plan']);
 assert.equal(result.status,0,result.stderr);assert.equal(result.launched,'codex');
 assert.match(result.stderr,/Using planner:codex \(default\)/);
});

test('explain distinguishes a default from an explicit choice of the same variant',t=>{
 const f=launcher(t);
 for(const [name,variant,source] of [['planner','codex','default'],['planner:codex','codex','flag'],['planner:claude','claude','flag'],['plain',undefined,undefined]]){
  const result=f.invoke(name,['--explain']);
  assert.equal(result.status,0,result.stderr);
  const out=JSON.parse(result.stdout);
  assert.deepEqual([out.variant,out.variant_source],[variant,source]);
 }
});

test('a named variant launches without the default notice',t=>{
 const f=launcher(t),r=f.invoke('planner:claude');
 assert.equal(r.status,0,r.stderr);assert.equal(r.launched,'claude');assert.doesNotMatch(r.stderr,/Using |Try another variant/);
});

test('an undeclared argument suggests the same launch without exposing the inputs',t=>{
 const f=launcher(t);
 const result=f.invoke('planner:claude',['--arg','parent=private.json','--arg=source=brief.md','--message','private prompt','--','private native argument']);
 assert.equal(result.status,1);assert.equal(result.launched,undefined);
 assert.match(result.stderr,/planner-claude does not declare argument parent; accepted arguments: none/);
 assert.match(result.stderr,/Try without --arg: agent-farm run planner:claude --config-root .* --directory .* --no-workspace$/m);
 assert.doesNotMatch(result.stderr,/private\.json|private prompt|private native|brief\.md|Try another variant/);
});

test('the argument hint preserves the plugin name and inspection mode',t=>{
 const f=launcher(t),host=withPlugin(t,f);
 const invoke=args=>spawnSync(process.execPath,[cli,...args],{cwd:f.base,env:f.env,encoding:'utf8'});
 const result=invoke(['run','fixture/planner:codex','--explain','--config-root='+path.basename(host),'--no-workspace','--arg=source=brief.md']);
 assert.equal(result.status,1);
 const retry=result.stderr.match(/Try without --arg: agent-farm (.*)$/m)?.[1];
 assert.equal(retry,'run fixture/planner:codex --explain --config-root=host --no-workspace');
 const launched=invoke(retry.split(' '));
 assert.equal(launched.status,0,launched.stderr);
 assert.equal(JSON.parse(launched.stdout).variant,'codex');
});

test('an unknown variant fails listing the valid ones',t=>{
 const f=launcher(t),r=f.invoke('planner:gemini');
 assert.equal(r.status,1);assert.equal(r.launched,undefined);
 assert.match(r.stderr,/error: planner:gemini failed to start: Profile planner has no variant gemini; choose claude or codex\. Try another variant: agent-farm run planner:codex or agent-farm run planner:claude/);
});

test('a variant that cannot start suggests the others',t=>{
 const f=launcher(t,{harnesses:['claude']}),r=f.invoke('planner');
 assert.equal(r.status,1);assert.equal(r.launched,undefined);
 assert.match(r.stderr,/error: planner:codex failed to start: Missing native harness: codex\. Try another variant: agent-farm run planner:claude$/m);
 f.put('profiles/planner.yaml','variants:\n  claude:\n    agent: planner-claude\n  codex:\n    agent: missing-agent\ndefault: claude\n');
 const broken=f.invoke('planner:codex');
 assert.equal(broken.status,1);assert.match(broken.stderr,/error: planner:codex failed to start: .*missing-agent.*\. Try another variant: agent-farm run planner:claude$/m);
});

test('no variant hint for a profile without variants, a resume, or a harness that ran',t=>{
 const plain=launcher(t,{harnesses:[]}).invoke('plain');
 assert.equal(plain.status,1);assert.match(plain.stderr,/^error: Missing native harness: claude$/m);assert.doesNotMatch(plain.stderr,/Try another variant/);
 const f=launcher(t,{harnesses:['claude']}),resumed=f.invoke('planner',['--resume','unknown-session']);
 assert.equal(resumed.status,1);assert.doesNotMatch(resumed.stderr,/Try another variant/);
 writeHarness(path.join(f.base,'bin'),'codex','process.exit(3);\n');
 const exited=f.invoke('planner');
 assert.equal(exited.status,3);assert.doesNotMatch(exited.stderr,/error:|Try another variant/);
});

/** An agent variant set (agents/reviewer.yaml) next to its members, plus a parent that binds it as a process child. */
function setFixture(t){
 const f=fixture(t);
 f.put('agents/reviewer-claude.md','---\nharness: claude\nmodel: claude-fable-5-2\ndescription: Claude reviewer\n---\nClaude reviewer.\n');
 f.put('agents/reviewer-codex.md','---\nharness: codex\nmodel: gpt-6.3-astra\n---\nCodex reviewer.\n');
 f.put('agents/reviewer.yaml','variants:\n  claude:\n    agent: reviewer-claude\n  codex:\n    agent: reviewer-codex\n    model: {reasoning: low, speed: ultrafast}\ndefault: claude\n');
 f.put('agents/lead.md','---\nharness: claude\nmodel: claude-fable-5-2\nsubagents:\n  reviewer: {agent: reviewer, mode: process}\n  fast-reviewer: {agent: reviewer, mode: process, model: {reasoning: high}}\n---\nLead.\n');
 return f;
}

test('an agent variant set runs its default or the named member, as a profile does',t=>{
 const f=setFixture(t);
 const byDefault=resolveProfile(f.root,'reviewer');
 assert.equal(byDefault.entry_kind,'agent');assert.equal(byDefault.variant,'claude');assert.deepEqual(byDefault.variants,['claude','codex']);
 assert.equal(byDefault.nodes.main.name,'reviewer-claude');assert.equal(byDefault.profile,'reviewer');
 const codex=resolveProfile(f.root,'reviewer:codex'),main=codex.nodes.main;
 assert.deepEqual([main.name,main.harness,main.reasoning_effort,main.speed],['reviewer-codex','codex','low','ultrafast']);
 assert.equal(main.launch.preset,'reviewer:codex');
 assert.equal(resolveProfile(f.root,'planner').entry_kind,'profile');
 const bundle=build(f.root,'reviewer:codex',f.target);assert.match(path.basename(bundle),/^reviewer--codex-/);
 assert.equal(JSON.parse(fs.readFileSync(path.join(bundle,'manifest.json'),'utf8')).trace_identity,'local/reviewer:codex@local');
 assert.throws(()=>resolveProfile(f.root,'reviewer:opus'),/Agent reviewer has no variant opus; choose claude or codex/);
 assert.throws(()=>resolveProfile(f.root,'lead:codex'),/lead is a single agent with no variants; run it without :codex/);
});

test('a child bound to a variant set runs the default member, with the binding model over the member preset',t=>{
 const f=setFixture(t);
 f.put('agents/reviewer.yaml','variants:\n  claude:\n    agent: reviewer-claude\n    model: {reasoning: low}\n  codex:\n    agent: reviewer-codex\ndefault: claude\n');
 const {nodes}=resolveProfile(f.root,'lead');
 const plain=nodes[nodes.main.children.reviewer],tuned=nodes[nodes.main.children['fast-reviewer']];
 assert.deepEqual([plain.name,plain.reasoning_effort,plain.variant_set],['reviewer-claude','low',{agent:'reviewer',variant:'claude'}]);
 assert.equal(tuned.reasoning_effort,'high');
 build(f.root,'lead',f.target);
});

test('variants enforce harness matching and only profiles accept the neon alias',t=>{
 const f=setFixture(t);
 f.put('plugin.yaml','name: fixture\nversion: 1.0.0\ncli_major: 0\n');
 validatePlugin(f.root);
 f.put('profiles/planner.yaml','variants:\n  opus:\n    agent: planner-claude\ndefault: opus\n');
 assert.throws(()=>resolveProfile(f.root,'planner'),/Profile fixture\/planner has a variant named opus; variant names are claude, codex/);
 assert.throws(()=>validatePlugin(f.root),/variant named opus/);
 f.put('profiles/planner.yaml','variants:\n  claude:\n    agent: planner-codex\ndefault: claude\n');
 assert.throws(()=>resolveProfile(f.root,'planner'),/Profile fixture\/planner variant claude names codex agent fixture\/planner-codex; a claude variant must name a claude agent/);
 f.put('profiles/planner.yaml','variants:\n  neon: {agent: planner-claude}\ndefault: neon\n');
 assert.throws(()=>resolveProfile(f.root,'planner'),/a neon variant must name an agy agent/);
 for(const alias of ['ds-abliterated','ds-free','kimi-abliterated']){
  f.put('profiles/planner.yaml',`variants:\n  ${alias}: {agent: planner-claude}\ndefault: ${alias}\n`);
  assert.throws(()=>resolveProfile(f.root,'planner'),new RegExp(`a ${alias} variant must name an opencode agent`));
  f.put('agents/planner-opencode.md','---\nharness: opencode\nmodel: boundless/boundless/deepseek-v4.1-flash-1214-abliterated\n---\nOpenCode planner.\n');
  f.put('profiles/planner.yaml',`variants:\n  ${alias}: {agent: planner-opencode}\ndefault: ${alias}\n`);
  assert.equal(resolveProfile(f.root,`planner:${alias}`).nodes.main.harness,'opencode');
 }
 f.put('profiles/planner.yaml','agent: planner-claude\n');
 f.put('agents/reviewer.yaml','variants:\n  neon: {agent: reviewer-claude}\ndefault: neon\n');
 assert.throws(()=>validatePlugin(f.root),/Agent fixture\/reviewer has a variant named neon/);
 for(const alias of ['ds-abliterated','ds-free','kimi-abliterated']){
  f.put('agents/reviewer.yaml',`variants:\n  ${alias}: {agent: reviewer-claude}\ndefault: ${alias}\n`);
  assert.throws(()=>validatePlugin(f.root),new RegExp(`Agent fixture\\/reviewer has a variant named ${alias}`));
 }
 // A set no profile names is still checked, on every variant.
 f.put('agents/reviewer.yaml','variants:\n  claude:\n    agent: reviewer-claude\n  codex:\n    agent: reviewer-claude\ndefault: claude\n');
 assert.throws(()=>validatePlugin(f.root),/Agent fixture\/reviewer variant codex names claude agent fixture\/reviewer-claude/);
 f.put('agents/reviewer.yaml','variants:\n  sol:\n    agent: reviewer-codex\ndefault: sol\n');
 assert.throws(()=>validatePlugin(f.root),/Agent fixture\/reviewer has a variant named sol; variant names are claude, codex/);
 f.put('agents/reviewer.yaml','variants:\n  claude:\n    agent: reviewer\ndefault: claude\n');
 assert.throws(()=>resolveProfile(f.root,'reviewer'),/is an agent variant set; a variant must name a single agent/);
});

test('plugin validate checks a set even when a profile shares its name',t=>{
 const f=setFixture(t);
 f.put('plugin.yaml','name: fixture\nversion: 1.0.0\ncli_major: 0\n');
 f.put('profiles/reviewer.yaml','agent: reviewer-claude\n');
 validatePlugin(f.root);
 f.put('agents/reviewer.yaml','variants:\n  claude:\n    agent: reviewer-claude\n  codex:\n    agent: missing-codex\ndefault: claude\n');
 assert.throws(()=>validatePlugin(f.root),/missing agent fixture\/missing-codex/);
});

test('a child bound to a set gets the member variant arguments, and its binding model keys are checked',t=>{
 const f=setFixture(t);
 f.put('agents/reviewer-claude.md','---\nharness: claude\nmodel: claude-fable-5-2\nargs:\n  mode: {values: [draft, audit], default: draft}\n---\nClaude reviewer.\n');
 f.put('agents/reviewer.yaml','variants:\n  claude:\n    agent: reviewer-claude\n    args: {mode: audit}\n  codex:\n    agent: reviewer-codex\ndefault: claude\n');
 const {nodes}=resolveProfile(f.root,'lead');
 assert.deepEqual(nodes[nodes.main.children.reviewer].launch.arguments,{mode:'audit'});
 assert.deepEqual(resolveProfile(f.root,'reviewer').nodes.main.launch.arguments,{mode:'audit'});
 f.put('agents/lead.md','---\nharness: claude\nmodel: claude-fable-5-2\nsubagents:\n  reviewer: {agent: reviewer, mode: process, model: {reasonning: high}}\n---\nLead.\n');
 assert.throws(()=>resolveProfile(f.root,'lead'),/Unsupported prototype fields: reasonning/);
});
