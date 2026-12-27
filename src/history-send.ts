import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseArgs,promisify} from 'node:util';
import {gzip} from 'node:zlib';
import {historySignIn,readSignIn,sessionOf} from './history.js';
import {Secrets} from './history-secrets.js';
import {messagesOf,type Message} from './history-transcript.js';
import {Registry,registryAddress} from './publish.js';
import {codexConversations,launchRecords,resolveTelemetry,savedSessions,type LaunchRecord,type SavedSession} from './runtime.js';

const pack=promisify<Buffer,Buffer>(gzip);
const pieceLimit=8*1024*1024,fileLimit=25*1024*1024,longestText=100_000;
/** Bytes sent for one Session before the others get their turn, and how fast a long past goes. The service takes 256 MiB a
 *  minute from a person, so this leaves room for the Sessions people are working in. */
const turnLimit=4*pieceLimit,bytesPerSecond=3*1024*1024;
/** Folders that are never a Session's own work. Hidden ones and other repositories are left out too. */
const leftOut=new Set(['node_modules','bower_components','vendor','venv','__pycache__','dist','build','out','target','coverage','Pods','DerivedData']);
const secretFile=/\.(env|pem|key|p12|pfx|jks|keystore|kdbx|ppk|asc|gpg|age|tfvars|tfstate)$|^id_(rsa|dsa|ecdsa|ed25519)|(secret|credential|passw(or)?d|service[-_]?account|(^|[-_.])tokens?\.)(?!.*\.(md|html?)$)|^auth\.json$|\.har$|storage[-_]?state.*\.json$|^cookies?\.(txt|json|sqlite)$|^[._]?(netrc|pgpass)$/i;
/** Files that aren't text are sent only when people look at them. The rest is databases, archives and programs. */
const media=/\.(png|jpe?g|gif|webp|ico|pdf|mp4|webm|mov|mp3|wav|m4a|woff2?)$/i;
const identifier=/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

interface Facts{name:string;agent:string;model:string|null;started_at:string;ended_at:string|null}
interface Remote extends Facts{computer:string;conversations:Array<Facts&{id:string;kind:string;first?:number;next:number}>;files:Array<{path:string;size:number;updated_at:string}>;records:Array<{stream:string;first?:number;next:number}>}
/** How far a transcript has been read: the byte, the messages before it, and what it says about itself. */
interface Read{offset:number;count:number;agent?:string;model?:string;started_at?:string}
/** What this process remembers about a Session. Losing it costs only reading again. */
interface Memory{organization:string;service:string;rule:string;again:boolean;failures:number;ended?:number;leftOut:string[];hiddenNames:number;remote?:Remote;asked:number;waitUntil:number;finished:boolean;complete:boolean;told?:string;reads:Map<string,Read>;files:Map<string,number>;used:number;behind?:boolean}

class Refused extends Error{constructor(readonly status:number,message:string,readonly retryAfter=0){super(message);}}
/** The rule for this Session changed, or the person signed out, so nothing more is sent under the old one. */
class Stopped extends Error{}
class Later extends Error{}

const sizeOf=(file:string)=>{try{return fs.statSync(file).size;}catch{return 0;}};
const isFolder=(file:string)=>{try{return fs.statSync(file).isDirectory();}catch{return false;}};
const sameTime=(a:string|null|undefined,b:string|null|undefined)=>(a?Date.parse(a):null)===(b?Date.parse(b):null);

/** The next whole lines of an append-only file, or nothing until a line is finished. A line too long to send becomes
 *  blanks of the same length, so hiding secrets never works on half a line. */
export function readPiece(file:string,offset:number,limit=pieceLimit):Buffer|undefined{
 // Windows would read a folder as an empty file.
 if(isFolder(file))throw Object.assign(new Error('This is a folder'),{code:'EISDIR'});
 let descriptor:number;try{descriptor=fs.openSync(file,'r');}catch{return undefined;}
 try{
  const before=Buffer.alloc(1),size=Math.min(limit,fs.fstatSync(descriptor).size-offset);if(size<=0)return undefined;
  const bytes=Buffer.alloc(size),piece=bytes.subarray(0,fs.readSync(descriptor,bytes,0,size,offset));
  const midway=offset>0&&fs.readSync(descriptor,before,0,1,offset-1)===1&&before[0]!==10,full=piece.length===limit;
  const end=midway?piece.indexOf(10)+1:piece.lastIndexOf(10)+1;
  if(!end)return full?piece.fill(32):undefined;
  const lines=piece.subarray(0,end);if(midway)lines.fill(32,0,end-1);
  return lines;
 }finally{fs.closeSync(descriptor);}
}

