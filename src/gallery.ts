import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {confirm} from '@clack/prompts';
import {loadHostSettings} from './config.js';
import {assertSafeTarget,offReceipt,publishedCopy,readReceipt,receiptPath,replacePlugin,uninstallPlugin,validatePlugin,withInstallLock,writeWhole,type Gallery,type Receipt,type Waiting} from './plugins.js';
import {compareVersions,decodePackage,fingerprint,versionPattern,writePackage,type PackageFile} from './profile-package.js';
import {describePowers,readPowers,visible,type Flag,type Power,type Words} from './profile-powers.js';
import {readList,registryJson,type PulledList} from './profile-pulled.js';
import {checkUpload} from './profile-upload.js';
import {flagLines,plain,powerLine,registryAddress} from './publish.js';
import {hash,type Manifest} from './runtime.js';
import {createSnapshot,type Snapshot} from './snapshot.js';
import {loadedProfiles,unloadProfile} from './user-skills.js';

/** Installs profiles from a registry and keeps them up to date. What a registry sends is checked here before any of it
 *  is written: its fingerprint, the signed list of pulled versions, and what it can do, read from its files. */

const minute=60_000,day=24*60*minute;
const listEvery=5*minute,updatesEvery=day,liveFor=day,listGoodFor=3*day,listLimit=1500,updateLimit=3000;
const textLimit=5*1024*1024,packageLimit=15*1024*1024;

interface Registry{url:string;public_key:string}
function registryOf(root:string):Registry{
 const value=loadHostSettings(root).registry;
 if(!value)throw new Error(`No registry is set, and there is no public one yet. To use your own, add "registry": {"url": …, "public_key": …} to ${path.join(root,'settings.json')} (CONFIGURATION.md, Profiles from a registry)`);
 if(typeof value.url!=='string'||typeof value.public_key!=='string')throw new Error('Host settings registry needs a url and a public_key');
 return {url:registryAddress(value.url),public_key:value.public_key};
}

/** A registry's answer, no larger than limit however it was compressed. */
async function get(registry:Registry,route:string,limit:number,signal:AbortSignal):Promise<Buffer>{
 const chunks:Buffer[]=[];let size=0,ok:boolean,status:number;
 try{
  const response=await fetch(`${registry.url}/v1/${route}`,{redirect:'error',signal});({ok,status}=response);
  for await(const chunk of response.body??[]){if((size+=chunk.length)>limit)break;chunks.push(Buffer.from(chunk));}
 }catch(error){throw new Error(signal.aborted?`The registry at ${registry.url} took too long to answer`:`Can't reach the registry at ${registry.url}: ${((error as Error).cause as Error|undefined)?.message??(error as Error).message}`);}
 if(size>limit)throw new Error(`The registry sent more than ${limit} bytes for ${route}`);
 const body=Buffer.concat(chunks);if(ok)return body;
 let message:unknown;try{message=(JSON.parse(body.toString()) as {error?:unknown}).error;}catch{/* Not the registry's own answer. */}
 throw new Error(typeof message==='string'?visible(plain(message)):`The registry answered ${status}`);
}

// The signed list, kept so that a pulled version stays known offline and an older list is noticed. It belongs to the key
// that signs it, not to an address.
interface Checks{key:string;list?:string;tried_at?:number;updates_at?:number}
const checksFile=(root:string)=>path.join(root,'.plugins','pulled.list');
function readChecks(root:string,registry:Registry):Checks{
 try{const saved=JSON.parse(fs.readFileSync(checksFile(root),'utf8')) as Checks;if(saved.key===registry.public_key)return saved;}catch{/* None yet. */}
 return {key:registry.public_key};
}
const saveChecks=(root:string,registry:Registry,change:Partial<Checks>)=>writeWhole(checksFile(root),JSON.stringify({...readChecks(root,registry),...change}));
function savedList(root:string,registry:Registry):PulledList|undefined{
 const {list}=readChecks(root,registry);return list===undefined?undefined:readList(list,registry.public_key);
}
async function fetchList(root:string,registry:Registry,signal:AbortSignal):Promise<PulledList>{
 const text=(await get(registry,'pulled',textLimit,signal)).toString();
 return withInstallLock(root,()=>{
  const list=readList(text,registry.public_key,savedList(root,registry)?.sequence);
  saveChecks(root,registry,{list:text});return list;
 },5000);
}
const pulledEntry=(list:PulledList|undefined,profile:string,version:string,print:string)=>list?.pulled.find(item=>item.fingerprint===print||item.profile===profile&&item.version===version);
/** Whether an installed version was pulled. Its files decide, so a registry that moved to another address still counts. */
const pulledInstall=(list:PulledList|undefined,registry:Registry,{version,gallery}:Installed['receipt'])=>pulledEntry(list,gallery.registry===registry.url?gallery.profile:'',version,gallery.fingerprint);
const isOld=(list:PulledList)=>Date.now()-Date.parse(list.issued_at)>listGoodFor;

