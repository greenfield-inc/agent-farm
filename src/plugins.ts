import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {parseDocument,stringify} from 'yaml';
import {configurationName,pluginIdentity} from './config.js';
import {resolveProfile,variantSetFile} from './compiler.js';
import {files,hash} from './runtime.js';
import {readPhoto} from './svg.js';

const sections=['profiles','agents','skills','instructions','references'];
/** Where a packed plugin came from: its repository, the commit packed, and its folder in that repository (`.` for the root; absent in packs from earlier Agent Farm versions). */
export interface PackedSource{repository:string;commit:string;path?:string}
interface Plugin{name:string;version:string;cli_major:number;source?:PackedSource;checksums?:Record<string,string>}
interface Receipt{name:string;version:string;layout?:number;source?:unknown;checksums:Record<string,string>}

function manifest(root:string):Plugin{
 const file=path.join(root,'plugin.yaml'),doc=parseDocument(fs.readFileSync(file,'utf8'),{uniqueKeys:true});if(doc.errors.length)throw new Error(doc.errors.map(e=>e.message).join('; '));const value=doc.toJS() as Plugin;
 configurationName(value?.name,'plugin name');if(!/^\d+\.\d+\.\d+$/.test(value?.version??'')||value?.cli_major!==0)throw new Error(`Expected a valid plugin name, semantic version, and cli_major: 0 in ${file}`);
 const folder=value.source?.path;if(folder!==undefined&&(typeof folder!=='string'||!validFolder(folder)))throw new Error(`Expected source.path in ${file} to be a folder inside the repository, such as plugins/${value.name} or .`);return value;
}
function inventory(root:string){const entries:Record<string,string>={};for(const section of sections){const folder=path.join(root,section);if(!fs.existsSync(folder))continue;for(const file of files(folder))entries[path.relative(root,file).split(path.sep).join('/')]=hash(fs.readFileSync(file));}return entries;}
function validRelative(relative:string){const parts=relative.split(/[\\/]/);if((!sections.includes(parts[0]!)&&relative!=='plugin.yaml')||parts.includes('..')||path.isAbsolute(relative))throw new Error(`Invalid plugin receipt path: ${relative}`);}
function assertSafeTarget(root:string,relative:string){let cursor=root;for(const part of relative.split(/[\\/]/)){cursor=path.join(cursor,part);try{if(fs.lstatSync(cursor).isSymbolicLink())throw new Error(`Symlink destination: ${cursor}`);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}}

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

/** A repository-relative folder: `.` or forward-slash segments, none of them `..`. */
function validFolder(folder:string){return folder==='.'||(folder!==''&&!folder.startsWith('/')&&!/^[a-zA-Z]:/.test(folder)&&folder.split('/').every(part=>part!==''&&part!=='.'&&part!=='..'&&!part.includes('\\')));}
/** A remote URL without the user name or token an HTTP(S) remote can carry; other schemes (ssh://git@…) keep their user. */
export function publicRepository(url:string){try{const parsed=new URL(url);if(/^https?:$/.test(parsed.protocol)&&(parsed.username||parsed.password)){parsed.username='';parsed.password='';return parsed.toString();}}catch{}return url;}
function git(cwd:string,...args:string[]){return execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();}

/**
 * Pack the plugin at `source` (or at `source/<options.path>`, for a repository checkout) into `destination`, with
 * checksums and `source: {repository, commit, path}`. The commit is the checkout's HEAD, the path is the plugin's
 * folder in that repository as git sees it, and the repository is `options.repository`, else the checkout's origin
 * remote, else the manifest's own source repository, else the checkout's folder. Commit, path and repository then all
 * describe the same checkout. `warnings` names plugin files that differ from that commit.
 */
export function packPlugin(source:string,destination:string,options:{path?:string;repository?:string}={}){
 source=fs.realpathSync(source);
 if(options.path!==undefined){const folder=options.path.split(path.sep).join('/').replace(/\/+$/,'');if(!validFolder(folder))throw new Error(`--path must be a folder inside SOURCE, such as plugins/<name>: ${options.path}`);const plugin=path.join(source,folder);if(!fs.existsSync(path.join(plugin,'plugin.yaml')))throw new Error(`No plugin.yaml in ${plugin}`);source=fs.realpathSync(plugin);}
 destination=path.resolve(destination);const {info,checksums}=validatePlugin(source);if(fs.existsSync(destination))throw new Error('Output already exists; choose a fresh output directory');
 let commit:string;try{commit=git(source,'rev-parse','HEAD');}catch{throw new Error(`plugin pack needs SOURCE in a git checkout with at least one commit: ${source}`);}
 const folder=git(source,'rev-parse','--show-prefix').replace(/\/$/,'')||'.';let repository=options.repository;
 if(!repository){try{repository=git(source,'remote','get-url','origin');}catch{repository=info.source?.repository??(folder==='.'?source:path.resolve(source,...folder.split('/').map(()=>'..')));}}
 fs.mkdirSync(destination,{recursive:true});for(const relative of Object.keys(checksums)){const target=path.join(destination,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(source,relative),target);}fs.writeFileSync(path.join(destination,'plugin.yaml'),stringify({...info,source:{repository:publicRepository(repository),commit,path:folder},checksums}));
 // The pack copies the working tree but records HEAD; say so when they differ (uncommitted, untracked, ignored or deleted plugin
 // files). Every section is named, present or not, so a deleted tracked section still shows.
 const differing=git(source,'status','--porcelain','--untracked-files=all','--ignored','--','plugin.yaml',...sections).split('\n').filter(Boolean).map(line=>line.slice(3));
 const warnings=differing.length?[`The packed files differ from commit ${commit.slice(0,12)}, which the pack records as its source: ${differing.join(', ')}. Commit them and pack again so the source matches.`]:[];
 return {...validatePlugin(destination),warnings};
}

function readReceipt(file:string):Receipt|undefined{return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):undefined;}
function sourceDescription(source:string,info:Plugin){return info.source??{path:fs.realpathSync(source)};}