/** Sends the Sessions session-history.json lists. It keeps nothing on disk: the service says what it has. */
export class Sender{
 private memories=new Map<string,Memory>();private records=new Map<string,{changed:number;record:LaunchRecord}>();private owned=new Map<string,LaunchRecord[]>();private telemetry=new Map<string,{launch:string;codex:boolean;content:boolean;read:number;conversations:Set<string>}>();
 private found=new Map<string,{file?:string;again:number}>();private secrets:Secrets;private waitUntil=0;private behindUntil=0;
 constructor(private readonly root:string,private readonly tell:(line:object)=>void=()=>{},private readonly env:NodeJS.ProcessEnv=process.env,private readonly home=os.homedir()){this.secrets=new Secrets(env);}

 /** One round over every saved Session. `whole` also looks at files and telemetry. When more is waiting, the milliseconds until its turn. */
 async pass(whole=true):Promise<number|undefined>{
  if(Date.now()<this.waitUntil)return;
  const sessions=savedSessions(this.root);let more=false;
  for(const id of this.memories.keys())if(!sessions.some(session=>session.id===id))this.memories.delete(id);
  const signIn=readSignIn(this.root);if(!sessions.length||!signIn)return;
  this.readRecords();this.readTelemetry();this.owned=new Map();
  for(const {record} of this.records.values()){const owner=sessionOf(sessions,record.id,id=>this.records.get(id)?.record);if(owner)this.owned.set(owner.id,[...(this.owned.get(owner.id)??[]),record]);}
  if([...this.owned.values()].flat().some(record=>record.harness==='codex'))for(const [folder,item] of this.telemetry)if(item.codex)item.read=codexConversations(path.join(this.store(),folder,'logs.jsonl'),item.conversations,item.read);
  for(const session of sessions){
   const rule=JSON.stringify(session);let memory=this.memories.get(session.id);
   const again=fs.existsSync(againFile(this.root,session));
   // Another service or organization, or saved again after it was deleted: nothing from before counts.
   if(!memory||memory.organization!==session.organization||memory.service!==signIn.registry||(again&&!memory.again)){memory={organization:session.organization,service:signIn.registry,rule,again,failures:0,leftOut:[],hiddenNames:0,asked:0,waitUntil:0,finished:false,complete:false,reads:new Map(),files:new Map(),used:0};this.memories.set(session.id,memory);}
   // A new name or another worker: what was read and sent still counts.
   if(memory.rule!==rule)Object.assign(memory,{rule,waitUntil:0,finished:false,complete:false});
   memory.ended=session.ended_at?memory.ended??Date.now():undefined;
   if(memory.finished||Date.now()<memory.waitUntil)continue;
   if(memory.behind&&Date.now()<this.behindUntil){more=true;continue;}
   memory.used=0;const began=Date.now();
   try{
    // Everything is looked at until one whole round went well: "saved" is said only from then on.
    const all=whole||!memory.complete;await this.session(session,memory,all);memory.failures=0;memory.behind=false;memory.complete=true;
    // Agents write their last words and telemetry as they close, so an ended Session is looked at for a minute more.
    if(all&&memory.ended!==undefined&&began-memory.ended>=60_000)memory.finished=true;
    if([...memory.remote!.conversations,...memory.remote!.records].some(item=>item.first))this.say(session,memory,'waiting','The beginning isn\'t saved. Delete this Session at the service, then run agent-farm history again');
    else this.say(session,memory,'saved');
   }catch(error){
    memory.complete=false;
    if(error instanceof Later){more=memory.behind=true;this.behindUntil=Math.max(Date.now(),this.behindUntil)+memory.used/bytesPerSecond*1000;this.say(session,memory,'sending');continue;}
    memory.remote=undefined;
    if(error instanceof Stopped)continue;
    // A file error names a path, so only its code is said.
    this.say(session,memory,'waiting',(error as NodeJS.ErrnoException).code??(error as Error).message);
    const status=error instanceof Refused?error.status:0,asked=error instanceof Refused?error.retryAfter:0,backOff=Math.min(60,5*2**memory.failures++);
    // Signed out, or too much at once: that goes for every Session. Anything else waits on its own.
    if(status===401||status===429){this.waitUntil=Date.now()+(status===429?asked||60:backOff)*1000;return;}
    memory.waitUntil=Date.now()+(status===409?1:status>=400&&status<500?60:Math.max(asked,backOff))*1000;
   }
  }
  return more?Math.max(0,this.behindUntil-Date.now()):undefined;
 }
 private say(session:SavedSession,memory:Memory,state:string,reason?:string){
  const line={session:session.id,organization:session.organization,state,...(reason?{reason}:{}),...(memory.leftOut.length?{left_out:memory.leftOut}:{}),...(memory.hiddenNames?{left_out_files:memory.hiddenNames}:{})},told=JSON.stringify(line);
  if(memory.told!==told){memory.told=told;this.tell(line);}
 }