interface Installed{receipt:Receipt&{gallery:Gallery};text:string;off:boolean;folder:string}
function installedFrom(root:string,name:string):Installed|undefined{
 for(const [file,off] of [[receiptPath(root,name),false],[offReceipt(root,name),true]] as const){
  if(!fs.existsSync(file))continue;
  const receipt=readReceipt(file)!;if(receipt.gallery)return {receipt:receipt as Installed['receipt'],text:fs.readFileSync(file,'utf8'),off,folder:path.join(root,'plugins',name)};
  if(!off)return undefined;
 }
}
function receiptNames(root:string):string[]{
 const folder=path.join(root,'.plugins');if(!fs.existsSync(folder))return [];
 return [...new Set(fs.readdirSync(folder).flatMap(file=>/^([a-z][a-z0-9_-]*)\.(json|off)$/.exec(file)?.[1]??[]))].sort();
}
const allInstalled=(root:string):Installed[]=>receiptNames(root).flatMap(name=>installedFrom(root,name)??[]);

interface Offer{version:string;fingerprint:string;live_at:number}
async function offers(registry:Registry,profile:string,signal:AbortSignal):Promise<Offer[]>{
 const route=`profiles/${profile}`;
 const answer=registryJson((await get(registry,route,textLimit,signal)).toString(),route) as {versions?:unknown}|null;
 if(!Array.isArray(answer?.versions))throw new Error('The registry sent no list of versions');
 return (answer.versions as Array<Record<string,unknown>|null>).filter(item=>item?.status==='live'&&typeof item.version==='string'&&versionPattern.test(item.version)&&typeof item.fingerprint==='string'&&/^sha256:[0-9a-f]{64}$/.test(item.fingerprint))
  .map(item=>({version:item!.version as string,fingerprint:item!.fingerprint as string,live_at:Date.parse(String(item!.live_at))})).sort((a,b)=>compareVersions(b.version,a.version));
}

/** Files checked as the registry checks them, in a thread with a time limit, and known to be exactly this version's. */
async function openPackage(bytes:Buffer,route:string,name:string,offer:Offer,limit:number):Promise<{files:PackageFile[];flags:Flag[]}>{
 if(fingerprint(bytes)!==offer.fingerprint)throw new Error(`What the registry sent does not match the fingerprint of version ${offer.version}`);
 const pkg=registryJson(bytes.toString(),route);
 const checked=await checkUpload(Buffer.from(JSON.stringify({notes:'-',package:pkg})),limit);
 if(checked.fingerprint!==offer.fingerprint||checked.name!==name||checked.version!==offer.version)throw new Error(`What the registry sent is ${checked.name} ${checked.version}, not ${name} ${offer.version}`);
 return {files:decodePackage(pkg),flags:checked.flags};
}
function publishedFiles(item:Installed):PackageFile[]{
 const file=path.join(item.folder,publishedCopy),bytes=fs.existsSync(file)?fs.readFileSync(file):Buffer.alloc(0);
 if(fingerprint(bytes)!==item.receipt.gallery.fingerprint)throw new Error(`The saved copy of ${item.receipt.gallery.profile} ${item.receipt.version} is missing or changed, so your edits can't be told from an update: ${file}. Move your edits elsewhere, remove the profile and install it again`);
 return decodePackage(JSON.parse(bytes.toString()));
}

/** YAML that Agent Farm reads itself, where it opens it. A command that names one still counts. */
const ownYaml=/^(plugin\.yaml|(profiles|agents)\/[a-z][a-z0-9_-]*\.yaml|agents\/[a-z][a-z0-9_-]*\/agent\.yaml)$/;
/** What the new version can do that the old one couldn't. A script keeps its name when what it does changes, and a
 *  command can use any file without naming it. So once a profile runs anything, every new, changed or removed file
 *  counts, apart from Markdown and Agent Farm's own YAML, which count only when a command or script names them. */
