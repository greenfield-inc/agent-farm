// The usage ledger: one row per model request, built from an allow-list of counts and short labels, never text.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomBytes,randomUUID} from 'node:crypto';
import {parseArgs} from 'node:util';
import {withLock,writeWhole} from './state.js';
import {lines,telemetryProject} from './telemetry-query.js';
import {nativeCodexHome,resolveTelemetry} from './runtime.js';

export type UsageSource='agent-farm'|'claude-transcript'|'codex-rollout';
export interface UsageRow {
  v:1;ts:string;machine:string;machine_name:string;source:UsageSource;provider:string;plan:string;model:string|null;
  harness:'claude'|'codex';profile:string|null;launch:string|null;session:string|null;project:string|null;key:string;
  /** New, uncached input. Codex counts cached input inside its input total, so its rows subtract it. */
  in:number;out:number;cache_read:number;cache_write_5m:number;cache_write_1h:number;reasoning:number|null;cost_usd:number|null;
}
type Counts=Pick<UsageRow,'in'|'out'|'cache_read'|'cache_write_5m'|'cache_write_1h'|'reasoning'>;
type Data=Record<string,any>;
const object=(v:unknown):v is Data=>!!v&&typeof v==='object'&&!Array.isArray(v);
const count=(v:unknown):number=>{const n=Number(v);return v!==null&&v!==''&&Number.isFinite(n)&&n>0?Math.round(n):0;};
const label=(v:unknown):string|null=>typeof v==='string'&&v&&v.length<=200?v:null;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function usageDirectory(configRoot:string,home=os.homedir()):string {
  const file=path.join(configRoot,'settings.json');
  let usage:unknown;
  try{usage=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')).usage:undefined;}catch{throw new Error('Host settings must be valid JSON');}
  if(usage!==undefined&&(!object(usage)||Object.keys(usage).some(k=>k!=='directory')||(usage.directory!==undefined&&(typeof usage.directory!=='string'||!path.isAbsolute(usage.directory)||usage.directory.includes('\0')))))throw new Error('usage supports only directory (absolute path)');
  return (usage as {directory?:string}|undefined)?.directory??path.join(home,'.local/state/agent-farm/usage');
}

/** A machine's stable id, made once. Hostnames change with the network; Pane may set the display name. */
export function machineIdentity(directory:string):{id:string;name:string} {
  const file=path.join(directory,'machine.json');
  function read(){
    for(let attempt=0;;attempt++)try{
      const saved=JSON.parse(fs.readFileSync(file,'utf8'));
      if(!/^m_[0-9a-f]{12}$/.test(saved?.id))throw new Error('Invalid machine ID');
      return {id:saved.id,name:label(saved.name)??saved.id};
    }catch(e){
      const code=(e as NodeJS.ErrnoException).code;
      if(code==='ENOENT')return;
      // Older writers created machine.json before filling it.
      if(attempt>=3||!(e instanceof SyntaxError||code==='EBUSY'||code==='EEXIST'))throw new Error('Unreadable '+file);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25);
    }
  }
  const saved=read();if(saved)return saved;
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  return withLock(path.join(directory,'.machine-lock'),()=>{
    const winner=read();if(winner)return winner;
    const identity={id:'m_'+randomBytes(6).toString('hex'),name:os.hostname().replace(/\.(local|lan|home)$/i,'')};
    writeWhole(file,JSON.stringify(identity,null,2)+'\n');
    return identity;
  });
}

/** The repository folder name, never a path: null outside a repository. */
const projects=new Map<string,string|null>();
export function projectName(directory:unknown):string|null {
  if(typeof directory!=='string'||!path.isAbsolute(directory))return null;
  if(projects.has(directory))return projects.get(directory)!;
  let name:string|null=null;
  try{const project=telemetryProject(directory);if(project.git)name=repositoryName(project.id);}
  catch{
    // A removed worktree: Pane and many people keep them under <repo>/worktrees/<name>.
    const parts=directory.split(/[\\/]+/),at=parts.lastIndexOf('worktrees');
    if(at>0)name=parts[at-1]!;
  }
  projects.set(directory,name);return name;
}
const repositoryName=(gitDirectory:string)=>{const base=path.basename(gitDirectory);return (base==='.git'?path.basename(path.dirname(gitDirectory)):base.replace(/\.git$/,''))||null;};