export function installPlugin(source:string,root:string){
 source=fs.realpathSync(source);root=path.resolve(root);const {info,checksums}=validatePlugin(source,root);fs.mkdirSync(root,{recursive:true});const receipts=path.join(root,'.plugins');fs.mkdirSync(receipts,{recursive:true,mode:0o700});const lock=path.join(receipts,'install.lock');try{fs.mkdirSync(lock);}catch{throw new Error('Another plugin install is active or left a stale lock');}
 try{
  const receiptFile=path.join(receipts,info.name+'.json'),existing=readReceipt(receiptFile);
  if(existing&&existing.layout!==2)throw new Error(`Legacy flat plugin install detected for ${info.name}: ${receiptFile}. No files were changed. Ask your agent to migrate this configuration to the plugins/${info.name}/ namespace before installing again.`);
  const prior=existing?.checksums??{},pluginRoot=path.join(root,'plugins',info.name),desired:Record<string,string>={...checksums,'plugin.yaml':hash(fs.readFileSync(path.join(source,'plugin.yaml')))},changes=new Map<string,Buffer|undefined>();
  for(const relative of new Set([...Object.keys(prior),...Object.keys(desired)])){validRelative(relative);const target=path.join(pluginRoot,relative);assertSafeTarget(root,path.relative(root,target));const current=fs.existsSync(target)?fs.readFileSync(target):undefined,digest=current?hash(current):undefined;if(digest===desired[relative])continue;if(current&&digest!==prior[relative])throw new Error(`Plugin ${info.name} file differs; preserve or reconcile it before updating: ${target}`);if(!current&&prior[relative])throw new Error(`Locally removed plugin ${info.name} file: ${target}`);changes.set(relative,current);}
  const priorReceipt=fs.existsSync(receiptFile)?fs.readFileSync(receiptFile):undefined;
  try{
   for(const relative of changes.keys()){const target=path.join(pluginRoot,relative);fs.mkdirSync(path.dirname(target),{recursive:true});if(desired[relative])fs.copyFileSync(path.join(source,relative),target);else fs.unlinkSync(target);}
   const receipt:Receipt={name:info.name,version:info.version,layout:2,source:sourceDescription(source,info),checksums:desired};fs.writeFileSync(receiptFile+'.tmp',JSON.stringify(receipt,null,2),{mode:0o600});fs.renameSync(receiptFile+'.tmp',receiptFile);
  }catch(error){for(const [relative,old] of [...changes].reverse()){const target=path.join(pluginRoot,relative);if(old)fs.writeFileSync(target,old);else if(fs.existsSync(target))fs.unlinkSync(target);}if(priorReceipt)fs.writeFileSync(receiptFile,priorReceipt);else if(fs.existsSync(receiptFile))fs.unlinkSync(receiptFile);throw error;}
  return {name:info.name,version:info.version,changed:changes.size};
 }finally{fs.rmdirSync(lock);}
}

export function listPlugins(root:string){
 root=path.resolve(root);const folder=path.join(root,'.plugins');if(!fs.existsSync(folder))return [];return fs.readdirSync(folder).filter(file=>file.endsWith('.json')).sort().flatMap(file=>{const receipt=readReceipt(path.join(folder,file));if(!receipt||receipt.layout!==2)return [];const profiles=Object.keys(receipt.checksums).filter(key=>key.startsWith('profiles/')&&key.endsWith('.yaml')).length;return [{name:receipt.name,version:receipt.version,source:receipt.source,profiles}];});
}

export function uninstallPlugin(name:string,root:string){
 name=configurationName(name,'plugin name');root=path.resolve(root);const folder=path.join(root,'.plugins'),lock=path.join(folder,'install.lock');try{fs.mkdirSync(lock);}catch{throw new Error('Another plugin install is active or left a stale lock');}
 try{const receiptFile=path.join(folder,name+'.json'),receipt=readReceipt(receiptFile);if(!receipt||receipt.layout!==2)throw new Error(`Plugin is not installed: ${name}`);const pluginRoot=path.join(root,'plugins',name),removed:string[]=[],stayed:Array<{file:string;reason:string}>=[];
  for(const [relative,expected] of Object.entries(receipt.checksums)){validRelative(relative);const target=path.join(pluginRoot,relative);assertSafeTarget(root,path.dirname(path.relative(root,target)));let status:fs.Stats|undefined;try{status=fs.lstatSync(target);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}if(!status){stayed.push({file:relative,reason:'missing'});continue;}if(!status.isFile()){stayed.push({file:relative,reason:'non-file'});continue;}const current=fs.readFileSync(target);if(hash(current)!==expected){stayed.push({file:relative,reason:'modified'});continue;}fs.unlinkSync(target);removed.push(relative);}
  fs.unlinkSync(receiptFile);
  if(fs.existsSync(pluginRoot)){const directories:string[]=[];const walk=(directory:string)=>{directories.push(directory);for(const entry of fs.readdirSync(directory,{withFileTypes:true}))if(entry.isDirectory()&&!entry.isSymbolicLink())walk(path.join(directory,entry.name));};walk(pluginRoot);for(const directory of directories.sort((a,b)=>b.length-a.length))try{fs.rmdirSync(directory);}catch{}}
  return {name,removed,stayed};
 }finally{fs.rmdirSync(lock);}
}