 private allowed(session:SavedSession){
  const memory=this.memories.get(session.id);
  return !!memory&&readSignIn(this.root)?.registry===memory.service&&(memory.again||!fs.existsSync(againFile(this.root,session)))&&savedSessions(this.root).some(now=>JSON.stringify(now)===memory.rule);
 }
 private async ask(session:SavedSession,method:string,route:string,body?:Buffer|object,headers:Record<string,string>={}):Promise<any>{
  const bytes=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body)),packed=bytes&&await pack(bytes);
  this.memories.get(session.id)!.used+=bytes?.length??0;
  const signIn=readSignIn(this.root);if(!signIn||!this.allowed(session))throw new Stopped();
  const cancel=new AbortController(),watch=setInterval(()=>{if(!this.allowed(session))cancel.abort();},250),slow=setTimeout(()=>cancel.abort(),120_000);
  try{
   const response=await fetch(`${signIn.registry}/v1/organizations/${session.organization}/sessions/${session.id}${route}`,{method,redirect:'error',signal:cancel.signal,headers:{authorization:'Bearer '+signIn.token,...(packed?{'content-type':Buffer.isBuffer(body)?'application/octet-stream':'application/json','content-encoding':'gzip'}:{}),...headers},...(packed?{body:new Uint8Array(packed)}:{})});
   const value=await response.json().catch(()=>({})) as any;
   if(!response.ok)throw new Refused(response.status,`The history service answered ${response.status}: ${String(value.error??'').slice(0,200)}`,Number(response.headers.get('retry-after'))||0);
   return value;
  }catch(error){
   if(error instanceof Refused)throw error;
   if(!this.allowed(session))throw new Stopped();
   throw new Error('Can\'t reach the history service');
  }finally{clearInterval(watch);clearTimeout(slow);}
 }
 private takeTurns(memory:Memory){if(memory.used>=turnLimit)throw new Later();}

 private async session(session:SavedSession,memory:Memory,whole:boolean){
  if(memory.again){
   await this.ask(session,'PUT','',{name:this.word(session.name),computer:this.word(session.computer),agent:'unknown',model:null,started_at:session.started_at,ended_at:session.ended_at??null,again:true});
   fs.rmSync(againFile(this.root,session),{force:true});memory.again=false;
  }
  if(!memory.remote||Date.now()-memory.asked>30_000){
   memory.remote=await this.ask(session,'GET','').catch(error=>{if(error.status===404)return undefined;throw error;});memory.asked=Date.now();
  }
  const own=this.owned.get(session.id)??[];this.secrets.watch([session.directory,...own.map(record=>record.directory)]);
  const transcripts=new Map<string,{kind:string;name:string;ended_at:string|null}>();
  const add=(file:string|undefined,kind:string,name:string)=>{if(file&&!transcripts.has(file))transcripts.set(file,{kind,name,ended_at:session.ended_at??null});};
  for(const agent of session.agents){
   const record=agent.launch?this.records.get(agent.launch)?.record:undefined;
   if(record)for(const file of this.transcripts(session,record))add(file,agent.kind,agent.name);
   for(const file of agent.transcripts??[])add(file,agent.kind,agent.name);
  }
  for(const record of own)if(!session.agents.some(agent=>agent.launch===record.id))for(const file of this.transcripts(session,record))add(file,'worker',record.profile);
  memory.leftOut=this.leftOut(session,own,new Set([...transcripts.keys()].map(conversationId)),memory.remote);

  const lead=[...transcripts.keys()][0];
  const facts=async()=>{
   const remote=memory.remote,known=lead?this.read(memory,lead):undefined,saved=remote?.conversations.find(item=>item.id===(lead&&conversationId(lead)));
   const now={name:this.word(session.name),computer:this.word(session.computer),agent:known?.agent??saved?.agent??remote?.agent??own[0]?.harness??'unknown',model:known?.model??saved?.model??remote?.model??null,started_at:session.started_at,ended_at:session.ended_at??null};
   if(remote&&!changed(remote,now)&&remote.computer===now.computer)return;
   await this.ask(session,'PUT','',now);memory.remote={conversations:[],files:[],records:[],...remote,...now};
  };
  await facts();
  for(const [file,agent] of transcripts)await this.conversation(session,memory,file,agent);
  // The agent and its model are in its conversation.
  await facts();
  if(!whole)return;
  await this.launches(session,memory);
  await this.files(session,memory);
 }
 private word(text:string){return this.secrets.hide(text).slice(0,200);}
 private read(memory:Memory,file:string):Read{let read=memory.reads.get(file);if(!read){read={offset:0,count:0};memory.reads.set(file,read);}return read;}

 /** Messages go before the raw lines they came from, so when the raw lines are saved the messages are too. */
 private async conversation(session:SavedSession,memory:Memory,file:string,agent:{kind:string;name:string;ended_at:string|null}){
  const id=conversationId(file),remote=memory.remote!,stream=`conversation.${id}.jsonl`,read=this.read(memory,file);if(!identifier.test(id))return;
  let saved=remote.conversations.find(item=>item.id===id);
  const facts=async()=>{
   const now={kind:agent.kind,name:this.word(agent.name),agent:read.agent??saved?.agent??'unknown',model:read.model??saved?.model??null,started_at:read.started_at??saved?.started_at??session.started_at,ended_at:agent.ended_at};
   if(saved&&!changed(saved,now)&&saved.kind===now.kind)return;
   await this.ask(session,'PUT',`/conversations/${id}`,now);
   if(saved)Object.assign(saved,now);else{saved={id,next:0,...now};remote.conversations.push(saved);}
  };
  const raw=()=>remote.records.find(item=>item.stream===stream)?.next??0;
  // The service has less than was read here: the Session was deleted and is saved again, so read it again.
  if((saved?.next??0)<read.count||raw()<read.offset)Object.assign(read,{offset:0,count:0});
  if(saved&&!read.offset&&raw()>=sizeOf(file)){await facts();return;}
  for(;;){
   const piece=readPiece(file,read.offset);if(!piece)break;
   const messages:Message[]=[],next:Read={...read,offset:read.offset+piece.length};
   for(const line of piece.toString('utf8').split('\n')){
    const found=messagesOf(line);if(!found)continue;
    if(found.env)this.secrets.learnText(found.env);
    next.agent??=found.agent;next.started_at??=found.at;next.model=found.model??next.model;messages.push(...found.messages);
   }
   next.count+=messages.length;this.secrets.learn();
   Object.assign(read,{agent:next.agent,started_at:next.started_at,model:next.model});
   // A conversation that has only its settings so far waits for its first message.
   if(!read.agent&&piece.length<pieceLimit)break;
   await facts();
   while(saved!.next<next.count){
    const batch:Message[]=[];let bytes=0;
    for(const message of messages.slice(saved!.next-read.count)){
     const text=this.secrets.hide(message.text).slice(0,longestText),size=Buffer.byteLength(JSON.stringify(text))+100;
     if(batch.length===500||bytes+size>pieceLimit-1000)break;
     batch.push({...message,text});bytes+=size;
    }
    saved!.next=(await this.ask(session,'POST',`/conversations/${id}/messages`,{from:saved!.next,messages:batch})).next;
   }
   if(raw()<next.offset)await this.append(session,memory,stream,piece,read.offset);
   Object.assign(read,next);this.takeTurns(memory);
  }
  if(saved)await facts();
 }
 private async append(session:SavedSession,memory:Memory,stream:string,piece:Buffer,start:number){
  let record=memory.remote!.records.find(item=>item.stream===stream);
  const from=Math.max(start,record?.next??0),{next}=await this.ask(session,'POST',`/records/${stream}?offset=${from}`,this.secrets.hideBytes(piece,true).subarray(from-start));
  if(record)record.next=next;else memory.remote!.records.push(record={stream,next});
 }
 /** Agent Farm's telemetry for the Session's launches. A resumed launch has one folder for each start, so streams are named by folder. */
 private async launches(session:SavedSession,memory:Memory){
  const store=this.store(),launches=new Set([...session.agents.flatMap(agent=>agent.launch??[]),...(this.owned.get(session.id)??[]).map(record=>record.id)]);
  for(const [folder,{launch,content}] of this.telemetry){
   const facts=path.join(store,folder,'session.json');if(!launches.has(launch)||!identifier.test(folder))continue;
   // Telemetry that captures content holds the conversation too.
   if(content&&memory.leftOut.includes(launch))continue;
   const next=(stream:string)=>memory.remote!.records.find(item=>item.stream===stream)?.next??0;
   for(const signal of ['logs','traces','metrics']){
    const stream=`telemetry.${folder}.${signal}.jsonl`;
    for(let piece;(piece=readPiece(path.join(store,folder,signal+'.jsonl'),next(stream)));){this.secrets.learn();await this.append(session,memory,stream,piece,next(stream));this.takeTurns(memory);}
   }
   const last=`telemetry.${folder}.session.json`;
   if(!next(last))try{const bytes=fs.readFileSync(facts);if(JSON.parse(bytes.toString()).state==='finished')await this.append(session,memory,last,bytes,0);}catch(error){if(!(error instanceof SyntaxError)&&(error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  }
 }
 private async files(session:SavedSession,memory:Memory){
  const saved=new Map(memory.remote!.files.map(file=>[file.path,file]));memory.hiddenNames=0;this.secrets.learn();
  for(const {file,name,size,changed} of sessionFiles(session.directory)){
   // A name is sent as it is or not at all: a changed one could be another file's.
   if(this.secrets.hide(name)!==name){memory.hiddenNames++;continue;}
   const there=saved.get(name);
   // Remembered only while the service still lists it, or when the service refused it.
   const last=memory.files.get(name);
   if(last===-changed||(there&&(last===changed||(last===undefined&&there.size===size&&Date.parse(there.updated_at)>changed))))continue;
   let bytes:Buffer;try{bytes=fs.readFileSync(file);}catch{continue;}
   if(bytes.length>fileLimit)continue;
   this.secrets.learn();
   if(!media.test(name)){try{if(bytes.includes(0))continue;new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{continue;}bytes=this.secrets.hideBytes(bytes);}
   // One file the service won't take must not hold up the rest.
   const taken=await this.ask(session,'PUT','/files',bytes,{'file-name':encodeURIComponent(name)}).then(()=>true,error=>{if(![400,413].includes(error.status))throw error;return false;});
   if(taken&&!there)memory.remote!.files.push({path:name,size,updated_at:new Date().toISOString()});
   memory.files.set(name,taken?changed:-changed);this.takeTurns(memory);
  }
 }

 private readRecords(){
  const folder=launchRecords(this.home);let names:string[];try{names=fs.readdirSync(folder);}catch{return;}
  for(const name of names){
   if(!name.endsWith('.json'))continue;
   try{const file=path.join(folder,name),changed=fs.statSync(file).mtimeMs,id=name.slice(0,-5);if(this.records.get(id)?.changed!==changed)this.records.set(id,{changed,record:JSON.parse(fs.readFileSync(file,'utf8'))});}catch{/* being replaced, or pruned */}
  }
 }
 private store(){return resolveTelemetry(this.root,undefined,this.env,this.home).directory;}
 private readTelemetry(){
  const store=this.store();let folders:string[];try{folders=fs.readdirSync(store);}catch{return;}
  for(const folder of folders)if(!this.telemetry.has(folder))try{const {attributes}=JSON.parse(fs.readFileSync(path.join(store,folder,'session.json'),'utf8'));this.telemetry.set(folder,{launch:String(attributes['agent_farm.launch.id']),codex:attributes['agent_farm.harness']!=='claude',content:attributes['agent_farm.capture_content']===true,read:0,conversations:new Set()});}catch{/* not written yet */}
 }
 /** The conversations a launch wrote, where that is certain. */
 private transcripts(session:SavedSession,record:LaunchRecord):string[]{
  if(record.harness==='claude')return !this.claudeOwn(session,record)?[]:this.find(record,record.id,()=>this.claudeTranscript(record));
  return this.codexNames(session,record).ids.flatMap(id=>this.find(record,id,()=>this.codexTranscript(record,id)));
 }
 /** One not found is looked for again, less often as the launch gets older. */
 private find(record:LaunchRecord,id:string,look:()=>string|undefined):string[]{
  let known=this.found.get(id);
  if(!known||(!known.file&&Date.now()>=known.again)){known={file:look(),again:Date.now()+Math.min(60_000,Math.max(0,Date.now()-Date.parse(record.started_at))/10)};this.found.set(id,known);}
  return known.file?[known.file]:[];
 }
 private claudeTranscript(record:LaunchRecord){
  const projects=path.join(record.claude_home??this.env.CLAUDE_CONFIG_DIR??path.join(this.home,'.claude'),'projects'),name=(record.native_session_id??record.id)+'.jsonl';
  try{return fs.readdirSync(projects).map(folder=>path.join(projects,folder,name)).find(file=>fs.existsSync(file));}catch{return undefined;}
 }
 private inside(session:SavedSession){return new Set([...session.agents.map(agent=>agent.launch),...(this.owned.get(session.id)??[]).map(item=>item.id)]);}
 /** Whether a Claude launch's conversation belongs to this Session alone. Claude names one after the launch that began it,
  *  and --switch-profile continues it under a new launch: both must be in this Session, and no launch outside may have it. */
 private claudeOwn(session:SavedSession,record:LaunchRecord){
  const inside=this.inside(session),id=record.native_session_id??record.id;
  return inside.has(id)&&![...this.records.values()].some(({record:other})=>other.native_session_id===id&&!inside.has(other.id));
 }
 /** The launches with a conversation that isn't sent: one that is not this Session's alone, or none found at all, unless
  *  the host named one for the launch or the service has it from before. */
 private leftOut(session:SavedSession,own:LaunchRecord[],sent:Set<string>,remote?:Remote):string[]{
  return [...new Set([...session.agents.flatMap(agent=>agent.launch??[]),...own.map(record=>record.id)])].filter(launch=>{
   const record=this.records.get(launch)?.record,claude=record?.harness==='claude'?[record.native_session_id??launch]:undefined;
   const {ids,others}=claude?this.claudeOwn(session,record!)?{ids:claude,others:[]}:{ids:[],others:claude}:record?.harness==='codex'?this.codexNames(session,record):{ids:[launch],others:[]};
   return others.some(id=>!sent.has(id))||(!ids.some(id=>sent.has(id)||remote?.conversations.some(item=>item.id===id))&&!session.agents.some(agent=>agent.launch===launch&&agent.transcripts?.length));
  });
 }
 /** The conversations known to be a Codex launch's: Codex names them in every event it reports to the launch's own
  *  telemetry, and a resume records one that was. Left out are one a resume only guessed, and one that a launch outside
  *  this Session names too. `others` are those left out. */
 private codexNames(session:SavedSession,record:LaunchRecord):{ids:string[];others:string[]}{
  const inside=this.inside(session),named=new Set(record.native_session_id?[record.native_session_id]:[]);
  for(const item of this.telemetry.values())if(item.launch===record.id)for(const id of item.conversations)named.add(id);
  const elsewhere=(id:string)=>[...this.records.values()].some(({record:other})=>other.native_session_id===id&&!inside.has(other.id))||[...this.telemetry.values()].some(item=>item.conversations.has(id)&&!inside.has(item.launch));
  const ids=[...named].filter(id=>(id!==record.native_session_id||record.native_session_known)&&!elsewhere(id));
  return {ids,others:[...named].filter(id=>!ids.includes(id))};
 }
 private codexTranscript(record:LaunchRecord,id:string){
  const sessions=path.join(record.codex_home??'','sessions');let name:string|undefined;
  try{name=record.codex_home&&(fs.readdirSync(sessions,{recursive:true}) as string[]).find(file=>file.endsWith(`-${id}.jsonl`));}catch{/* nothing said yet */}
  if(!name)return undefined;
  // A native subagent's events are here too, and its results are in the conversation that asked.
  const file=path.join(sessions,name);
  try{const meta=JSON.parse(readPiece(file,0)!.toString('utf8').split('\n',1)[0]!).payload;return meta.parent_thread_id||meta.thread_source==='subagent'?undefined:file;}catch{return undefined;}
 }
}
/** Asks the sender to save a deleted Session again. The sender does it itself, so nothing it sends can land in between. */
const againFile=(root:string,session:SavedSession)=>path.join(root,'history-again',`${session.organization}.${session.id}`);
const conversationId=(file:string)=>/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i.exec(file)?.[1]??path.basename(file,'.jsonl');
const changed=(saved:Facts,now:Facts)=>saved.name!==now.name||saved.agent!==now.agent||saved.model!==now.model||!sameTime(saved.started_at,now.started_at)||!sameTime(saved.ended_at,now.ended_at);

/** A Session folder's files, without what is hidden, generated, another repository, secret by name or too large. Links aren't followed. */
export function* sessionFiles(directory:string,inside=''):Generator<{file:string;name:string;size:number;changed:number}>{
 let entries:fs.Dirent[];try{entries=fs.readdirSync(path.join(directory,inside),{withFileTypes:true});}catch{return;}
 if(inside&&entries.some(entry=>entry.name==='.git'))return;
 for(const entry of entries){
  const name=inside?`${inside}/${entry.name}`:entry.name,file=path.join(directory,name);
  if(entry.name.startsWith('.')||name.length>500||/[\p{C}\\]/u.test(entry.name))continue;
  if(entry.isDirectory()){if(!leftOut.has(entry.name))yield* sessionFiles(directory,name);continue;}
  if(!entry.isFile()||secretFile.test(entry.name))continue;
  try{const {size,mtimeMs}=fs.statSync(file);if(size<=fileLimit)yield {file,name,size,changed:mtimeMs};}catch{/* gone */}
 }
}

const usage='Use: agent-farm history sign-in --service URL | sign-out | send [--follow] | again SESSION';
export async function historyCommand(args:string[]){
 const {values,positionals}=parseArgs({args:args.slice(1),allowPositionals:true,options:{'config-root':{type:'string',default:path.join(os.homedir(),'.config/agent-farm')},service:{type:'string'},follow:{type:'boolean'}}});
 const root=path.resolve(values['config-root']!),[action,id]=positionals,service='history service';
 if(positionals.length!==(action==='again'?2:1)||(values.service!==undefined)!==(action==='sign-in')||(values.follow&&action!=='send'))throw new Error(usage);
 if(action==='sign-in'){
  const url=registryAddress(values.service!,service),me=await new Registry(url,historySignIn(root),service).call('GET','me');
  console.log(JSON.stringify({service:url,login:me.login,organizations:me.organizations},null,2));return;
 }
 const signIn=readSignIn(root);
 if(action==='sign-out'){
  // Signed out here first, so it holds even when the service can't be reached.
  fs.rmSync(historySignIn(root),{force:true});
  const ended=!signIn||await fetch(signIn.registry+'/v1/sign-out',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10_000),headers:{authorization:'Bearer '+signIn.token}}).then(response=>response.ok||response.status===401,()=>false);
  console.log(ended?'Signed out.':'Signed out on this computer. The service couldn\'t be reached, so the sign-in there ends after 30 days without use.');return;
 }
 if(action==='again'){
  const session=savedSessions(root).find(item=>item.id===id);if(!session)throw new Error(`Session ${id} isn't listed as saved`);
  if(!signIn)throw new Error('Sign in first: agent-farm history sign-in --service URL');
  const file=againFile(root,session);fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});fs.writeFileSync(file,'',{mode:0o600});
  console.log(`Session ${id} will be saved again from its beginning, the next time agent-farm history send looks (every 5 seconds with --follow).`);return;
 }
 if(action!=='send')throw new Error(usage);
 // Agents come first.
 try{os.setPriority(10);}catch{/* not allowed here */}
 const states=new Map<string,string>();
 const sender=new Sender(root,line=>{const {session,state}=line as {session:string;state:string};states.set(session,state);console.log(JSON.stringify(line));});
 const pause=(time:number)=>new Promise(resolve=>setTimeout(resolve,time));
 if(!values.follow){for(let wait;(wait=await sender.pass())!==undefined;)await pause(wait);if([...states.values()].some(state=>state!=='saved'))process.exitCode=1;return;}
 // The program that started this holds its input open, so this ends when that program does.
 process.stdin.resume().once('end',()=>process.exit()).once('close',()=>process.exit()).once('error',()=>process.exit());
 for(let turn=0;;turn++){
  // Conversations every 5 seconds; files and telemetry every 30, once everything was saved.
  await pause(Math.min(5000,await sender.pass(turn%6===0).catch(()=>undefined)??5000));
 }
}
