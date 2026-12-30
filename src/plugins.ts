import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {parseDocument,stringify} from 'yaml';
import {writeWhole} from './state.js';
import {configurationName,pluginIdentity} from './config.js';
import {resolveProfile,variantSetFile} from './compiler.js';
import {files,hash} from './runtime.js';
import {readPhoto} from './svg.js';
import type {Power} from './profile-powers.js';

export const pluginSections=['profiles','agents','skills','instructions','references'];
interface Plugin{name:string;version:string;cli_major:number;source?:{repository:string;commit:string};checksums?:Record<string,string>}
/** The published version a profile from a registry was installed from, untouched, in its plugin folder. */
export const publishedCopy='.published.json';
/** Where a profile from a registry came from. fingerprint is the published version's. follows: it updates by itself. */
/** An update that waits for the person: what is new in it, and the files it and they both changed. merged: only the powers are left to accept. */
export interface Waiting{version:string;fingerprint:string;fresh:Power[];clashes:string[];merged?:true}
export interface Gallery{registry:string;profile:string;fingerprint:string;follows:boolean;pinned?:true;updated?:{from:string;at:string};waiting?:Waiting}
export interface Receipt{name:string;version:string;layout?:number;source?:unknown;checksums:Record<string,string>;gallery?:Gallery}

function manifest(root:string):Plugin{
 const file=path.join(root,'plugin.yaml'),doc=parseDocument(fs.readFileSync(file,'utf8'),{uniqueKeys:true});if(doc.errors.length)throw new Error(doc.errors.map(e=>e.message).join('; '));const value=doc.toJS() as Plugin;
 configurationName(value?.name,'plugin name');if(!/^\d+\.\d+\.\d+$/.test(value?.version??'')||value?.cli_major!==0)throw new Error(`Expected a valid plugin name, semantic version, and cli_major: 0 in ${file}`);return value;
}
function inventory(root:string){const entries:Record<string,string>={};for(const section of pluginSections){const folder=path.join(root,section);if(!fs.existsSync(folder))continue;for(const file of files(folder))entries[path.relative(root,file).split(path.sep).join('/')]=hash(fs.readFileSync(file));}return entries;}
function validRelative(relative:string){
 const parts=relative.split('/');
 if((!pluginSections.includes(parts[0]!)&&relative!=='plugin.yaml')||/[\\:\0]/.test(relative)||parts.some(part=>!part||part==='.'||part==='..'))throw new Error('Invalid plugin receipt path: '+JSON.stringify(relative));
}
export function assertSafeTarget(root:string,relative:string){
 let cursor=root;
 for(const part of relative.split(/[\\/]/)){
  cursor=path.join(cursor,part);
  if(fs.lstatSync(cursor,{throwIfNoEntry:false})?.isSymbolicLink())throw new Error(`Symlink destination: ${cursor}`);
 }
}