function lock(file:string){
  const pidText=String(process.pid),guard=file+'.guard';
  let owner:fs.BigIntStats;
  // Serialize stale-owner checks and replacement. A second waiter must never move a successor's lock.
  const pause=new Int32Array(new SharedArrayBuffer(4)),deadline=Date.now()+30_000;
  while(!withLock(guard,()=>{
    const held=fs.statSync(file,{throwIfNoEntry:false});
    if(held)try{
      const pid=Number(fs.readFileSync(file,'utf8').split(':')[0]);
      if(!held.size&&Date.now()-held.mtimeMs<60_000)return false;
      if(Number.isSafeInteger(pid)&&pid>0){
        try{process.kill(pid,0);return false;}catch(error){
          if((error as NodeJS.ErrnoException).code!=='ESRCH')return false;
        }
      }
      const stale=file+'.'+randomUUID();
      fs.renameSync(file,stale);
      fs.unlinkSync(stale);
    }catch(error){
      // An older writer can release its lock without taking the guard.
      if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
    }
    // Legacy readers parse the entire file as a number. Publish a complete PID
    // without replacing a lock that an older CLI may have just created.
    const candidate=file+'.'+randomUUID();
    fs.writeFileSync(candidate,pidText,{flag:'wx',mode:0o600});
    try{
      owner=fs.statSync(candidate,{bigint:true});
      fs.linkSync(candidate,file);
      return true;
    }catch(error){
      if((error as NodeJS.ErrnoException).code==='EEXIST')return false;
      throw error;
    }finally{fs.unlinkSync(candidate);}
  })){
    if(Date.now()>=deadline)throw new Error('Another usage run holds '+file);
    Atomics.wait(pause,0,0,200);
  }
  const owns=()=>{
    const current=fs.statSync(file,{bigint:true,throwIfNoEntry:false});
    return current&&current.dev===owner.dev&&current.ino===owner.ino&&current.mtimeNs===owner.mtimeNs&&fs.readFileSync(file,'utf8')===pidText;
  };
  const check=()=>{if(!owns())throw new Error('Lost usage lock '+file);};
  let next=Date.now()+60_000;
  return {
    refresh(){
      if(Date.now()<next)return;
      check();
      const now=new Date();fs.utimesSync(file,now,now);
      owner=fs.statSync(file,{bigint:true});next=Date.now()+60_000;
    },
    check,
    release(){withLock(guard,()=>{if(owns())fs.unlinkSync(file);});}
  };
}

/** A complete final row counts toward deduplication even if the writer missed its newline. */
function finishLine(fd:number){
  const size=fs.fstatSync(fd).size,last=Buffer.alloc(1);
  if(size&&fs.readSync(fd,last,0,1,size-1)===1&&last[0]!==10)fs.writeSync(fd,'\n',size);
}

/** This machine's folder of the ledger, opened for one run under a lock. A key is written once, and a Codex
 *  conversation's rows come from one source, since Codex telemetry and rollouts share no request id. */
