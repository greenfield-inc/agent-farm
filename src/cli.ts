#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validatePlugin,packPlugin,installPlugin,listPlugins,settleChanges,uninstallPlugin} from './plugins.js';
import {beforeStart,galleryCommand,galleryCommands,refusePulled,switchedOff,takeSnapshot} from './gallery.js';
import os from 'node:os';
import {parseArgs} from 'node:util';
import {resolveWorkspace,resolveInteractiveWorkspace,trustWorkspace,untrustWorkspace,showWorkspace} from './workspaces.js';
import {build,orderedVariants,variantCommands,variantLabel,resolveProfile,splitVariant} from './compiler.js';
import {run,execute,harnessNames,isHarnessReady,nativeCommand,readLaunchRecord,parentVariable,snapshotVariable,shellArgument,UndeclaredArgument,type Harness,type LaunchContext} from './runtime.js';
import {differsFromInstalled,openSnapshot,SnapshotUnreadable,type Snapshot} from './snapshot.js';
import {checkParent,resumeLink} from './links.js';
import {spawnSync} from 'node:child_process';
import {loginCommand,loginPlan} from './mcp-auth.js';
import {loadWorkspace,unloadWorkspace,loadedWorkspaces} from './user-workspaces.js';
import {inspectProfile,listProfiles} from './inspect.js';
import {visible} from './profile-powers.js';
import {profilesJson,setProfileDisplay} from './profile-display.js';
import {loadProfile,unloadProfile,loadedProfiles,globalSkills,globalSkillWarning,saveGlobalSkills} from './user-skills.js';
import {configurationName,loadHostSettings} from './config.js';

// Interactive mode: bare command, `init [--full]`, or `help [COMMAND]`
const rawArgs = process.argv.slice(2);
const isInit = rawArgs[0] === 'init';
const isInitFull = isInit && rawArgs.includes('--full');
const isHelp = rawArgs[0] === 'help';
const isVersion = ['version', '--version', '-v'].includes(rawArgs[0] ?? '');
if (isVersion && rawArgs.length === 1) {
  const packageJson=JSON.parse(fs.readFileSync(fileURLToPath(new URL('../package.json',import.meta.url)),'utf8')) as {version:string};
  console.log(packageJson.version);
  process.exit(0);
}
if (rawArgs.length === 0 || (isInit && rawArgs.filter(a => a !== '--full').length === 1)) {
  const configRoot = path.join(os.homedir(), '.config/agent-farm');
  const {bareCommand, initCommand} = await import('./interactive.js');
  // A first launch has no configuration yet, so it starts setup.
  if (isInit || !fs.existsSync(configRoot)) await initCommand(configRoot, process.cwd(), isInitFull);
  else {
    settleChanges(configRoot);
    await beforeStart(configRoot, {update: true});
    await bareCommand(configRoot, process.cwd());
  }
  // Prompts end here rather than by draining the loop; a Windows launch already awaited its harness, so carry its status.
  process.exit(process.exitCode ?? 0);
}
const helpArgs=rawArgs.slice(0,rawArgs.indexOf('--')<0 ? rawArgs.length : rawArgs.indexOf('--'));
if (isHelp || helpArgs.includes('--help') || helpArgs.includes('-h')) {
  const {helpCommand} = await import('./interactive.js');
  helpCommand(isHelp ? rawArgs.slice(1).join(' ') : undefined);
  process.exit(0);
}
if (rawArgs[0] === 'doctor' && rawArgs.length === 1) {
  const {doctorCommand} = await import('./interactive.js');
  doctorCommand(path.join(os.homedir(), '.config/agent-farm'));
  process.exit(0);
}

/** The profile variant that launched a recorded session, unless the command names one. */
function resumedProfile(root:string,requested:string,id:string,workspace:Parameters<typeof resolveProfile>[2]):string {
  const record=readLaunchRecord(id);
  if (splitVariant(requested).variant!==undefined || !record?.variant) return requested;
  return resolveProfile(root,requested,workspace).profile===record.profile ? `${requested}:${record.variant}` : requested;
}
/** The variant that failed and a ` Try another variant: …` naming the others that still resolve, or nothing for a profile without them. */
function variantHint(root:string,requested:string,workspace:Parameters<typeof resolveProfile>[2]):{failed:string;hint:string}|undefined {
  try {
    const {name,variant}=splitVariant(requested),resolution=resolveProfile(root,name,workspace),failed=variant ?? resolution.default_variant;
    if (!resolution.variants || !failed) return undefined;
    const others=variantCommands(name,resolution,failed).filter(command=>{try { resolveProfile(root,command.slice('agent-farm run '.length),workspace); return true; } catch { return false; }});
    return others.length ? {failed:`${name}:${failed}`,hint:` Try another variant: ${others.join(' or ')}`} : undefined;
  } catch { return undefined; }
}
/** The launch flags `run` passes on to the bundle's runtime, minus --exec, which the caller decides. */
function launchArguments(values:Record<string,string|boolean|string[]|undefined>,nativeArgs:string[]):string[]{
  const args:string[]=[];
  if (values.explain) args.push('--explain');
  if (values['print-launch']) args.push('--print-launch');
  if (values['print-acp']) args.push('--print-acp');
  for (const key of ['acp-adapter','model','reasoning','speed','idle-timeout']) if (values[key]!==undefined) args.push(`--${key}=${values[key]}`);
  if (values.subagent!==undefined) args.push('--subagent='+values.subagent);
  for (const key of ['isolated-db','read-only-permissions']) if (values[key]) args.push('--'+key);
  for (const value of (values.arg as string[]|undefined) ?? []) args.push('--arg='+value);
  if (values.message!==undefined) args.push('--message='+values.message);
  if (values.resume!==undefined) args.push('--resume='+values.resume);
  if (values['switch-profile']) args.push('--switch-profile');
  if (values['strict-mcp']) args.push('--strict-mcp');
  if (values['inherit-mcp']) args.push('--inherit-mcp');
  if (nativeArgs.length) args.push('--',...nativeArgs);
  return args;
}
/** A record's snapshot. A relative one resolves against this launch's directory first, so a resume still finds it
 *  after the directory (a Pane Session folder) moved, then against the directory the record saved. */