export function validatePlugin(root:string,hostRoot?:string){
 root=fs.realpathSync(root);const info=manifest(root),checksums=inventory(root);if(!Object.keys(checksums).length)throw new Error('Empty plugin');if(info.checksums){const mismatch=[...new Set([...Object.keys(info.checksums),...Object.keys(checksums)])].sort().find(file=>info.checksums![file]!==checksums[file]);if(mismatch)throw new Error(`Plugin ${info.name} failed its integrity check: ${mismatch} ${!checksums[mismatch]?'missing':!info.checksums[mismatch]?'unexpected':'changed'}`);}
 const directory=path.join(root,'profiles'),names=fs.existsSync(directory)?fs.readdirSync(directory).filter(file=>file.endsWith('.yaml')).sort().map(file=>file.slice(0,-5)):[];if(!names.length)throw new Error('Plugin requires launch profiles');
 const profiles=names.map(name=>{const resolved=resolveProfile(root,`${info.name}/${name}`,undefined,{hostRoot});if(resolved.display?.photo)readPhoto(resolved.display.photo,`photo ${path.basename(resolved.display.photo)} of profile ${info.name}/${name}`,path.join(root,'profiles'));for(const variant of resolved.variants??[])resolveProfile(root,`${info.name}/${name}:${variant}`,undefined,{hostRoot});const agent=resolved.nodes.main!;return {profile:name,qualified:`${info.name}/${name}`,...(resolved.variants?{variants:resolved.variants,default_variant:resolved.default_variant}:{}),plugin:info.name,plugin_version:info.version,agent:agent.name,harness:agent.harness,model:{name:agent.model,reasoning:agent.reasoning_effort,speed:agent.speed??'native default'},source_file:resolved.profile_file};});
 // Every variant of every agent variant set must resolve, even one no profile names yet.
 const agentsDirectory=path.join(root,'agents'),context={root,plugin:info.name,version:info.version,local:false};
 for(const entry of fs.existsSync(agentsDirectory)?fs.readdirSync(agentsDirectory,{withFileTypes:true}):[]){const name=entry.isFile()&&entry.name.endsWith('.yaml')?entry.name.slice(0,-5):entry.isDirectory()?entry.name:undefined;if(!name||!/^[a-z][a-z0-9_-]{0,63}$/.test(name)||!variantSetFile(context,name))continue;const resolved=resolveProfile(root,`${info.name}/${name}`,undefined,{hostRoot,agentOnly:true});for(const variant of resolved.variants??[])resolveProfile(root,`${info.name}/${name}:${variant}`,undefined,{hostRoot,agentOnly:true});}
 // Launch links are not compiled into their parent, so follow them here: every target, and every variant of it, must resolve.
 const seen=new Set<string>(),pending:Array<[string,boolean]>=names.map(name=>[`${info.name}/${name}`,false]);
 for(const entry of fs.existsSync(agentsDirectory)?fs.readdirSync(agentsDirectory):[]){const name=entry.replace(/\.(md|yaml)$/,'');if(/^[a-z][a-z0-9_-]{0,63}$/.test(name))pending.push([`${info.name}/${name}`,true]);}
 while(pending.length){const [ref,agentOnly]=pending.pop()!,key=(agentOnly?'agent:':'profile:')+ref;if(seen.has(key))continue;seen.add(key);let resolved;try{resolved=resolveProfile(root,ref,undefined,{hostRoot,agentOnly});}catch(error){if(!agentOnly||ref.includes(':'))throw error;continue;}
  if(!ref.includes(':'))for(const variant of resolved.variants??[])pending.push([`${ref}:${variant}`,agentOnly]);
  for(const node of Object.values(resolved.nodes))for(const [alias,link] of Object.entries(node.links??{})){if(link.any)continue;const target=link.agent!+(link.variant?':'+link.variant:'');try{resolveProfile(root,target,undefined,{hostRoot,agentOnly:true});}catch(error){throw new Error(`Launch link ${alias} of ${node.qualified_name} names ${target}, which does not resolve: ${error instanceof Error?error.message:error}`);}pending.push([target,true]);}}
 return {info,checksums,profiles};
}

export function packPlugin(source:string,destination:string){
 source=fs.realpathSync(source);destination=path.resolve(destination);const {info,checksums}=validatePlugin(source);if(fs.existsSync(destination))throw new Error('Output already exists; choose a fresh output directory');const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8'}).trim();let repository=info.source?.repository;
 if(!repository){try{repository=execFileSync('git',['remote','get-url','origin'],{cwd:source,encoding:'utf8'}).trim();}catch{repository=source;}}
 fs.mkdirSync(destination,{recursive:true});for(const relative of Object.keys(checksums)){const target=path.join(destination,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(source,relative),target);}fs.writeFileSync(path.join(destination,'plugin.yaml'),stringify({...info,source:{repository,commit},checksums}));return validatePlugin(destination);
}

export function readReceipt(file:string):Receipt|undefined{
 if(!fs.existsSync(file))return;
 const receipt:Receipt=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
 if(receipt.layout===2){
  configurationName(receipt.name,'plugin name');
  if(!receipt.checksums||typeof receipt.checksums!=='object'||Array.isArray(receipt.checksums))throw new Error('Invalid plugin receipt checksums');
  for(const relative of Object.keys(receipt.checksums))validRelative(relative);
 }
 return receipt;
}
function sourceDescription(source:string,info:Plugin){return info.source??{path:fs.realpathSync(source)};}