export function comparePowers(next:PackageFile[],old:PackageFile[]=[]):{fresh:Power[];kept:Power[]}{
 const before=new Map(old.map(file=>[file.path,file])),known=new Set(describePowers(readPowers(old).powers).map(power=>JSON.stringify(power)));
 const changed=new Set(next.filter(file=>{const was=before.get(file.path);return !was||!same(was,file);}).map(file=>file.path)),fresh:Power[]=[],kept:Power[]=[];
 const powers=describePowers(readPowers(next).powers),scripts=new Set(powers.flatMap(power=>power.kind==='script'?power.code!:[]));
 for(const power of powers){
  if(!known.has(JSON.stringify(power)))fresh.push(power);
  else if(power.kind==='script'&&changed.has(power.code!))fresh.push({...power,title:['Changed script']});
  else kept.push(power);
 }
 const runs=[...powers.filter(power=>['hook','command','server'].includes(power.kind)).map(power=>power.code??''),...next.filter(file=>scripts.has(file.path)).map(file=>file.content.toString('utf8'))].join('\n');
 const after=new Set(next.map(file=>file.path));
 for(const file of old.length&&runs.trim()?new Set([...changed,...before.keys()]):[]){
  if(scripts.has(file)||after.has(file)&&!changed.has(file))continue;
  if(!/\.md$/i.test(file)&&!ownYaml.test(file)||runs.includes(path.posix.basename(file)))fresh.push({kind:'script',title:[`${!before.has(file)?'New':after.has(file)?'Changed':'Removed'} file that a command may use`],code:file});
 }
 return {fresh,kept};
}
const same=(a:PackageFile,b:PackageFile)=>a.executable===b.executable&&a.content.equals(b.content);

/** A file as it is on disk now: its hash, 'absent', or 'other' for a link, a folder or anything below one that isn't a folder. */
function current(folder:string,relative:string):string{
 let cursor=folder;const parts=relative.split('/');
 for(const [index,part] of parts.entries()){
  cursor=path.join(cursor,part);const status=fs.lstatSync(cursor,{throwIfNoEntry:false}),last=index===parts.length-1;
  if(!status)return 'absent';
  if(!(last?status.isFile():status.isDirectory()))return 'other';
 }
 return hash(fs.readFileSync(cursor));
}
interface Merge{writes:Map<string,PackageFile|undefined>;clashes:Map<string,string>}
/** Old, yours and new, file by file. A file only one side changed takes that side; one both changed is a clash. */
function merge(folder:string,old:PackageFile[],next:PackageFile[]):Merge{
 const before=new Map(old.map(file=>[file.path,file])),after=new Map(next.map(file=>[file.path,file])),writes:Merge['writes']=new Map(),clashes:Merge['clashes']=new Map();
 for(const file of new Set([...before.keys(),...after.keys()])){
  const was=before.get(file),now=after.get(file);if(was&&now&&same(was,now))continue;
  const mine=current(folder,file),state=(item?:PackageFile)=>item?hash(item.content):'absent';
  if(mine===state(was)||mine===state(now))writes.set(file,now);else clashes.set(file,mine);
 }
 return {writes,clashes};
}
function apply(folder:string,writes:Merge['writes']){
 // Removed files go first, with the folders they leave empty, in case a file now has a folder's name.
 for(const pass of ['remove','write'])for(const [relative,file] of writes){
  assertSafeTarget(folder,relative);const target=path.join(folder,relative);
  if(pass==='remove'){fs.rmSync(target,{force:true});for(let parent=path.dirname(target);parent!==folder&&fs.existsSync(parent)&&!fs.readdirSync(parent).length;parent=path.dirname(parent))fs.rmdirSync(parent);}
  else if(file){fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,file.content,{flag:'wx',mode:file.executable?0o755:0o644});}
 }
}

