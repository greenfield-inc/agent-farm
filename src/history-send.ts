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
const secretFile=/\.(env|pem|key|p12|pfx|jks|keystore|kdbx|ppk|asc|gpg|age|tfvars|tfstate)$|^id_(rsa|dsa|ecdsa|ed25519)|(secret|credential|passw(or)?d|service[-_]?account|(^|[-_.])tokens?\.)(?!.*\.(md|html?)$)|^auth\.json$/i;
/** Files that aren't text are sent only when people look at them. The rest is databases, archives and programs. */
const media=/\.(png|jpe?g|gif|webp|ico|pdf|mp4|webm|mov|mp3|wav|m4a|woff2?)$/i;
const identifier=/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

interface Facts{name:string;agent:string;model:string|null;started_at:string;ended_at:string|null}
interface Remote extends Facts{computer:string;conversations:Array<Facts&{id:string;kind:string;next:number}>;files:Array<{path:string;size:number;updated_at:string}>;records:Array<{stream:string;next:number}>}
/** How far a transcript has been read: the byte, the messages before it, and what it says about itself. */
interface Read{offset:number;count:number;agent?:string;model?:string;started_at?:string}
/** What this process remembers about a Session. Losing it costs only reading again. */
interface Memory{organization:string;rule:string;remote?:Remote;asked:number;waitUntil:number;finished:boolean;told?:string;reads:Map<string,Read>;files:Map<string,number>;used:number;behind?:boolean}

class Refused extends Error{constructor(readonly status:number,message:string,readonly retryAfter=0){super(message);}}
/** The rule for this Session changed, or the person signed out, so nothing more is sent under the old one. */
class Stopped extends Error{}
class Later extends Error{}

const sizeOf=(file:string)=>{try{return fs.statSync(file).size;}catch{return 0;}};
const sameTime=(a:string|null|undefined,b:string|null|undefined)=>(a?Date.parse(a):null)===(b?Date.parse(b):null);

/** The next whole lines of an append-only file, or nothing until a line is finished. A line too long to send becomes
 *  blanks of the same length, so hiding secrets never works on half a line. */