const sleep=(milliseconds:number)=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,milliseconds);
/** True for a lock whose process ended without letting go. One without an owner is from an older Agent Farm. */
function abandoned(lock:string){
 const held=fs.statSync(lock,{throwIfNoEntry:false});if(!held)return false;
 let owner:number;try{owner=Number(fs.readFileSync(path.join(lock,'owner'),'utf8'));}catch{owner=0;}
 if(!owner)return Date.now()-held.mtimeMs>60_000;
 try{process.kill(owner,0);return false;}catch(error){return (error as NodeJS.ErrnoException).code==='ESRCH';}
}
/** Only one process at a time may, and it looks again first: otherwise it could remove the lock another just took. */
function removeAbandoned(lock:string){
 const turn=lock+'.removing';
 try{fs.mkdirSync(turn);}catch{const held=fs.statSync(turn,{throwIfNoEntry:false});if(held&&Date.now()-held.mtimeMs>5000)try{fs.rmdirSync(turn);}catch{/* Another process removed it. */}return;}
 try{
  if(!abandoned(lock))return;
  fs.rmSync(lock,{recursive:true,force:true});
  return true;
 }finally{fs.rmdirSync(turn);}
}
/** Everything that changes installed plugins runs in here, one process at a time, and starts from a finished state. */
export function withInstallLock<T>(root:string,work:()=>T,wait=0):T{
 const folder=path.join(root,'.plugins'),lock=path.join(folder,'install.lock');fs.mkdirSync(folder,{recursive:true,mode:0o700});
 for(const deadline=Date.now()+wait;;){
  try{fs.mkdirSync(lock);break;}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
  if(abandoned(lock)){
   // A successful removal frees the lock immediately. Only contenders need to wait.
   if(removeAbandoned(lock))continue;
  }else if(Date.now()>=deadline)throw new Error(`Another plugin install is active or left a stale lock: ${lock}`);
  sleep(25);
 }
 try{fs.writeFileSync(path.join(lock,'owner'),String(process.pid));finishChanges(root);return work();}finally{fs.rmSync(lock,{recursive:true,force:true});}
}

const changing='.changing-';
/** Puts right what a stopped change left, or waits for one that is running. Costs one folder listing otherwise. */
export function settleChanges(root:string){
 const folder=path.join(root,'.plugins');if(fs.existsSync(folder)&&fs.readdirSync(folder).some(name=>name.startsWith(changing)))withInstallLock(root,()=>{},5000);
}
/** A profile that was switched off keeps its receipt under this name, which nothing resolves from. */
export const offReceipt=(root:string,name:string)=>path.join(root,'.plugins',name+'.off');
export const receiptPath=(root:string,name:string)=>path.join(root,'.plugins',name+'.json');

/** Swaps in a changed copy of a plugin's whole folder and its receipt. Writing the receipt is the one step that makes it
 *  count: stopped before that, by an error or by the process ending, finishChanges puts the old folder back. */
export function replacePlugin(root:string,receipt:Receipt,change:(folder:string)=>void){
 const {name}=receipt,work=path.join(root,'.plugins',changing+name),target=path.join(root,'plugins',name),text=JSON.stringify(receipt,null,2);
 assertSafeTarget(root,path.join('plugins',name));const had_old=fs.existsSync(target);
 try{
  fs.mkdirSync(work,{mode:0o700});
  if(had_old)fs.cpSync(target,path.join(work,'new'),{recursive:true,verbatimSymlinks:true});else fs.mkdirSync(path.join(work,'new'));
  change(path.join(work,'new'));
  writeWhole(path.join(work,'plan.json'),JSON.stringify({receipt:text,had_old}));
  if(had_old)fs.renameSync(target,path.join(work,'old'));else fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.renameSync(path.join(work,'new'),target);
  writeWhole(receiptPath(root,name),text);
 }finally{finishChanges(root);}
}
/** Completes, or undoes, a change that was stopped part way. Each step may itself be stopped and run again. */
function finishChanges(root:string){
 for(const entry of fs.readdirSync(path.join(root,'.plugins')).filter(name=>name.startsWith(changing))){
  const name=configurationName(entry.slice(changing.length),'plugin name'),work=path.join(root,'.plugins',entry),planFile=path.join(work,'plan.json'),target=path.join(root,'plugins',name),receipt=receiptPath(root,name);
  if(fs.existsSync(planFile)){
   const plan=JSON.parse(fs.readFileSync(planFile,'utf8')) as {receipt:string;had_old:boolean},old=path.join(work,'old');
   if(fs.existsSync(receipt)&&fs.readFileSync(receipt,'utf8')===plan.receipt)fs.rmSync(offReceipt(root,name),{force:true});
   else if(plan.had_old){if(fs.existsSync(old)){fs.rmSync(target,{recursive:true,force:true});fs.renameSync(old,target);}}
   else if(!fs.existsSync(path.join(work,'new')))fs.rmSync(target,{recursive:true,force:true});
   fs.unlinkSync(planFile);
  }
  fs.rmSync(work,{recursive:true,force:true});
 }
}