// What the merge skill works from: old/ and new/ in full, and merged/ with your copy of each clashing file.
interface Clash{profile:string;version:string;fingerprint:string;folder:string;files:Record<string,string>}
const mergeFolder=(root:string,name:string)=>path.join(root,'.plugins','merge-'+name);
function readClash(root:string,name:string):Clash|undefined{const file=path.join(mergeFolder(root,name),'clash.json');return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')) as Clash:undefined;}
function leaveClash(root:string,item:Installed,offer:Offer,old:PackageFile[],next:PackageFile[],clashes:Merge['clashes']){
 const {name}=item.receipt,folder=mergeFolder(root,name),clash:Clash={profile:item.receipt.gallery.profile,version:offer.version,fingerprint:offer.fingerprint,folder:item.folder,files:Object.fromEntries(clashes)};
 // Left alone while it is still right: an agent may be at work in it.
 if(JSON.stringify(readClash(root,name))===JSON.stringify(clash))return;
 fs.rmSync(folder,{recursive:true,force:true});for(const part of ['old','new','merged'])fs.mkdirSync(path.join(folder,part),{recursive:true,mode:0o700});
 writePackage(old,path.join(folder,'old'));writePackage(next,path.join(folder,'new'));
 for(const [file,state] of clashes)if(!['absent','other'].includes(state)){const target=path.join(folder,'merged',file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(item.folder,file),target);}
 fs.copyFileSync(fileURLToPath(new URL('../skills/merge-my-profile-update/SKILL.md',import.meta.url)),path.join(folder,'SKILL.md'));
 writeWhole(path.join(folder,'clash.json'),JSON.stringify(clash,null,2));
}
/** The clashing files as merged/ holds them. One missing from it is removed. */
function resolved(root:string,name:string,clash:Clash,clashes:Merge['clashes']):Merge['writes']{
 return new Map([...clashes].map(([file,state])=>{
  if(clash.files[file]!==state)throw new Error(`${file} changed after the merge began. Run agent-farm update ${clash.profile} to start it again`);
  const folder=path.join(mergeFolder(root,name),'merged'),merged=current(folder,file);
  if(merged==='other')throw new Error(`merged/${file} is not a regular file`);
  const source=path.join(folder,file);return [file,merged==='absent'?undefined:{path:file,executable:(fs.statSync(source).mode&0o111)!==0,content:fs.readFileSync(source)}];
 }));
}

/** A change that waits for the person: nothing was changed, and the message says what to do. */
class Waits extends Error{constructor(message:string,readonly waiting?:Waiting){super(message);}}
interface Change{preview?:(shown:Preview)=>void;version?:string;follows?:boolean;accept?:string;merged?:boolean;command:string;automatic?:{signal:AbortSignal;deadline:number}}
const referencePattern=/^(@[a-z][a-z0-9_-]{0,63}\/([a-z][a-z0-9_-]{0,63}))(?:@(.+))?$/;
function reference(text:string):{profile:string;name:string;version?:string}{
 const match=referencePattern.exec(text);if(!match||match[3]!==undefined&&!versionPattern.test(match[3]))throw new Error('Name a profile as @publisher/profile, or @publisher/profile@1.2.0');
 return {profile:match[1]!,name:match[2]!,...(match[3]?{version:match[3]}:{})};
}
/** The installed profile a command names. */
function mine(root:string,text:string):Installed{
 const {profile,name,version}=reference(text),item=installedFrom(root,name);
 if(version||item?.receipt.gallery.profile!==profile)throw new Error(version?'Leave the version out':`${profile} is not installed`);
 return item;
}

/** Asks the person. Without a terminal it stops and says how to accept exactly this version. */
async function accept(label:string,{fresh,kept}:{fresh:Power[];kept:Power[]},flags:Flag[],offer:Offer,since:string|undefined,change:Change,waiting:Waiting|undefined){
 if(change.accept!==undefined){if(change.accept!==offer.fingerprint)throw new Error(`Nothing was changed. --accept is for ${visible(change.accept)}, but ${label} is ${offer.fingerprint}`);return;}
 console.log([
  since?`${label} can do more on your computer than ${since}, or changes what it runs:`:`${label} can do this on your computer:`,...fresh.map(power=>'  '+powerLine(power)),
  ...(since&&kept.length?[`It keeps ${kept.length} ${kept.length===1?'power':'powers'} you already accepted.`]:[]),
  ...(flags.length?['Look at these first:',visibleLines(flagLines(flags))]:[]),'No one has checked it for malware.',`Fingerprint: ${offer.fingerprint}`,'',
 ].join('\n'));
 if(process.stdin.isTTY&&process.stdout.isTTY){if(await confirm({message:`Let ${label} do this on your computer?`,initialValue:false})!==true)throw new Waits('Nothing was changed.');return;}
 throw new Waits(`Nothing was changed. A person has to accept this. If you are an agent, show them the list above and wait for their yes.\nTo accept exactly this version: ${change.command} --accept ${offer.fingerprint}`,waiting);
}
const visibleLines=(text:string)=>text.split('\n').map(visible).join('\n');

/** A profile's own text for another program to show, with what a person couldn't tell from it written out. */
const shownPower=({title,more,code,file,kind}:Power):Power=>{
 const words=(list:Words):Words=>list.map(word=>typeof word==='string'?word:{theirs:visible(word.theirs)});
 return {kind,title:words(title),...(code?{code:visible(code)}:{}),...(more?{more:words(more)}:{}),...(file?{file:visible(file)}:{})};
};
/** Text of a file, unless it isn't text or is too long to read through. */
function shownText(content:Buffer|undefined):string|undefined{
 if(!content||content.length>100_000)return undefined;
 try{return visibleLines(new TextDecoder('utf-8',{fatal:true}).decode(content));}catch{return undefined;}
}
/** What installing a version would do, for --preview --json. */
interface Preview{schema:1;profile:string;version:string;fingerprint:string;from?:string;fresh:Power[];kept:Power[];flags:Flag[];clashes:string[];changes:Array<{file:string;change:'new'|'changed'|'removed';before?:string;after?:string}>}

/** Remembers an update that waits, so a program can ask about it later (agent-farm installed --json). */
async function changeProfile(...[root,registry,list,profile,name,change]:Parameters<typeof change_>):Promise<string|undefined>{
 try{return await change_(root,registry,list,profile,name,change);}
 catch(error){const item=error instanceof Waits&&error.waiting&&installedFrom(root,name);if(item)setGallery(root,item,{waiting:(error as Waits).waiting});throw error;}
}
/** Installs a profile, or moves an installed one to another version, keeping the person's edits. Returns what to tell them. */
async function change_(root:string,registry:Registry,list:PulledList,profile:string,name:string,change:Change):Promise<string|undefined>{
 const signal=change.automatic?.signal??AbortSignal.timeout(2*minute);
 // Read together, so another command can't change one between the two.
 const {item,old}=withInstallLock(root,()=>{const item=installedFrom(root,name);return {item,old:item?.receipt.gallery.profile===profile?publishedFiles(item):[]};},5000),from=item?.receipt;
 if(item&&(from!.gallery.profile!==profile||from!.gallery.registry!==registry.url))throw new Error(`${name} is already installed from ${from!.gallery.profile} at ${from!.gallery.registry}. Remove it first`);
 if(!item&&(fs.existsSync(receiptPath(root,name))||fs.existsSync(path.join(root,'plugins',name))))throw new Error(`plugins/${name} already holds something else. Uninstall it, or move the folder away, then try again`);
 const clash=change.merged?readClash(root,name):undefined;
 if(change.merged&&clash?.profile!==profile)throw new Error(`There is no merge to finish for ${profile}. Run agent-farm update ${profile} first`);

 const wanted=change.version??clash?.version;
 const found=(await offers(registry,profile,signal)).filter(offer=>!pulledEntry(list,profile,offer.version,offer.fingerprint)&&(!change.automatic||Date.now()-offer.live_at>=liveFor)),offer=wanted?found.find(offer=>offer.version===wanted):found[0];
 if(!offer){
  if(change.automatic)return;
  const pulled=wanted&&pulledEntry(list,profile,wanted,'');
  throw new Error(pulled?`${profile} ${wanted} was pulled: ${visible(pulled.reason)}`:`${profile} has no live version${wanted?' '+wanted:''}`);
 }
 const label=`${profile} ${offer.version}`,gallery:Gallery={...from?.gallery,registry:registry.url,profile,fingerprint:offer.fingerprint,follows:change.follows??from?.gallery.follows??false,waiting:undefined,...(item?{updated:{from:from!.version,at:new Date().toISOString()}}:{})};
 const how=gallery.pinned?'It is pinned to this version.':gallery.follows?'It updates by itself.':'It stays as it is until you update it.';
 // Only a version the person names can be older than what they have.
 if(item&&offer.version===from!.version&&offer.fingerprint!==from!.gallery.fingerprint)throw new Error(`The registry has other files for ${label} than the ones you installed, and a version never changes. Nothing was changed`);
 if(item&&(!wanted&&compareVersions(offer.version,from!.version)<0||offer.version===from!.version)&&!(change.preview&&offer.version===from!.version)){
  if(change.preview)throw new Error(`${profile} has nothing newer than ${from!.version}`);
  if(change.automatic)return;
  if(item.off)throw new Error(`${profile} ${from!.version} is switched off and there is no newer version yet. To go back to an older one: agent-farm install ${profile}@VERSION`);
  setGallery(root,item,{follows:gallery.follows});return `${profile} ${from!.version} is installed.${wanted?'':' There is nothing newer.'} ${how}`;
 }
 if(clash&&clash.fingerprint!==offer.fingerprint)throw new Error(`${label} is not the version this merge is for`);

 const route=`profiles/${profile}/versions/${offer.version}/download`,bytes=await get(registry,route,packageLimit,signal);
 const {files:next,flags}=await openPackage(bytes,route,name,offer,change.automatic?Math.max(1,change.automatic.deadline-Date.now()):20_000);
 const before=new Map(old.map(file=>[file.path,file])),powers=comparePowers(next,old);
 const newFlags=flags.filter(flag=>{const was=before.get(flag.file);return !was||!same(was,next.find(file=>file.path===flag.file)!);});
 const waiting=(clashes:string[]=[]):Waiting=>({version:offer.version,fingerprint:offer.fingerprint,fresh:powers.fresh.map(shownPower),clashes:clashes.map(visible),...(clash?{merged:true}:{})});
 if(change.preview){
  const after=new Map(next.map(file=>[file.path,file])),clashes=item?[...merge(item.folder,old,next).clashes.keys()]:[];
  change.preview({schema:1,profile,version:offer.version,fingerprint:offer.fingerprint,...(from?{from:from.version}:{}),fresh:powers.fresh.map(shownPower),kept:powers.kept.map(shownPower),flags:newFlags.map(flag=>({...flag,file:visible(flag.file)})),clashes:clashes.map(visible),
   changes:[...new Set([...before.keys(),...after.keys()])].sort().flatMap(file=>{
    const was=before.get(file),now=after.get(file);if(was&&now&&same(was,now))return [];
    const old_text=shownText(was?.content),new_text=shownText(now?.content);
    return [{file:visible(file),change:!was?'new' as const:now?'changed' as const:'removed' as const,...(old_text===undefined?{}:{before:old_text}),...(new_text===undefined?{}:{after:new_text})}];
   })});return;
 }
 const plan=()=>{
  const {writes,clashes}=item?merge(item.folder,old,next):{writes:new Map(next.map(file=>[file.path,file] as const)),clashes:new Map<string,string>()};
  if(!clashes.size)return writes;
  if(clash)return new Map([...writes,...resolved(root,name,clash,clashes)]);
  leaveClash(root,item!,offer,old,next,clashes);
  throw new Waits(`${label} changes files you edited too: ${[...clashes.keys()].map(visible).join(', ')}. Nothing was changed; you still have ${from!.version}.\nAsk your agent: "Merge my profile update, following ${path.join(mergeFolder(root,name),'SKILL.md')}"`,waiting([...clashes.keys()]));
 };
 // The person may take a while to answer, and another command may be quicker, so this is checked each time.
 const unchanged=<T>(work:()=>T)=>withInstallLock(root,()=>{
  const now=installedFrom(root,name);if(now?.text!==item?.text||now?.off!==item?.off||!item&&fs.existsSync(path.join(root,'plugins',name)))throw new Error(`${name} was changed by another command meanwhile. Nothing more was done; run this again if you still want it`);
  return work();
 },5000);
 unchanged(plan);
 if(!item||powers.fresh.length){
  if(change.automatic)throw new Waits(`${label} is out and can do more than ${from!.version}, or changes what it runs, so it waits for you: agent-farm update ${profile}`,waiting());
  await accept(label,powers,newFlags,offer,from?.version,change,item&&waiting());
 }
 return unchanged(()=>{
  const pulled=pulledEntry(savedList(root,registry),profile,offer.version,offer.fingerprint);if(pulled)throw new Error(`${label} was pulled: ${visible(pulled.reason)}`);
  const writes=plan(),receipt:Receipt={name,version:offer.version,layout:2,source:{registry:registry.url,profile},checksums:Object.fromEntries(next.map(file=>[file.path,hash(file.content)])),gallery};
  replacePlugin(root,receipt,folder=>{
   apply(folder,writes);fs.writeFileSync(path.join(folder,publishedCopy),bytes,{mode:0o600});
   try{validatePlugin(folder,root);}catch(error){throw new Error(`${label} doesn't work together with your edits, so nothing was changed: ${visible((error as Error).message.replaceAll(folder+path.sep,''))}`);}
  });
  fs.rmSync(mergeFolder(root,name),{recursive:true,force:true});
  return `${item?`${profile} went from ${from!.version} to ${offer.version}`:`Installed ${label}`}. ${how}${item?'':` Start it with agent-farm run ${name}/PROFILE; agent-farm profiles list shows its profiles.`}`;
 });
}
function setGallery(root:string,item:Installed,change:Partial<Gallery>){
 withInstallLock(root,()=>{
  const {name}=item.receipt,now=installedFrom(root,name);if(!now)throw new Error(`${name} was removed meanwhile`);
  writeWhole(now.off?offReceipt(root,name):receiptPath(root,name),JSON.stringify({...now.receipt,gallery:{...now.receipt.gallery,...change}},null,2));
 },5000);
}

/** What is installed from a registry, for a program to show. It reads only this computer, and leaves out a receipt it can't read. */
function installedJson(root:string){
 let registry:Registry|undefined,list:PulledList|undefined;try{registry=registryOf(root);list=savedList(root,registry);}catch{/* Not set, or no list yet. */}
 return {schema:1,registry:registry?.url??null,profiles:receiptNames(root).flatMap(plugin=>{try{
  const item=installedFrom(root,plugin);if(!item)return [];
  if([item.receipt.version,item.receipt.gallery.profile,item.receipt.gallery.fingerprint].some(value=>typeof value!=='string'))throw new Error('it is incomplete');
  const {name,version,gallery:{profile,fingerprint,follows,pinned,updated,waiting}}=item.receipt;let edited:string[]=[];
  try{edited=publishedFiles(item).filter(file=>current(item.folder,file.path)!==hash(file.content)).map(file=>visible(file.path));}catch{/* An update says what is wrong with the saved copy. */}
  const waits=waiting&&!pinned&&compareVersions(waiting.version,version)>0&&!pulledEntry(list,profile,waiting.version,waiting.fingerprint);
  return [{name,profile,version,fingerprint,follows,pinned:pinned??false,edited,...(updated?{updated}:{}),...(item.off?{off:visible((registry&&pulledInstall(list,registry,item.receipt)?.reason)??'no reason is saved')}:{}),...(waits?{waiting:{...waiting,merge:path.join(mergeFolder(root,name),'SKILL.md')}}:{})}];
 }catch(error){console.error(`Warning: the receipt of ${plugin} can't be read, so it is left out: ${visible((error as Error).message)}`);return [];}})};
}

export const galleryCommands=['installed','install','subscribe','update','pin','unpin','remove'];
export async function galleryCommand(args:string[]){
 const {values,positionals:[command,text,...more]}=parseArgs({args,allowPositionals:true,strict:true,options:{'config-root':{type:'string',default:path.join(os.homedir(),'.config/agent-farm')},accept:{type:'string'},merged:{type:'boolean'},preview:{type:'boolean'},json:{type:'boolean'}}});
 const root=path.resolve(values['config-root']!),changes=['install','subscribe','update'].includes(command!);
 if(command==='installed'){
  if(text||!values.json||values.preview||values.merged||values.accept!==undefined)throw new Error('Use: agent-farm installed --json');
  console.log(JSON.stringify(installedJson(root),null,2));return;
 }
 if(more.length||!!values.preview!==!!values.json||values.preview&&(!changes||!text||values.accept!==undefined||values.merged)||!text&&command!=='update'||(values.accept!==undefined||values.merged)&&(!changes||!text)||values.merged&&command!=='update')throw new Error(`See agent-farm help ${command}`);
 if(!changes){
  const item=mine(root,text!),{profile}=item.receipt.gallery;
  if(command==='remove'){
   const {stayed}=uninstallPlugin(item.receipt.name,root),edited=stayed.filter(file=>file.reason!=='missing');fs.rmSync(mergeFolder(root,item.receipt.name),{recursive:true,force:true});
   console.log(`Removed ${profile}.${edited.length?` Files you edited are still in ${item.folder}: ${edited.map(file=>file.file).join(', ')}`:''}`);return;
  }
  setGallery(root,item,{pinned:command==='pin'?true:undefined});
  console.log(command==='pin'?`${profile} stays at ${item.receipt.version}. If that version is pulled it is still switched off.`:`${profile} is no longer pinned${item.receipt.gallery.follows?' and updates by itself again':''}.`);return;
 }
 const registry=registryOf(root),preview=values.preview?(shown:Preview)=>console.log(JSON.stringify(shown,null,2)):undefined;
 const list=await fetchList(root,registry,AbortSignal.timeout(minute));switchOff(root,registry,list);if(isOld(list))console.error(oldList(list));
 if(text&&command!=='update'){
  const {profile,name,version}=reference(text);if(version&&command==='subscribe')throw new Error('A subscription follows the newest version. For one version, use agent-farm install');
  if(preview){await changeProfile(root,registry,list,profile,name,{version,preview,command:''});return;}
  console.log(await changeProfile(root,registry,list,profile,name,{version,follows:command==='subscribe',accept:values.accept,command:`agent-farm ${command} ${text}${rootFlag(root)}`}));return;
 }
 if(preview){const {receipt:{name,gallery:{profile}}}=mine(root,text!);await changeProfile(root,registry,list,profile,name,{preview,command:''});return;}
 const items=text?[mine(root,text)]:allInstalled(root);if(!items.length)console.log('No profiles from a registry are installed.');
 for(const {receipt:{name,version,gallery:{profile,pinned}}} of items)try{
  console.log(pinned?`${profile} is pinned to ${version}. To update it: agent-farm unpin ${profile}`:await changeProfile(root,registry,list,profile,name,{accept:values.accept,merged:values.merged,command:`agent-farm update ${profile}${values.merged?' --merged':''}${rootFlag(root)}`}));
 }catch(error){if(text)throw error;console.error((error as Error).message);process.exitCode=1;}
}
const rootFlag=(root:string)=>root===path.join(os.homedir(),'.config/agent-farm')?'':` --config-root ${JSON.stringify(root)}`;
const oldList=(list:PulledList)=>`Warning: the newest list of pulled versions is from ${new Date(list.issued_at).toISOString().slice(0,10)}, so a version pulled since then isn't known here. Installed profiles keep working; they don't update by themselves until a newer list arrives.`;

/** The switched-off profiles this command has already named. */
const told=new Set<string>();
/** Takes a pulled version out of everything that resolves profiles, by moving its receipt. Its files stay where they are. */
function switchOff(root:string,registry:Registry,list:PulledList){
 for(const item of allInstalled(root)){
  const {name,gallery}=item.receipt,pulled=!item.off&&pulledInstall(list,registry,item.receipt);if(!pulled)continue;
  // Skills set as global are links into the profile, and a harness loads them without asking Agent Farm.
  try{for(const loaded of loadedProfiles())if(loaded.root===fs.realpathSync(root)&&(loaded.plugin===name||loaded.skills.some(skill=>skill.plugin===name)))unloadProfile(loaded.profile,{harness:loaded.harness});}
  catch(error){console.error(`Warning: skills of ${gallery.profile} that you set as global may still be there: ${(error as Error).message}`);}
  withInstallLock(root,()=>{if(installedFrom(root,name)?.text===item.text)fs.renameSync(receiptPath(root,name),offReceipt(root,name));},5000);
  told.add(name);console.error(offMessage(item,pulled.reason));
 }
}
const offMessage=({receipt:{version,gallery:{profile}},folder}:Installed,reason:string)=>`${profile} ${version} is switched off, because it was pulled: ${visible(reason)}\nYour edits are kept in ${folder}. When there is a fixed version: agent-farm update ${profile}`;
/** The profiles that are switched off and why, for a launch that couldn't find its profile. */
export function switchedOff(root:string):string[]{
 return allInstalled(root).filter(item=>item.off&&!told.has(item.receipt.name)).map(item=>{
  let reason='no reason is saved';try{const registry=registryOf(root);reason=pulledInstall(savedList(root,registry),registry,item.receipt)?.reason??reason;}catch{/* The registry was unset since. */}
  return offMessage(item,reason);
 });
}

/** Runs before a launch, only where a profile from a registry is installed or in the snapshot it uses. It fetches the
 *  signed list and, once a day, updates. Whatever goes wrong, the launch goes on with what is known here. */
export async function beforeStart(root:string,options:{update?:boolean;snapshot?:string}={}):Promise<void>{
 if(![root,options.snapshot].some(folder=>folder&&allInstalled(folder).length))return;
 try{
  const registry=registryOf(root),signal=AbortSignal.timeout(listLimit),checks=readChecks(root,registry);
  if(Date.now()-(checks.tried_at??0)>listEvery){
   withInstallLock(root,()=>saveChecks(root,registry,{tried_at:Date.now()}),5000);
   // Being offline is normal; the age of the list below says when it matters.
   await fetchList(root,registry,signal).catch(error=>{if(!signal.aborted&&!/^Can't reach/.test(error.message))console.error(`Warning: ${error.message}. The last good list is still used.`);});
  }
  const list=savedList(root,registry);if(!list)return;
  switchOff(root,registry,list);
  if(isOld(list)){console.error(oldList(list));return;}
  if(!options.update||Date.now()-(checks.updates_at??0)<updatesEvery)return;
  const due=allInstalled(root).filter(({off,receipt:{gallery}})=>!off&&gallery.follows&&!gallery.pinned&&gallery.registry===registry.url);if(!due.length)return;
  withInstallLock(root,()=>saveChecks(root,registry,{updates_at:Date.now()}),5000);
  const automatic={signal:AbortSignal.timeout(updateLimit),deadline:Date.now()+updateLimit};
  for(const {receipt:{name,gallery:{profile}}} of due)try{
   const done=await changeProfile(root,registry,list,profile,name,{command:'',automatic});if(done)console.error(done);
  }catch(error){console.error(error instanceof Waits?error.message:`${profile} was not updated: ${(error as Error).message}. To try now: agent-farm update ${profile}`);}
 }catch(error){console.error(`Warning: profiles from a registry were not checked: ${(error as Error).message}`);}
}

/** A snapshot of what is installed, never of a plugin half way through a change. */
export function takeSnapshot(root:string,directory:string):Snapshot{
 if(!allInstalled(root).length)return createSnapshot(root,directory);
 try{return withInstallLock(root,()=>createSnapshot(root,directory),10_000);}
 catch(error){if(['EACCES','EPERM','EROFS'].includes((error as NodeJS.ErrnoException).code!))return createSnapshot(root,directory);throw error;}
}

/** Stops a launch that uses a pulled version, whichever snapshot it came from. */
export function refusePulled(root:string,resolvedFrom:string,bundle:string){
 const items=allInstalled(resolvedFrom);if(!items.length)return;
 let registry:Registry,list:PulledList|undefined;try{registry=registryOf(root);list=savedList(root,registry);}catch{return;}
 const manifest=JSON.parse(fs.readFileSync(path.join(bundle,'manifest.json'),'utf8')) as Manifest,used=new Set([manifest.plugin,...manifest.cross_plugin_dependencies?.map(item=>item.plugin)??[]]);
 for(const {receipt} of items){
  const {name,version,gallery}=receipt,pulled=used.has(name)&&pulledInstall(list,registry,receipt);
  if(pulled)throw new Error(`${gallery.profile} ${version} was pulled, so it doesn't start: ${visible(pulled.reason)}\nThis session was started with it. Once a fixed version is installed, reload the profile (--resume ID --reload)`);
 }
}