export class Ledger {
  readonly folder:string;readonly machine:{id:string;name:string};
  private keys=new Set<string>();private codex=new Map<string,UsageSource>();
  private indexed=new Set<string>();private newlyIndexed:string[]=[];
  private pending:UsageRow[]=[];private lock:ReturnType<typeof lock>;
  added=0;skipped=0;
  constructor(directory:string){
    this.machine=machineIdentity(directory);
    this.folder=path.join(directory,this.machine.id);
    fs.mkdirSync(this.folder,{recursive:true,mode:0o700});
    this.lock=lock(path.join(this.folder,'.lock'));
    try{
      for(const name of fs.readdirSync(this.folder).filter(n=>/^\d{4}-\d{2}\.jsonl$/.test(n)).sort()){
        const fd=fs.openSync(path.join(this.folder,name),'r+');
        try{
          finishLine(fd);
          for(const line of lines(fd)){this.lock.refresh();let row:UsageRow;try{row=JSON.parse(line);}catch{continue;}this.remember(row);}
        }finally{fs.closeSync(fd);}
      }
      const markers=path.join(this.folder,'indexed-sessions');
      if(fs.existsSync(markers)){
        const fd=fs.openSync(markers,'r+');
        try{finishLine(fd);for(const id of lines(fd))this.indexed.add(id);}finally{fs.closeSync(fd);}
      }
    }catch(e){this.lock.release();throw e;}
  }
  private remember(row:UsageRow){this.keys.add(row.key);if(row.harness==='codex'&&row.session&&!this.codex.has(row.session))this.codex.set(row.session,row.source);}
  refresh(){this.lock.refresh();}
  isIndexed(session:string){this.refresh();return this.indexed.has(session);}
  markIndexed(session:string){if(!this.indexed.has(session)){this.indexed.add(session);this.newlyIndexed.push(session);}}
  add(source:UsageSource,fields:Omit<UsageRow,'v'|'machine'|'machine_name'|'source'>){
    this.refresh();
    const other=fields.harness==='codex'&&fields.session?this.codex.get(fields.session):undefined;
    if(this.keys.has(fields.key)||(other&&other!==source)){this.skipped++;return;}
    // Fixed key order keeps every row to the allow-list, whatever the caller passed.
    const row:UsageRow={v:1,ts:fields.ts,machine:this.machine.id,machine_name:this.machine.name,source,provider:fields.provider,plan:fields.plan,model:fields.model,harness:fields.harness,profile:fields.profile,launch:fields.launch,session:fields.session,project:fields.project,key:fields.key,in:fields.in,out:fields.out,cache_read:fields.cache_read,cache_write_5m:fields.cache_write_5m,cache_write_1h:fields.cache_write_1h,reasoning:fields.reasoning,cost_usd:fields.cost_usd};
    this.remember(row);this.pending.push(row);this.added++;
    if(this.pending.length>=5000)this.flush();
  }
  flush(){
    if(!this.pending.length&&!this.newlyIndexed.length)return;
    this.lock.check();
    const months=new Map<string,string[]>();
    for(const row of this.pending){const month=row.ts.slice(0,7);months.set(month,[...(months.get(month)??[]),JSON.stringify(row)]);}
    for(const [month,rows] of months)fs.appendFileSync(path.join(this.folder,month+'.jsonl'),rows.join('\n')+'\n',{mode:0o600});
    this.pending=[];
    // Markers follow their rows, so an interrupted run re-reads those sessions and the keys skip what was written.
    if(this.newlyIndexed.length){fs.appendFileSync(path.join(this.folder,'indexed-sessions'),this.newlyIndexed.join('\n')+'\n',{mode:0o600});this.newlyIndexed=[];}
  }
  close(){try{this.flush();}finally{this.lock.release();}}
}

function eachLine(file:string,ledger:Ledger,visit:(line:string)=>void){
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
  try{if(fs.fstatSync(fd).isFile())for(const line of lines(fd)){ledger.refresh();visit(line);}}finally{fs.closeSync(fd);}
}
function attrs(values:unknown):Data {
  const result:Data=Object.create(null);
  if(Array.isArray(values))for(const a of values)if(object(a)&&typeof a.key==='string'&&object(a.value))result[a.key]=a.value.stringValue??a.value.intValue??a.value.doubleValue??a.value.boolValue;
  return result;
}
const isoTime=(v:unknown):string|null=>typeof v==='string'&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
function nanoTime(v:unknown):string|null {
  if(typeof v!=='string'||!/^[1-9]\d{0,23}$/.test(v))return null;
  const date=new Date(Number(BigInt(v)/1_000_000n));return Number.isFinite(date.getTime())?date.toISOString():null;
}
/** OpenAI counts cached and newly cached input inside the input total; Claude doesn't. */
function openaiCounts(input:unknown,cached:unknown,cacheWrite:unknown,output:unknown,reasoning:unknown):Counts {
  const read=count(cached),write=count(cacheWrite);
  return {in:Math.max(0,count(input)-read-write),out:count(output),cache_read:read,cache_write_5m:write,cache_write_1h:0,reasoning:count(reasoning)};
}