function recordedSnapshot(reference:string,directory:string,recorded:string|undefined):Snapshot{
  // When it is in neither place, the error names where this launch looked first.
  if (path.isAbsolute(reference) || !recorded || fs.existsSync(path.resolve(directory,reference)) || !fs.existsSync(path.resolve(recorded,reference))) return openSnapshot(reference,directory);
  return openSnapshot(reference,recorded);
}
/** A resume that can't be honoured; printed as is, without the variant hint. */
class StartFresh extends Error {}
let argumentHint:(()=>string)|undefined;
let launching:{root:string;requested:string;workspace:Parameters<typeof resolveProfile>[2]}|undefined;
/** The earlier snapshot (given, recorded or inherited) names are being resolved from, so a failure can say how old it is. */
let resolvingFrom:string|undefined;
/** The config root of a launch that hasn't found its profile yet, so a failure can name the profiles that are switched off. */
let launchRoot:string|undefined;

try {
  if(rawArgs[0]==='ui'||rawArgs[0]==='traces'||rawArgs[0]==='telemetry'){
    await (await import('./telemetry-cli.js')).telemetryCommand(rawArgs);
  }else if(rawArgs[0]==='usage'){
    (await import('./usage-ledger.js')).usageCommand(rawArgs);
  }else if(rawArgs[0]==='subagents'){
    await (await import('./subagents.js')).subagentsCommand(rawArgs.slice(1));
  }else if(rawArgs[0]==='publish'){
    await (await import('./publish.js')).publishCommand(rawArgs);
  }else if(galleryCommands.includes(rawArgs[0]!)){
    await galleryCommand(rawArgs);
  }else{
  const {values,tokens}=parseArgs({args:rawArgs,allowPositionals:true,strict:true,tokens:true,options:{
    'config-root':{type:'string',default:path.join(os.homedir(),'.config/agent-farm')},
    save:{type:'string'},model:{type:'string'},reasoning:{type:'string'},speed:{type:'string'},arg:{type:'string',multiple:true},harness:{type:'string'},'no-workspace':{type:'boolean'},yes:{type:'boolean'},directory:{type:'string',default:process.cwd()},'base-url':{type:'string'},'api-key-env':{type:'string'},
    build:{type:'boolean'},exec:{type:'boolean'},message:{type:'string'},explain:{type:'boolean'},
    'isolated-db':{type:'boolean'},'read-only-permissions':{type:'boolean'},'idle-timeout':{type:'string'},
    'print-launch':{type:'boolean'},'print-acp':{type:'boolean'},'acp-adapter':{type:'string'},'native-arg':{type:'string',multiple:true},resume:{type:'string'},subagent:{type:'string'},'switch-profile':{type:'boolean'},'strict-mcp':{type:'boolean'},'inherit-mcp':{type:'boolean'},parent:{type:'string'},'agent-only':{type:'boolean'},snapshot:{type:'string'},reload:{type:'boolean'},json:{type:'boolean'},title:{type:'string'},description:{type:'string'},photo:{type:'string'}
  }});
  const separator=tokens.find(t=>t.kind==='option-terminator')?.index ?? rawArgs.length;
  const positionals=tokens.flatMap(t=>t.kind==='positional' && t.index<separator ? [t.value] : []);
  const nativeArgs=[...(values['native-arg'] ?? []),...rawArgs.slice(separator+1)];
  const runCommand=['run','agent'].includes(positionals[0] ?? '');
  if (values['isolated-db'] && (!runCommand || !values.exec || values.parent!==undefined || values.resume!==undefined)) throw new Error('--isolated-db requires a standalone --exec launch without --parent or --resume');
  if (values['read-only-permissions'] && (!runCommand || !(values.exec || values['print-launch'] || values.build))) throw new Error('--read-only-permissions requires --exec, --print-launch or --build');
  if (values['idle-timeout']!==undefined && (!runCommand || !values.exec)) throw new Error('--idle-timeout requires --exec');
  settleChanges(path.resolve(values['config-root']!));
  if ((values['print-launch'] || values['print-acp'] || values['acp-adapter']!==undefined || values['native-arg'] || values.resume!==undefined || values['switch-profile'] || separator<rawArgs.length) && !['run','agent'].includes(positionals[0] ?? '')) throw new Error('Prepared launches, --resume, --switch-profile and native arguments require run or agent');
  if ((values['strict-mcp'] || values['inherit-mcp']) && !['run','agent'].includes(positionals[0] ?? '')) throw new Error('--strict-mcp and --inherit-mcp require run or agent');
  if (values.parent!==undefined && !runCommand) throw new Error('--parent requires run or agent');
  if (values['agent-only'] && !runCommand) throw new Error('--agent-only requires run or agent');
  if ((values.snapshot!==undefined || values.reload) && !runCommand) throw new Error('--snapshot and --reload require run or agent');
  const snapshotCommand=positionals[0]==='snapshot';
  if (values.json && !(positionals[0]==='profiles' && positionals[1]==='list') && !snapshotCommand) throw new Error('--json is only supported by profiles list and snapshot create');
  if ((values.title!==undefined || values.description!==undefined || values.photo!==undefined) && !(positionals[0]==='profiles' && positionals[1]==='set')) throw new Error('--title, --description and --photo are only supported by profiles set');
  const globalCommand=['set','unset','status'].includes(positionals[0] ?? '') && positionals[1]==='global';
  if(values.yes && !(positionals[0]==='workspace'&&positionals[1]==='trust'))throw new Error('--yes is only supported by workspace trust');
  if(values['no-workspace'] && !runCommand && positionals[0]!=='inspect' && !(positionals[0]==='workspace'&&positionals[1]==='show'))throw new Error('--no-workspace is supported by run, inspect, and workspace show');
  if (values.save!==undefined && !globalCommand) throw new Error('--save is only supported by unset global');
  if (values.model!==undefined && !globalCommand && !runCommand) throw new Error('--model is only supported by run and unset global');
  if ((values.reasoning!==undefined || values.speed!==undefined || values.arg!==undefined) && !runCommand) throw new Error('--reasoning, --speed, and --arg are only supported by run');
  if (globalCommand) {
    const operation=positionals[0],profile=positionals[2];
    if (values.message!==undefined || values.build || values.exec || values.explain) throw new Error('Global commands do not accept launch options');
    if (positionals.length>3) throw new Error('Use set global PROFILE, unset global PROFILE, or status global');
    if(values.harness && !harnessNames.includes(values.harness as Harness))throw new Error('harness must be claude, codex, agy, or opencode');
    if(operation==='set')await beforeStart(path.resolve(values['config-root']!));
    if(operation==='status') {
      if(profile || values['no-workspace'] || values.save || values.model)throw new Error('Use status global [--harness HARNESS]');
      for(const harness of values.harness?[values.harness]:['claude','codex','opencode']) {
        const entries=globalSkills({harness});
        console.log(`${harness}: ${entries.length} global skill(s)`);
        for(const e of entries)console.log(`  ${e.name}: ${e.status}${e.profiles.length?' ('+e.profiles.join(', ')+')':''} \u2014 ${e.destination}`);
      }
      for(const w of loadedWorkspaces().filter(w=>!values.harness||w.harness===values.harness))console.log(`Workspace: ${w.workspace} (${w.harness})`);
    } else if(values.save!==undefined) {
      if(operation!=='unset'||profile||values['no-workspace'])throw new Error('Use unset global --save NAME --harness HARNESS --model MODEL');
      const saved=saveGlobalSkills(path.resolve(values['config-root']!),values.save,values.model ?? '',{harness:values.harness});
      console.log(`Saved and unmounted ${saved.skills} pre-existing skills as ${saved.profile}. Original files: ${saved.backup}. Remount: agent-farm set global ${saved.profile} --harness ${values.harness} --config-root ${JSON.stringify(path.resolve(values['config-root']!))}`);
    } else if(!profile) {
      if(values.model)throw new Error('Set/unset a global workspace separately from a profile');
      const item=operation==='set'?loadWorkspace(path.resolve(values['config-root']!),path.resolve(values.directory!),{harness:values.harness}):unloadWorkspace(path.resolve(values.directory!),{harness:values.harness});
      console.log(`${operation==='set'?'Mounted':'Unmounted'} workspace ${item.workspace} (${item.harness}). Start a fresh session.`);
    } else {
      if(!profile || values.model)throw new Error('Use set global PROFILE or unset global PROFILE; pre-existing skills require unset global --save NAME --harness HARNESS --model MODEL');
      if(operation==='set') {
        const item=loadProfile(path.resolve(values['config-root']!),profile,{harness:values.harness});
        console.log(`Mounted ${item.profile}: ${item.skills.length} skills for ${item.harness}. Skills only; start a fresh session.`);
      } else {
        const items=unloadProfile(profile,{harness:values.harness});
        console.log(`Unmounted ${items.map(p=>p.profile+' ('+p.harness+')').join(', ')}. Shared skills remain mounted. Start a fresh session.`);
      }
    }
  } else if (positionals[0]==='workspace') {
    const operation=positionals[1];
    if (!['load','unload','loaded','trust','untrust','show'].includes(operation ?? '') || positionals.length!==2) throw new Error('Use: agent-farm workspace load|unload|trust|untrust|show [--directory PATH], or workspace loaded');
    if (values.message!==undefined || values.build || values.exec || values.explain) throw new Error('Workspace commands do not accept launch options');
    const directory=path.resolve(values.directory!),root=path.resolve(values['config-root']!);
    if(operation==='trust') {
      console.log(await trustWorkspace(directory,{yes:values.yes})?'Workspace trusted.':'Workspace approval declined.');
    } else if(operation==='untrust') {
      untrustWorkspace(directory);console.log('Repository workspace approvals revoked.');
    } else if(operation==='show') {
      console.log(JSON.stringify(showWorkspace(root,{directory,noWorkspace:values['no-workspace']}),null,2));
    } else if (operation==='loaded') {
      if (values.harness) throw new Error('workspace loaded lists both harnesses; omit --harness');
      const entries=loadedWorkspaces();
      console.log(entries.length ? entries.map(e=>`${e.workspace} (${e.harness}): ${Object.keys(e.servers).join(', ')}`).join('\n') : 'No global workspaces loaded.');
    } else {
      const entry=operation==='load' ? loadWorkspace(root,directory,{harness:values.harness}) : unloadWorkspace(directory,{harness:values.harness});
      console.log(`${operation==='load'?'Loaded':'Unloaded'} workspace ${entry.workspace} (${entry.harness}). Start a fresh native session.`);
    }
  } else if (snapshotCommand) {
    if (positionals.length!==2 || positionals[1]!=='create') throw new Error('Use: agent-farm snapshot create [--directory PATH] [--json]');
    if (values.harness || values.message!==undefined || values.build || values.exec || values.explain || values['no-workspace']) throw new Error('snapshot create does not accept launch options');
    await beforeStart(path.resolve(values['config-root']!),{update:true});
    const snapshot=takeSnapshot(path.resolve(values['config-root']!),path.resolve(values.directory!));
    console.log(values.json ? JSON.stringify(snapshot,null,2) : snapshot.path);
  } else if (positionals[0]==='provider') {
    const operation=positionals[1];
    const root=path.resolve(values['config-root']!);
    const settingsPath=path.join(root,'settings.json');
    if (operation==='set') {
      if (!positionals[2]) throw new Error('Use: agent-farm provider set NAME --base-url URL --api-key-env VAR');
      const baseUrl=values['base-url'];
      const apiKeyEnv=values['api-key-env'];
      if (!baseUrl || !apiKeyEnv) throw new Error('Provide --base-url and --api-key-env');
      const settings={...loadHostSettings(root),provider:{name:positionals[2],base_url:baseUrl,api_key_env:apiKeyEnv}};
      fs.mkdirSync(root,{recursive:true});
      fs.writeFileSync(settingsPath,JSON.stringify(settings,null,2)+'\n');
      console.log(`Provider saved to ${settingsPath}`);
      console.log(`  name: ${positionals[2]}`);
      console.log(`  base_url: ${baseUrl}`);
      console.log(`  api_key_env: ${apiKeyEnv}`);
      console.log('\nAll launches will route through this provider by default.');
      console.log('Set provider.match to "slash-models" in settings.json to route only model slugs containing /.');
      if (!process.env[apiKeyEnv]) console.log(`\nWarning: ${apiKeyEnv} is not set in your environment. Export it before launching a profile.`);
    } else if (operation==='show') {
      if (fs.existsSync(settingsPath)) {
        const settings=JSON.parse(fs.readFileSync(settingsPath,'utf8').replace(/^\uFEFF/,''));
        if (settings.provider) {
          console.log(`Provider: ${settings.provider.name}`);
          console.log(`  base_url: ${settings.provider.base_url}`);
          console.log(`  api_key_env: ${settings.provider.api_key_env}`);
          console.log(`  key set: ${process.env[settings.provider.api_key_env] ? 'yes' : 'NO \u2014 export ' + settings.provider.api_key_env}`);
        } else console.log('No provider configured.');
      } else console.log('No provider configured.');
    } else if (operation==='clear') {
      if (fs.existsSync(settingsPath)) {
        const settings=loadHostSettings(root);delete settings.provider;
        if(Object.keys(settings).length)fs.writeFileSync(settingsPath,JSON.stringify(settings,null,2)+'\n');else fs.unlinkSync(settingsPath);
        console.log('Provider configuration removed. All profiles will use their native harness.');
      } else console.log('No provider to clear.');
    } else throw new Error('Use: agent-farm provider set|show|clear');
  } else if (positionals[0]==='mcp') {
    if (positionals.length!==3 || positionals[1]!=='login' || (values.harness!==undefined && !harnessNames.includes(values.harness as Harness))) throw new Error('Use: agent-farm mcp login CONNECTION [--directory PATH] [--harness claude|codex|opencode]');
    if (values.message!==undefined || values.build || values.exec || values.explain) throw new Error('MCP login does not accept launch options');
    const root=path.resolve(values['config-root']!),directory=path.resolve(values.directory!),connection=positionals[2]!;
    if (values.harness) {
      const launch=loginCommand(root,directory,connection,values.harness as Harness);
      execute(launch.argv,launch.cwd,launch.env);
    } else {
      // Sign in once per service: every installed harness that holds no sign-in for it yet.
      const plan=loginPlan(root,directory,connection);
      if (!plan.length) throw new Error('No OAuth-capable harness (claude, codex, or opencode) is installed; install one, or pass --harness');
      for (const {harness,state,login} of plan) {
        if (!login) { console.log(`${harness}: already signed in to ${connection}`); continue; }
        console.log(`${harness}: ${state==='missing' ? 'signing in' : 'could not confirm a sign-in; signing in'} to ${connection}`);
        const [file,...args]=nativeCommand(login.argv,login.env);
        const result=spawnSync(file!,args,{cwd:login.cwd,env:login.env,stdio:'inherit'});
        if (result.error || result.status!==0) { console.error(`error: ${harness} login for ${connection} did not finish${result.error ? ': '+result.error.message : ''}`); process.exitCode=1; }
      }
    }
  } else if (positionals[0]==='plugin') {
    const operation=positionals[1];
    if (operation==='validate' && positionals.length===3) console.log(JSON.stringify(validatePlugin(path.resolve(positionals[2]!),path.resolve(values['config-root']!)),null,2));
    else if (operation==='pack' && positionals.length===4) console.log(JSON.stringify(packPlugin(path.resolve(positionals[2]!),path.resolve(positionals[3]!)).info,null,2));
    else if (operation==='install' && (positionals.length===2 || positionals.length===3)) {
      const input=positionals[2],candidate=input?path.resolve(input):undefined,bundledName=input&&candidate&&!fs.existsSync(candidate)?configurationName(input,'bundled plugin name'):'greenfield',bundled=fileURLToPath(new URL('../plugins/'+bundledName,import.meta.url));
      const source=candidate&&fs.existsSync(candidate)?candidate:bundled;if(!fs.existsSync(source))throw new Error(input?`Plugin source or bundled plugin not found: ${input}`:`Bundled default plugin greenfield not found at ${bundled}; reinstall Agent Farm or pass a plugin source`);
      console.log(JSON.stringify(installPlugin(source,path.resolve(values['config-root']!)),null,2));
    } else if(operation==='list'&&positionals.length===2)console.log(JSON.stringify(listPlugins(path.resolve(values['config-root']!)),null,2));
    else if(operation==='uninstall'&&positionals.length===3)console.log(JSON.stringify(uninstallPlugin(positionals[2]!,path.resolve(values['config-root']!)),null,2));
    else throw new Error('Use: agent-farm plugin validate SOURCE | pack SOURCE OUTPUT | install [SOURCE|BUNDLED-NAME] | list | uninstall NAME');
  } else if (positionals[0]==='profiles' || positionals[0]==='inspect') {
    if (positionals[0]==='profiles' && positionals[1]==='set') {
      if (positionals.length!==3) throw new Error('Use: agent-farm profiles set REF [--title TEXT] [--description TEXT] [--photo FILE.svg]');
      if (values.harness || values.message!==undefined || values.build || values.exec || values.explain) throw new Error('profiles set does not accept launch options');
      console.log(JSON.stringify(setProfileDisplay(path.resolve(values['config-root']!),positionals[2]!,{title:values.title,description:values.description,photo:values.photo}),null,2));
    } else {
    if (positionals.length!==2 || (positionals[0]==='profiles' && positionals[1]!=='list')) throw new Error('Use: agent-farm profiles list [--json], profiles set REF, or agent-farm inspect NAME');
    if (values.harness || values.message!==undefined || values.build || values.exec || values.explain) throw new Error('Inspection does not accept launch options');
    const root=path.resolve(values['config-root']!);
    if (positionals[0]==='inspect') console.log(JSON.stringify(inspectProfile(root,positionals[1]!,{directory:values.directory,noWorkspace:values['no-workspace']}),null,2));
    else if (values.json) console.log(JSON.stringify(profilesJson(root),null,2));
    else {
      const profiles=listProfiles(root);
      console.log(profiles.length ? profiles.map(p=>visible(`${p.qualified}${variantLabel(p)} -> ${p.agent}${p.ambiguous?' [ambiguous bare name]':''} | plugin ${p.plugin??'local'} ${p.plugin_version??'-'} | ${p.harness} | ${p.model.name} ${p.model.reasoning ?? 'default'} | ${p.model.speed}`)).join('\n') : 'No launch profiles found.');
    }
    }
  } else if (['load','unload','loaded'].includes(positionals[0] ?? '')) {
    const operation=positionals[0];
    if (positionals.length!==(operation==='loaded' ? 1 : 2)) throw new Error('Use: agent-farm load NAME, unload NAME, or loaded');
    if (values['no-workspace'] || values.message!==undefined || values.build || values.exec || values.explain) throw new Error('User-skill commands do not accept launch options');
    if (operation==='loaded') {
      if (values.harness) throw new Error('agent-farm loaded lists all harnesses');
      const entries=loadedProfiles();
      console.log(entries.length ? entries.map(p=>`${p.profile}${p.variant?':'+p.variant:''} [plugin ${p.plugin??'local'}] (${p.harness}): ${p.skills.map(s=>`${path.basename(s.destination)} [plugin ${s.plugin??p.plugin??'local'}]`).join(', ') || 'no skills'}`).join('\n') : 'No profiles loaded into user skills.');
    } else if (operation==='load') {
      await beforeStart(path.resolve(values['config-root']!));
      const entry=loadProfile(path.resolve(values['config-root']!),positionals[1]!,{harness:values.harness});
      console.log(`Loaded ${entry.profile}: ${entry.skills.length} skills for ${entry.harness}. Skills only; start a fresh native session to verify discovery.`);
    } else {
      const entries=unloadProfile(positionals[1]!,{harness:values.harness});
      console.log(`Unloaded ${entries.map(p=>p.profile+' ('+p.harness+')').join(', ')}. Shared skills remain loaded. Start a fresh session to clear previously loaded context.`);
    }
  } else {
    if (values.harness) throw new Error('--harness is only supported by load/unload; run uses the profile harness');
    if (positionals.length!==2 || !['run','agent'].includes(positionals[0]!)) throw new Error('Unknown command. Run agent-farm help for usage.');
    if ([values.build,values.explain,values.exec,values['print-launch'],values['print-acp']].filter(Boolean).length>1) throw new Error('Choose only one of --build, --explain, --exec, --print-launch or --print-acp');
    if (values['acp-adapter']!==undefined && !values['print-acp']) throw new Error('--acp-adapter requires --print-acp');
    if (values.build && nativeArgs.length) throw new Error('--build does not accept native arguments');
    if (values.build && (values.model!==undefined || values.reasoning!==undefined || values.speed!==undefined || values.arg!==undefined || values.resume!==undefined || values['strict-mcp'] || values['inherit-mcp'])) throw new Error('--build does not accept launch overrides, arguments or --resume');
    if (values['switch-profile'] && values.resume===undefined) throw new Error('--switch-profile moves a resumed session to another profile; use it with --resume ID');
    if (values.reload && values.resume===undefined) throw new Error('--reload takes a new snapshot for a resume; use it with --resume ID');
    if (values.reload && values.snapshot!==undefined) throw new Error('Choose only one of --snapshot or --reload');
    if (values.snapshot==='') throw new Error('--snapshot needs the path of a snapshot folder');
    // Keep the caller's link name and launch flags. Leave prompts, --arg values and native argv out of stderr.
    if (values.arg) argumentHint=()=>{
      const flags=tokens.flatMap(t=>{
        if (t.kind!=='option' || ['arg','message','native-arg'].includes(t.name)) return [];
        if (t.value===undefined) return [t.rawName];
        const value=shellArgument(t.value,'<value>');
        return t.inlineValue ? [`${t.rawName}=${value}`] : [t.rawName,value];
      });
      return ['agent-farm run',positionals[1],...flags].join(' ');
    };
    const realRoot=path.resolve(values['config-root']!),directory=path.resolve(values.directory!),options={directory,noWorkspace:values['no-workspace']};
    const interactive=!values.exec&&!values['print-launch']&&!values['print-acp']&&!values.build&&!values.explain&&!!process.stdin.isTTY&&!!process.stderr.isTTY;
    // Workspaces, provider, telemetry, records and trust come from the real config root; names resolve from the snapshot.
    const workspace=interactive?await resolveInteractiveWorkspace(realRoot,options):resolveWorkspace(realRoot,options);
    // A name without a variant launches the profile's default and never asks. A resume
    // reopens the variant that started the session.
    // A launch that started through a link resumes as the agent it recorded, even when the host replays the alias.
    // A subagent's turn (subagents.ts passes --subagent) names its agent, parent and snapshot each time, so it is
    // checked like a first launch; its --resume is only the harness's own conversation ID.
    const resume=values.subagent===undefined ? values.resume : undefined;
    const record=resume!==undefined ? readLaunchRecord(resume) : undefined;
    // The snapshot this launch resolves from (D-2): --snapshot, the resumed record's, an inherited AGENT_FARM_SNAPSHOT,
    // else a new one of what is installed. --reload always takes a new one. One that can't be read is refused (D-3).
    const inherited=values['isolated-db'] ? undefined : process.env[snapshotVariable] || undefined;
    const earlier=!values.reload&&(values.snapshot!==undefined||!!record?.snapshot||!!inherited);
    launchRoot=realRoot;
    if(!earlier)await beforeStart(realRoot,{update:!values.build&&!values.explain});
    // Bundle entry points compare argv with Node's resolved module path, including through temporary directory links.
    const isolatedRoot=values['isolated-db'] ? fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'agent-farm-')) : undefined;
    if(isolatedRoot)process.once('exit',()=>fs.rmSync(isolatedRoot,{recursive:true,force:true,maxRetries:3}));
    const snapshot:Snapshot=values.reload ? takeSnapshot(realRoot,isolatedRoot??directory)
      : values.snapshot!==undefined ? openSnapshot(values.snapshot,directory)
      : record?.snapshot ? recordedSnapshot(record.snapshot,directory,record.directory)
      // An inherited snapshot wins over --config-root. Say so only when it differs from what that root has installed
      // (D-7): a Pane Session tab passes --config-root and a matching snapshot, and stays quiet; a check against
      // another plugin version is warned.
      : inherited ? (()=>{const opened=openSnapshot(inherited,directory);if(differsFromInstalled(opened.path,realRoot))console.error(`Resolving from ${snapshotVariable}=${inherited}, which differs from what is installed in ${realRoot} (set ${snapshotVariable}= to resolve from --config-root)`);return opened;})()
      : takeSnapshot(realRoot,isolatedRoot??directory);
    if(earlier){await beforeStart(realRoot,{snapshot:snapshot.path});resolvingFrom=snapshot.path;}
    const root=snapshot.path,built={snapshot:{path:snapshot.path,digest:snapshot.digest}};
    // A resume whose recorded name no longer resolves (a removed profile, agent or variant) starts nothing: there is
    // no fallback to the old bundle, because the record does not say which one it used (T-83 D10).
    // A switch launches the profile it names, so the recorded one need not resolve any more.
    const switching=!!values['switch-profile'];
    if (record && !switching) {
      const recorded=`${record.profile}${record.variant?':'+record.variant:''}`;
      try { resolveProfile(root,recorded,workspace,{agentOnly:record.entry_kind==='agent'}); } catch (error) {
        // A recorded snapshot holds every name the launch could use, so failing there means this CLI rejects its files.
        if (record.snapshot && !values.reload) throw new StartFresh(`Session ${values.resume} was started as ${recorded}, which its snapshot ${snapshot.path} no longer resolves with this Agent Farm: ${error instanceof Error ? error.message : error}. Use Reload profile (in Pane), or --resume ${values.resume} --reload, to take a new snapshot of what is installed now.`);
        throw new StartFresh(`Session ${values.resume} was started as ${recorded}, which this Agent Farm no longer has. Start a fresh Session.`);
      }
    }
    const linked=record && !switching ? resumeLink(root,positionals[1]!,record,workspace) : undefined;
    let requested=linked ? linked.requested : resume!==undefined && !switching ? resumedProfile(root,positionals[1]!,resume,workspace) : positionals[1]!;
    // A launch with a parent must be one of its links (D2). The flag wins over the token this shell inherited.
    // A resume keeps the parent and link recorded at its first launch, so it is not checked again.
    if (values.parent==='') throw new Error('--parent needs a parent token (PLUGIN/NAME[:VARIANT]@LAUNCH-ID)');
    const token=values['isolated-db'] ? undefined : values.parent ?? (process.env[parentVariable] || undefined);
    const checked=token!==undefined && resume===undefined ? checkParent(root,requested,token,workspace,values.parent!==undefined?'--parent':'AGENT_FARM_PARENT') : undefined;
    const cli=path.basename(process.argv[1] ?? '')==='agent-farm' ? [path.resolve(process.argv[1]!)] : [process.execPath,path.resolve(process.argv[1] ?? fileURLToPath(import.meta.url))];
    let context:LaunchContext|undefined=checked?.context;
    if (checked?.kind==='process') {
      // A process link by name runs the parent's compiled route, as its dispatcher would (D4).
      if (values.build) throw new Error(`${requested} is a process link of ${checked.parent}; it has no bundle of its own to build`);
      const bundle=build(root,checked.parent,directory,workspace,built);
      resolvingFrom=launchRoot=undefined;refusePulled(realRoot,root,bundle);
      const args=['--exec',...launchArguments(values,nativeArgs)];
      run(bundle,checked.route,args,undefined,realRoot,true,{context,cli,noWorkspace:values['no-workspace']});
    } else {
    // --agent-only looks NAME up as an agent even when a profile has its name (the commands a profile tree prints).
    const resolveOptions={...(checked?.kind==='entry' ? checked.options : linked?.options ?? {}),...(values['agent-only']?{agentOnly:true}:{})};
    if (checked?.kind==='entry') requested=checked.requested;
    const launches=!values.build && !values.explain && !values['print-launch'] && !values['print-acp'];
    if (launches && resume===undefined) launching={root,requested,workspace};
    // Automatic harness failover: when a multi-variant worker launched by an orchestrator (--parent /
    // AGENT_FARM_PARENT), an auto-adapter --print-acp call, or AGENT_FARM_AUTO_FAILOVER=1 targets a
    // harness that is missing or signed out, switch cleanly to an installed variant (preferring the
    // parent's harness) instead of failing mid-run on single-subscription machines.
    const autoFailover=(token!==undefined || (values['print-acp'] && values['acp-adapter']===undefined) || process.env.AGENT_FARM_AUTO_FAILOVER==='1') && process.env.AGENT_FARM_AUTO_FAILOVER!=='off';
    if (autoFailover && (launches || values['print-acp']) && resume===undefined) {
      try {
        const current=resolveProfile(root,requested,workspace,resolveOptions);
        if (current.variants && current.variants.length>1) {
          const origHarness=current.nodes.main!.harness;
          const readiness=isHarnessReady(origHarness,process.env,directory);
          if (!readiness.ok) {
            let preferredHarness:Harness|undefined;
            if (checked?.context?.parent?.ref) {
              try { preferredHarness=resolveProfile(root,checked.context.parent.ref,workspace).nodes.main?.harness; } catch {}
            }
            const base=splitVariant(requested).name;
            const others=orderedVariants(current.variants,current.default_variant).filter(v=>v!==current.variant);
            const candidates=others.map(v=>{
              try { const r=resolveProfile(root,`${base}:${v}`,workspace,resolveOptions); return {variant:v,harness:r.nodes.main!.harness}; }
              catch { return undefined; }
            }).filter((item): item is {variant:string;harness:Harness}=>Boolean(item));
            candidates.sort((a,b)=>Number(b.harness===preferredHarness)-Number(a.harness===preferredHarness));
            const fallback=candidates.find(c=>isHarnessReady(c.harness,process.env,directory).ok);
            if (fallback) {
              const next=`${base}:${fallback.variant}`;
              console.error(`Note: ${requested} needs ${origHarness} (${readiness.reason}); automatically failing over to ${next} (${fallback.harness}).`);
              requested=next;
            }
          }
        }
      } catch { /* Normal build/resolution below reports invalid profile or variant names. */ }
    }
    if (launches && resume===undefined && splitVariant(requested).variant===undefined) {
      const resolution=resolveProfile(root,requested,workspace,resolveOptions),others=variantCommands(requested,resolution,resolution.default_variant);
      if (others.length) console.error(`Using ${requested}:${resolution.default_variant} (default). Other variants: ${others.join(', ')}`);
    }
    const bundle=build(root,requested,directory,workspace,{...resolveOptions,...built,modelFlags:{name:values.model,reasoning:values.reasoning},outputRoot:isolatedRoot,readOnlyPermissions:values['read-only-permissions']});
    resolvingFrom=launchRoot=undefined;
    // Another variant of a pulled profile is pulled too, so this failure suggests none.
    const starting=launching;launching=undefined;refusePulled(realRoot,root,bundle);launching=starting;
    context??={entry_kind:JSON.parse(fs.readFileSync(path.join(bundle,'manifest.json'),'utf8')).entry_kind};
    if (launches) {
      const manifest=JSON.parse(fs.readFileSync(path.join(bundle,'manifest.json'),'utf8'));
      try {
        const warning=globalSkillWarning({harness:manifest.nodes.main.harness});
        if(warning)console.error(warning);
      } catch(error) { console.error('Warning: unable to inspect global skills:',error instanceof Error?error.message:error); }
    }
    if (values.build) console.log(bundle);
    else {
      // An explicit suffix can name the default too. A pinned link can supply a missing suffix.
      const variantSource=splitVariant(positionals[1]!).variant ? 'flag' : checked && splitVariant(requested).variant ? 'link' : 'default';
      run(bundle,'main',[...(values.exec?['--exec']:[]),...launchArguments(values,nativeArgs)],undefined,realRoot,false,{context,cli,isolatedRoot,variantSource,noWorkspace:values['no-workspace']});
    }
    }
  }
  }
} catch (error) {
  const message=error instanceof Error ? error.message : String(error);
  const retry=error instanceof UndeclaredArgument && argumentHint?.();
  const variant=!retry && !(error instanceof StartFresh) && !(error instanceof SnapshotUnreadable) && launching && variantHint(launching.root,launching.requested,launching.workspace);
  const detail=retry ? `${message}. Try without --arg: ${retry}` : variant ? `${variant.failed} failed to start: ${message.replace(/\.$/,'')}.${variant.hint}` : message;
  console.error('error:',detail.split('\n').map(visible).join('\n'));
  if (resolvingFrom) console.error(`Resolved from snapshot ${resolvingFrom}, taken ${JSON.parse(fs.readFileSync(path.join(resolvingFrom,'snapshot.json'),'utf8')).created_at}.`);
  if (launchRoot) for (const off of switchedOff(launchRoot)) console.error(off);
  process.exitCode=1;
}