export function readPiece(file:string,offset:number,limit=pieceLimit):Buffer|undefined{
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
 private memories=new Map<string,Memory>();private records=new Map<string,{changed:number;record:LaunchRecord}>();private owned=new Map<string,LaunchRecord[]>();private telemetry=new Map<string,string>();
 private found=new Map<string,{file?:string;again:number}>();private secrets:Secrets;private waitUntil=0;private behindUntil=0;private failures=0;
 constructor(private readonly root:string,private readonly tell:(line:object)=>void=()=>{},private readonly env:NodeJS.ProcessEnv=process.env,private readonly home=os.homedir()){this.secrets=new Secrets(env);}

 /** One round over every saved Session. `whole` also looks at files and telemetry. When more is waiting, the milliseconds until its turn. */
 async pass(whole=true):Promise<number|undefined>{
  if(Date.now()<this.waitUntil)return;
  const sessions=savedSessions(this.root);let more=false;
  for(const id of this.memories.keys())if(!sessions.some(session=>session.id===id))this.memories.delete(id);
  if(!sessions.length||!readSignIn(this.root))return;
  this.readRecords();this.owned=new Map();
  for(const {record} of this.records.values()){const owner=sessionOf(sessions,record.id,id=>this.records.get(id)?.record);if(owner)this.owned.set(owner.id,[...(this.owned.get(owner.id)??[]),record]);}
  for(const session of sessions){
   const rule=JSON.stringify(session);let memory=this.memories.get(session.id);
   if(memory?.organization!==session.organization){memory={organization:session.organization,rule,asked:0,waitUntil:0,finished:false,reads:new Map(),files:new Map(),used:0};this.memories.set(session.id,memory);}
   // A new name or another worker: what was read and sent still counts.
   if(memory.rule!==rule)Object.assign(memory,{rule,waitUntil:0,finished:false});
   if(memory.finished||Date.now()<memory.waitUntil)continue;
   if(memory.behind&&Date.now()<this.behindUntil){more=true;continue;}
   memory.used=0;
   try{
    const all=whole||!!memory.behind;await this.session(session,memory,all);this.failures=0;memory.behind=false;
    // Its files and telemetry can't change after this, so an ended Session is looked at once.
    if(all&&session.ended_at)memory.finished=true;
    this.say(session,memory,'saved');
   }catch(error){
    if(error instanceof Later){more=memory.behind=true;this.behindUntil=Math.max(Date.now(),this.behindUntil)+memory.used/bytesPerSecond*1000;this.say(session,memory,'sending');continue;}
    memory.remote=undefined;
    if(error instanceof Stopped)continue;
    this.say(session,memory,'waiting',(error as Error).message);
    const status=error instanceof Refused?error.status:0;
    // Something about this Session, or something about everything?
    if(status>=400&&status<500&&status!==401&&status!==429){memory.waitUntil=Date.now()+(status===409?1000:60_000);continue;}
    this.waitUntil=Date.now()+(status===429?Math.max(1,(error as Refused).retryAfter):Math.min(60,5*2**this.failures++))*1000;
    return;
   }
  }
  return more?Math.max(0,this.behindUntil-Date.now()):undefined;
 }
 private say(session:SavedSession,memory:Memory,state:string,reason?:string){
  const line={session:session.id,organization:session.organization,state,...(reason?{reason}:{})},told=JSON.stringify(line);
  if(memory.told!==told){memory.told=told;this.tell(line);}
 }

 private allowed(session:SavedSession){const rule=this.memories.get(session.id)?.rule;return !!readSignIn(this.root)&&savedSessions(this.root).some(now=>JSON.stringify(now)===rule);}
 private async ask(session:SavedSession,method:string,route:string,body?:Buffer|object,headers:Record<string,string>={}):Promise<any>{
  const bytes=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body)),packed=bytes&&await pack(bytes);
  this.memories.get(session.id)!.used+=bytes?.length??0;
  const signIn=readSignIn(this.root);if(!signIn||!this.allowed(session))throw new Stopped();
  const cancel=new AbortController(),watch=setInterval(()=>{if(!this.allowed(session))cancel.abort();},250),slow=setTimeout(()=>cancel.abort(),120_000);
  try{
   const response=await fetch(`${signIn.registry}/v1/organizations/${session.organization}/sessions/${session.id}${route}`,{method,redirect:'error',signal:cancel.signal,headers:{authorization:'Bearer '+signIn.token,...(packed?{'content-type':Buffer.isBuffer(body)?'application/octet-stream':'application/json','content-encoding':'gzip'}:{}),...headers},...(packed?{body:new Uint8Array(packed)}:{})});
   const value=await response.json().catch(()=>({})) as any;
   if(!response.ok)throw new Refused(response.status,`The history service answered ${response.status}: ${String(value.error??'').slice(0,200)}`,Number(response.headers.get('retry-after'))||60);
   return value;
  }catch(error){
   if(error instanceof Refused)throw error;
   if(!this.allowed(session))throw new Stopped();
   throw new Error('Can\'t reach the history service');
  }finally{clearInterval(watch);clearTimeout(slow);}
 }
 private takeTurns(memory:Memory){if(memory.used>=turnLimit)throw new Later();}

 private async session(session:SavedSession,memory:Memory,whole:boolean){
  // Asked again now and then: a Session deleted and saved again must start over, not go on from the old place.
  if(!memory.remote||Date.now()-memory.asked>30_000){
   memory.remote=await this.ask(session,'GET','').catch(error=>{if(error.status===404)return undefined;throw error;});memory.asked=Date.now();
  }
  const own=this.owned.get(session.id)??[];
  for(const folder of [session.directory,...own.map(record=>record.directory)])this.secrets.learn(folder);
  const transcripts=new Map<string,{kind:string;name:string;ended_at:string|null}>();
  const add=(file:string|undefined,kind:string,name:string)=>{if(file&&!transcripts.has(file))transcripts.set(file,{kind,name,ended_at:session.ended_at??null});};
  for(const agent of session.agents){
   const record=agent.launch?this.records.get(agent.launch)?.record:undefined;
   if(record)add(this.transcript(record),agent.kind,agent.name);
   for(const file of agent.transcripts??[])add(file,agent.kind,agent.name);
  }
  for(const record of own)if(!session.agents.some(agent=>agent.launch===record.id))add(this.transcript(record),'worker',record.profile);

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
  await this.launches(session,memory,own);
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
    next.agent??=found.agent;next.started_at??=found.at;next.model=found.model??next.model;messages.push(...found.messages);
   }
   next.count+=messages.length;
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
  const from=Math.max(start,record?.next??0),{next}=await this.ask(session,'POST',`/records/${stream}?offset=${from}`,this.secrets.hideBytes(piece).subarray(from-start));
  if(record)record.next=next;else memory.remote!.records.push(record={stream,next});
 }
 /** Agent Farm's telemetry for the Session's launches. A resumed launch has one folder for each start, so streams are named by folder. */
 private async launches(session:SavedSession,memory:Memory,own:LaunchRecord[]){
  const store=resolveTelemetry(this.root,undefined,this.env,this.home).directory,launches=new Set([...session.agents.flatMap(agent=>agent.launch??[]),...own.map(record=>record.id)]);
  let folders:string[];try{folders=fs.readdirSync(store);}catch{return;}
  for(const folder of folders){
   const facts=path.join(store,folder,'session.json');
   if(!this.telemetry.has(folder))try{this.telemetry.set(folder,String(JSON.parse(fs.readFileSync(facts,'utf8')).attributes['agent_farm.launch.id']));}catch{continue;}
   if(!launches.has(this.telemetry.get(folder)!)||!identifier.test(folder))continue;
   const next=(stream:string)=>memory.remote!.records.find(item=>item.stream===stream)?.next??0;
   for(const signal of ['logs','traces','metrics']){
    const stream=`telemetry.${folder}.${signal}.jsonl`;
    for(let piece;(piece=readPiece(path.join(store,folder,signal+'.jsonl'),next(stream)));){await this.append(session,memory,stream,piece,next(stream));this.takeTurns(memory);}
   }
   const last=`telemetry.${folder}.session.json`;
   if(!next(last))try{const bytes=fs.readFileSync(facts);if(JSON.parse(bytes.toString()).state==='finished')await this.append(session,memory,last,bytes,0);}catch(error){if(!(error instanceof SyntaxError)&&(error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  }
 }
 private async files(session:SavedSession,memory:Memory){
  const saved=new Map(memory.remote!.files.map(file=>[file.path,file]));
  for(const {file,name,size,changed} of sessionFiles(session.directory)){
   const there=saved.get(name);
   if(memory.files.get(name)===changed||(!memory.files.has(name)&&there?.size===size&&Date.parse(there.updated_at)>changed))continue;
   let bytes:Buffer;try{bytes=fs.readFileSync(file);}catch{continue;}
   if(bytes.length>fileLimit)continue;
   if(!media.test(name)){try{if(bytes.includes(0))continue;new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{continue;}bytes=this.secrets.hideBytes(bytes);}
   // One file the service won't take must not hold up the rest.
   await this.ask(session,'PUT','/files',bytes,{'file-name':encodeURIComponent(name)}).catch(error=>{if(![400,413].includes(error.status))throw error;});
   memory.files.set(name,changed);this.takeTurns(memory);
  }
 }

 private readRecords(){
  const folder=launchRecords(this.home);let names:string[];try{names=fs.readdirSync(folder);}catch{return;}
  for(const name of names){
   if(!name.endsWith('.json'))continue;
   try{const file=path.join(folder,name),changed=fs.statSync(file).mtimeMs,id=name.slice(0,-5);if(this.records.get(id)?.changed!==changed)this.records.set(id,{changed,record:JSON.parse(fs.readFileSync(file,'utf8'))});}catch{/* being replaced, or pruned */}
  }
 }
 /** The conversation a launch wrote. One not found is looked for again, less often as the launch gets older. */
 private transcript(record:LaunchRecord):string|undefined{
  const known=this.found.get(record.id);if(known?.file)return known.file;
  if(known&&Date.now()<known.again)return undefined;
  const file=record.harness==='claude'?this.claudeTranscript(record):this.codexTranscript(record);
  this.found.set(record.id,{file,again:Date.now()+Math.min(60_000,Math.max(0,Date.now()-Date.parse(record.started_at))/10)});
  return file;
 }
 private claudeTranscript(record:LaunchRecord){
  const projects=path.join(record.claude_home??this.env.CLAUDE_CONFIG_DIR??path.join(this.home,'.claude'),'projects'),name=(record.native_session_id??record.id)+'.jsonl';
  try{return fs.readdirSync(projects).map(folder=>path.join(projects,folder,name)).find(file=>fs.existsSync(file));}catch{return undefined;}
 }
 /** Codex names its own conversations. One that another launch could have begun is left out: it may belong to a Session that isn't saved. */
 private codexTranscript(record:LaunchRecord){
  const candidates=codexConversations(record);
  if(record.native_session_id)return candidates.find(item=>item.id===record.native_session_id)?.file;
  const near=(at:number,start:string)=>at>=Date.parse(start)-5000&&at<=Date.parse(start)+60_000;
  const possible=candidates.filter(item=>near(item.at,record.started_at));
  const others=possible.length===1?[...this.records.values()].filter(({record:other})=>other.id!==record.id&&other.codex_home===record.codex_home&&other.directory===record.directory&&near(possible[0]!.at,other.started_at)):[];
  return possible.length===1&&!others.length?possible[0]!.file:undefined;
 }
}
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
  const response=await fetch(`${signIn.registry}/v1/organizations/${session.organization}/sessions/${session.id}`,{method:'PUT',redirect:'error',signal:AbortSignal.timeout(30_000),headers:{authorization:'Bearer '+signIn.token,'content-type':'application/json'},body:JSON.stringify({name:new Secrets(process.env).hide(session.name).slice(0,200),computer:session.computer.slice(0,200),agent:'unknown',model:null,started_at:session.started_at,ended_at:session.ended_at??null,again:true})});
  if(!response.ok)throw new Error(`The history service answered ${response.status}`);
  console.log(`Session ${id} will be saved again from its beginning.`);return;
 }
 if(action!=='send')throw new Error(usage);
 // Agents come first.
 try{os.setPriority(10);}catch{/* not allowed here */}
 let waiting=false;
 const sender=new Sender(root,line=>{waiting=(line as {state:string}).state==='waiting';console.log(JSON.stringify(line));});
 const pause=(time:number)=>new Promise(resolve=>setTimeout(resolve,time));
 if(!values.follow){for(let wait;(wait=await sender.pass())!==undefined;)await pause(wait);if(waiting)process.exitCode=1;return;}
 // The program that started this holds its input open, so this ends when that program does.
 process.stdin.resume().once('end',()=>process.exit()).once('close',()=>process.exit()).once('error',()=>process.exit());
 for(let turn=0;;turn++){
  // Conversations every 5 seconds; files and telemetry every 30.
  await pause(Math.min(5000,await sender.pass(turn%6===0).catch(()=>undefined)??5000));
 }
}
