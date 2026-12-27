import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {resolveWorkspace} from './workspaces.js';
import {claudeProbeDirectory,codexConnection,connectionName,findExecutable,hash,loginHint,nativeCodexHome,nativeConnections,nativeSignIns,opencodeConnection,opencodeIsolation,projectMcpWarnings,toml,type Connection,type Harness,type SignInCheck,type SignInState} from './runtime.js';
interface LoginOptions {home?:string;env?:NodeJS.ProcessEnv;noWorkspace?:boolean}
function nativeConnection(root: string, directory: string, connection: string, options: LoginOptions): Connection {
  const value=resolveWorkspace(root,{directory,home:options.home,noWorkspace:options.noWorkspace}).connections[connection];
  if (!value) throw new Error(`Unknown workspace connection: ${connection}`);
  if (!('url' in value) || value.auth!=='native') throw new Error('Native OAuth login requires a remote MCP connection with auth: native; local servers use their own login');
  return value;
}
/** A private config lets OpenCode's own OAuth subcommand see exactly one launch-identical server. */
function opencodeProbeConfig(key: string,value: Connection,home=os.homedir()):string {
  const name=connectionName(key),file=path.join(home,'.cache/agent-farm/mcp-login','opencode-'+hash(JSON.stringify([name,'url' in value?value.url:''])).slice(0,24)+'.json');
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  fs.writeFileSync(file,JSON.stringify({$schema:'https://opencode.ai/config.json',mcp:{[name]:opencodeConnection(value)}},null,2),{mode:0o600});
  return file;
}
/** Hand authentication to the native client, using launch-identical server identity. */
export function loginCommand(root: string, directory: string, connection: string, harness: Harness, options: LoginOptions={}) {
  const value=nativeConnection(root,directory,connection,options);
  const env={...(options.env ?? process.env)},name=connectionName(connection);
  if (harness==='codex') {
    // A login launched from an Agent Farm session must target the original home.
    env.CODEX_HOME=nativeCodexHome(env,options.home);
    return {argv:['codex','-c',`mcp_servers.${name}=${toml(codexConnection(value))}`,'mcp','login',name],cwd:directory,env};
  }
  if(harness==='opencode'){
    env.OPENCODE_CONFIG=opencodeProbeConfig(connection,value,options.home);
    Object.assign(env,opencodeIsolation(env,directory,options.home).overrides);
    fs.mkdirSync(env.OPENCODE_CONFIG_DIR!,{recursive:true,mode:0o700});
    return {argv:['opencode','--pure','mcp','auth',name],cwd:directory,env};
  }
  if(harness==='agy')throw new Error('agy native MCP OAuth login is not supported: its CLI has no login/auth MCP subcommand; use its mcp add command for non-OAuth servers or choose another harness');
  // Claude's login subcommand reads project configuration, not --mcp-config.
  return {argv:['claude','--settings','{"enableAllProjectMcpServers":true}','mcp','login',name],cwd:claudeProbeDirectory(connection,value,options.home),env};
}
/** The logins `mcp login` without --harness runs: one for each installed harness that does not report a stored sign-in. */
export function loginPlan(root: string, directory: string, connection: string, options: LoginOptions & {check?: SignInCheck}={}) {
  const value=nativeConnection(root,directory,connection,options),env=options.env ?? process.env,check=options.check ?? nativeSignIns;
  return (['claude','codex','opencode'] as const).filter(harness=>findExecutable(harness,env)).map(harness=>({harness,state:check(harness,{[connection]:value},env,options.home ?? os.homedir())[connection] ?? 'unknown'}))
    .map(({harness,state})=>({harness,state,...(state==='signed-in' ? {} : {login:loginCommand(root,directory,connection,harness,options)})}));
}
/** Every `auth: native` workspace connection that an installed harness holds no sign-in for, with the command that fixes it. */
export function signInGaps(root: string, directory: string, options: LoginOptions & {check?: SignInCheck}={}) {
  const workspace=resolveWorkspace(root,{directory,home:options.home}),env=options.env ?? process.env,check=options.check ?? nativeSignIns,home=options.home ?? os.homedir();
  const connections=Object.fromEntries(nativeConnections(workspace.connections));
  const harnesses=(['claude','codex','opencode'] as const).filter(harness=>findExecutable(harness,env));
  const results=harnesses.flatMap(harness=>Object.entries(check(harness,connections,env,home)).map(([connection,state])=>({connection,harness,state:state as SignInState})));
  const login=(connection: string)=>loginHint(connection,directory,path.resolve(root),home);
  return {source:workspace.metadata.source,warnings:projectMcpWarnings(directory,workspace.connections,root),connections:Object.keys(connections),harnesses,
    missing:results.filter(r=>r.state==='missing').map(r=>({...r,login:login(r.connection)})),
    unknown:results.filter(r=>r.state==='unknown')};
}