/** Rows from a telemetry store's Claude api_request and Codex response.completed events, once per finished session. */
export function indexStore(store:string,ledger:Ledger){
  const result={store,sessions:0,already_indexed:0,unfinished:0,unreadable:0};
  if(!fs.existsSync(store))return result;
  for(const entry of fs.readdirSync(store,{withFileTypes:true})){
    if(!entry.isDirectory()||!uuid.test(entry.name))continue;
    if(ledger.isIndexed(entry.name)){result.already_indexed++;continue;}
    const directory=path.join(store,entry.name);
    let session:Data;
    try{session=JSON.parse(fs.readFileSync(path.join(directory,'session.json'),'utf8'));if(!object(session)||!object(session.attributes))throw Error();}
    catch{result.unreadable++;continue;}
    const s=session.attributes,harness=s['agent_farm.harness'];
    if(harness==='agy'||harness==='opencode'){
      result.sessions++;
      if(session.state==='finished')ledger.markIndexed(entry.name);else result.unfinished++;
      continue;
    }
    if(harness!=='claude'&&harness!=='codex'){result.unreadable++;continue;}
    const labels={harness,profile:label(s['agent_farm.profile']),launch:label(s['agent_farm.launch.id']),project:typeof s['agent_farm.project.directory']==='string'&&/(^|[\\/])[^\\/]*\.git$/.test(s['agent_farm.project.directory'])?repositoryName(s['agent_farm.project.directory']):null} as const;
    const logs=path.join(directory,'logs.jsonl');
    if(fs.existsSync(logs))try{eachLine(logs,ledger,line=>{
      if(!line.includes('"api_request"')&&!line.includes('"response.completed"'))return;
      let payload:Data;try{payload=JSON.parse(line);}catch{return;}
      for(const resource of Array.isArray(payload.resourceLogs)?payload.resourceLogs:[])for(const scope of Array.isArray(resource?.scopeLogs)?resource.scopeLogs:[])for(const record of Array.isArray(scope?.logRecords)?scope.logRecords:[]){
        const a=attrs(record?.attributes),ts=isoTime(a['event.timestamp'])??nanoTime(record?.timeUnixNano)??nanoTime(record?.observedTimeUnixNano);
        if(!ts)continue;
        if(harness==='claude'&&a['event.name']==='api_request'&&label(a.request_id)){
          const split=a.cache_creation_5m_tokens!==undefined||a.cache_creation_1h_tokens!==undefined;
          ledger.add('agent-farm',{...labels,ts,provider:a['anthropic.custom_base_url']===true||a['anthropic.custom_base_url']==='true'?'custom':'anthropic',plan:label(a['anthropic.plan'])??'unknown',model:label(a.model),session:label(a['session.id']),key:a.request_id,
            in:count(a.input_tokens),out:count(a.output_tokens),cache_read:count(a.cache_read_tokens),cache_write_5m:split?count(a.cache_creation_5m_tokens):count(a.cache_creation_tokens),cache_write_1h:split?count(a.cache_creation_1h_tokens):0,reasoning:null,
            cost_usd:a.cost_usd!==undefined&&Number.isFinite(Number(a.cost_usd))?Number(a.cost_usd):null});
        }
        if(harness==='codex'&&a['event.name']==='codex.sse_event'&&a['event.kind']==='response.completed'){
          const conversation=label(a['conversation.id']);if(!conversation)continue;
          ledger.add('agent-farm',{...labels,ts,provider:'openai',plan:'unknown',model:label(a.model),session:conversation,key:conversation+'@'+ts,
            ...openaiCounts(a.input_token_count,a.cached_token_count,a.cache_write_token_count,a.output_token_count,a.reasoning_token_count),cost_usd:null});
        }
      }
    });}catch{result.unreadable++;continue;}
    result.sessions++;
    if(session.state==='finished')ledger.markIndexed(entry.name);else result.unfinished++;
  }
  return result;
}

function* walk(directory:string,match:(name:string)=>boolean):Generator<string> {
  let entries:fs.Dirent[];
  try{entries=fs.readdirSync(directory,{withFileTypes:true});}catch{return;}
  for(const entry of entries){
    const file=path.join(directory,entry.name);
    if(entry.isDirectory())yield* walk(file,match);else if(entry.isFile()&&match(entry.name))yield file;
  }
}

/** Rows from Claude Code transcripts: each request's final usage, by request id. Transcripts don't say the plan. */
export function importClaude(projects:string,ledger:Ledger){
  const result={directory:projects,files:0,requests:0};
  for(const file of walk(projects,name=>name.endsWith('.jsonl'))){
    const requests=new Map<string,Parameters<Ledger['add']>[1]>();
    try{eachLine(file,ledger,line=>{
      if(!line.includes('"requestId"')||!line.includes('"usage"'))return;
      let o:Data;try{o=JSON.parse(line);}catch{return;}
      const m=o.message,id=label(o.requestId),ts=isoTime(o.timestamp);
      if(o.type!=='assistant'||!id||!ts||!object(m)||!object(m.usage)||m.model==='<synthetic>')return;
      const u=m.usage,split=object(u.cache_creation);
      // A response spans several lines; the last carries its final counts and time.
      requests.set(id,{ts,provider:'anthropic',plan:'unknown',model:label(m.model),harness:'claude',profile:null,launch:null,session:label(o.sessionId),project:projectName(o.cwd),key:id,
        in:count(u.input_tokens),out:count(u.output_tokens),cache_read:count(u.cache_read_input_tokens),cache_write_5m:split?count(u.cache_creation.ephemeral_5m_input_tokens):count(u.cache_creation_input_tokens),cache_write_1h:split?count(u.cache_creation.ephemeral_1h_input_tokens):0,reasoning:null,cost_usd:null});
    });}catch{continue;}
    result.files++;result.requests+=requests.size;
    for(const row of requests.values())ledger.add('claude-transcript',row);
  }
  return result;
}