export function installPlugin(source:string,root:string){
 source=fs.realpathSync(source);root=path.resolve(root);const {info,checksums}=validatePlugin(source,root);fs.mkdirSync(root,{recursive:true});
 return withInstallLock(root,()=>{
  const receiptFile=receiptPath(root,info.name),existing=readReceipt(receiptFile);
  if(existing&&existing.layout!==2)throw new Error(`Legacy flat plugin install detected for ${info.name}: ${receiptFile}. No files were changed. Ask your agent to migrate this configuration to the plugins/${info.name}/ namespace before installing again.`);
  const prior=existing?.checksums??{},pluginRoot=path.join(root,'plugins',info.name),desired:Record<string,string>={...checksums,'plugin.yaml':hash(fs.readFileSync(path.join(source,'plugin.yaml')))},changes=new Map<string,Buffer|undefined>();
  for(const relative of new Set([...Object.keys(prior),...Object.keys(desired)])){validRelative(relative);const target=path.join(pluginRoot,relative);assertSafeTarget(root,path.relative(root,target));const current=fs.existsSync(target)?fs.readFileSync(target):undefined,digest=current?hash(current):undefined;if(digest===desired[relative])continue;if(current&&digest!==prior[relative])throw new Error(`Plugin ${info.name} file differs; preserve or reconcile it before updating: ${target}`);if(!current&&prior[relative])throw new Error(`Locally removed plugin ${info.name} file: ${target}`);changes.set(relative,current);}
  const priorReceipt=fs.existsSync(receiptFile)?fs.readFileSync(receiptFile):undefined;
  try{
   for(const relative of changes.keys()){const target=path.join(pluginRoot,relative);fs.mkdirSync(path.dirname(target),{recursive:true});if(desired[relative])fs.copyFileSync(path.join(source,relative),target);else fs.unlinkSync(target);}
   const receipt:Receipt={name:info.name,version:info.version,layout:2,source:sourceDescription(source,info),checksums:desired};writeWhole(receiptFile,JSON.stringify(receipt,null,2));
  }catch(error){for(const [relative,old] of [...changes].reverse()){const target=path.join(pluginRoot,relative);if(old)fs.writeFileSync(target,old);else if(fs.existsSync(target))fs.unlinkSync(target);}if(priorReceipt)fs.writeFileSync(receiptFile,priorReceipt);else if(fs.existsSync(receiptFile))fs.unlinkSync(receiptFile);throw error;}
  return {name:info.name,version:info.version,changed:changes.size};
 });
}

export function listPlugins(root:string){
 root=path.resolve(root);const folder=path.join(root,'.plugins');if(!fs.existsSync(folder))return [];return fs.readdirSync(folder).filter(file=>file.endsWith('.json')).sort().flatMap(file=>{const receipt=readReceipt(path.join(folder,file));if(!receipt||receipt.layout!==2)return [];const profiles=Object.keys(receipt.checksums).filter(key=>key.startsWith('profiles/')&&key.endsWith('.yaml')).length;return [{name:receipt.name,version:receipt.version,source:receipt.source,...(receipt.gallery?{gallery:receipt.gallery}:{}),profiles}];});
}

export function uninstallPlugin(name:string,root:string){
 name=configurationName(name,'plugin name');root=path.resolve(root);if(!fs.existsSync(path.join(root,'.plugins')))throw new Error(`Plugin is not installed: ${name}`);
 return withInstallLock(root,()=>{const receiptFile=[receiptPath(root,name),offReceipt(root,name)].find(file=>fs.existsSync(file))??receiptPath(root,name),receipt=readReceipt(receiptFile);if(!receipt||receipt.layout!==2)throw new Error(`Plugin is not installed: ${name}`);const pluginRoot=path.join(root,'plugins',name),removed:string[]=[],stayed:Array<{file:string;reason:string}>=[];
  for(const [relative,expected] of Object.entries(receipt.checksums)){validRelative(relative);const target=path.join(pluginRoot,relative);assertSafeTarget(root,path.dirname(path.relative(root,target)));let status:fs.Stats|undefined;try{status=fs.lstatSync(target);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}if(!status){stayed.push({file:relative,reason:'missing'});continue;}if(!status.isFile()){stayed.push({file:relative,reason:'non-file'});continue;}const current=fs.readFileSync(target);if(hash(current)!==expected){stayed.push({file:relative,reason:'modified'});continue;}fs.unlinkSync(target);removed.push(relative);}
  fs.unlinkSync(receiptFile);fs.rmSync(path.join(pluginRoot,publishedCopy),{force:true});
  if(fs.existsSync(pluginRoot)){const directories:string[]=[];const walk=(directory:string)=>{directories.push(directory);for(const entry of fs.readdirSync(directory,{withFileTypes:true}))if(entry.isDirectory()&&!entry.isSymbolicLink())walk(path.join(directory,entry.name));};walk(pluginRoot);for(const directory of directories.sort((a,b)=>b.length-a.length))try{fs.rmdirSync(directory);}catch{}}
  return {name,removed,stayed};
 });
}