/** Rows from Codex rollouts: token_usage_record per response, or, in older rollouts, each change of token_count. */
export function importCodex(sessions:string,ledger:Ledger){
  const result={directory:sessions,files:0,requests:0};
  for(const file of walk(sessions,name=>/^rollout-.*\.jsonl$/.test(name))){
    let meta:Data={},model:string|null=null,plan='unknown',previous:unknown;
    type Row=Omit<Parameters<Ledger['add']>[1],'plan'>;
    const records:Row[]=[],fallback:Row[]=[];
    try{eachLine(file,ledger,line=>{
      if(!['"session_meta"','"turn_context"','"token_count"','"token_usage_record"'].some(type=>line.includes(type)))return;
      let o:Data;try{o=JSON.parse(line);}catch{return;}
      const p=o.payload,ts=isoTime(o.timestamp);
      if(!object(p))return;
      if(o.type==='session_meta'){meta=p;return;}
      if(o.type==='turn_context'){model=label(p.model)??model;return;}
      const base={provider:label(meta.model_provider)??'openai',harness:'codex',profile:null,launch:null,project:projectName(meta.cwd),cost_usd:null} as const;
      if(o.type==='token_usage_record'&&ts&&object(p.usage)&&label(p.response_id)){
        const u=p.usage;
        records.push({...base,ts,model:label(p.model)??model,session:label(p.thread_id)??label(meta.id),key:p.response_id,...openaiCounts(u.input_tokens,u.cached_input_tokens,u.cache_write_input_tokens,u.output_tokens,u.reasoning_output_tokens)});
      }
      if(o.type==='event_msg'&&p.type==='token_count'){
        plan=label(p.rate_limits?.plan_type)??plan;
        const info=p.info,total=info?.total_token_usage?.total_tokens,u=info?.last_token_usage,session=label(meta.id);
        if(!ts||!object(u)||!session||total===undefined||total===previous)return;
        previous=total;
        fallback.push({...base,ts,model,session,key:session+'@'+ts,...openaiCounts(u.input_tokens,u.cached_input_tokens,u.cache_write_input_tokens,u.output_tokens,u.reasoning_output_tokens)});
      }
    });}catch{continue;}
    const rows=records.length?records:fallback;
    result.files++;result.requests+=rows.length;
    // The plan shows up after the first request; one account runs a rollout.
    for(const row of rows)ledger.add('codex-rollout',{...row,plan});
  }
  return result;
}

export function claudeProjects(env:NodeJS.ProcessEnv=process.env,home=os.homedir()):string {return path.join(env.CLAUDE_CONFIG_DIR??path.join(home,'.claude'),'projects');}
/** The native Codex home and the per-profile homes Agent Farm launches Codex with. */
export function codexSessions(env:NodeJS.ProcessEnv=process.env,home=os.homedir()):string[] {
  const homes=[nativeCodexHome(env,home)],proof=path.join(home,'.cache/agent-farm/native-proof');
  try{for(const entry of fs.readdirSync(proof,{withFileTypes:true}))if(entry.isDirectory())homes.push(path.join(proof,entry.name));}catch{}
  return homes.flatMap(h=>[path.join(h,'sessions'),path.join(h,'archived_sessions')]).filter(d=>fs.existsSync(d));
}

export function usageCommand(args:string[]){
  const operation=args[1];
  if(operation!=='index'&&operation!=='import')throw new Error('Use agent-farm usage index|import');
  const {values,positionals}=parseArgs({args:args.slice(2),options:{'config-root':{type:'string',default:path.join(os.homedir(),'.config/agent-farm')},directory:{type:'string'}}});
  if(positionals.length)throw new Error('Unexpected arguments');
  if(operation==='import'&&values.directory!==undefined)throw new Error('--directory applies to usage index');
  const root=path.resolve(values['config-root']!);
  const ledger=new Ledger(usageDirectory(root));
  let report:Data;
  try{
    if(operation==='index'){
      report={telemetry:indexStore(path.resolve(values.directory??resolveTelemetry(root).directory),ledger)};
    }else report={claude:importClaude(claudeProjects(),ledger),codex:codexSessions().map(d=>importCodex(d,ledger)).reduce((sum,r)=>({files:sum.files+r.files,requests:sum.requests+r.requests}),{files:0,requests:0})};
  }finally{ledger.close();}
  console.log(JSON.stringify({ledger:ledger.folder,machine:ledger.machine,added:ledger.added,skipped:ledger.skipped,...report},null,2));
}
