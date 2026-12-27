import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonical,hash} from './runtime.js';
import {loadHostSettings,namespaces} from './config.js';
import {generatedHint} from './workspaces.js';

/** The snapshot layout this CLI writes and reads. A snapshot with a higher format is refused, never guessed at. */
export const snapshotFormat=1;
/** Where snapshots live, under a launch directory. Outside `.agent-farm/generated`, so a Pane Session move copies them. */
export const snapshotFolder=path.join('.agent-farm','snapshots');
/** The config root's own sections, copied so local profiles and agents resolve from the snapshot too. */
const localSections=['agents','profiles','skills','instructions','references'];
/** What a config root holds beside its own sections: installed plugins, settings, and Agent Farm's output. */
const hostEntries=['.plugins','plugins','settings.json','.agent-farm','.git','node_modules'];
/** Files an OS file browser drops into folders. Never copied, and ignored when a snapshot is checked. */
const osMetadata=new Set(['.DS_Store','Thumbs.db','desktop.ini']);
/** The largest file a snapshot takes from a plugin folder when the install receipt doesn't list it. */
const unlistedLimit=5*1024*1024;

export interface Snapshot {
  /** The snapshot folder, absolute. It reads as a config root. */
  path: string;
  digest: string;
  /** Installed plugins it holds, by name, with their versions. */
  plugins: Record<string,string>;
}

/** Why a snapshot that was asked for can't be used. Agent Farm never falls back to the installed plugins for it. */
export class SnapshotUnreadable extends Error {}

function refuse(location:string,reason:string):never{
  throw new SnapshotUnreadable(`Snapshot ${location} ${reason}. Agent Farm will not fall back to the installed plugins. Use Reload profile (in Pane), or resume with --resume ID --reload, to take a new snapshot of what is installed now.`);
}

/** A snapshot-relative path, with `/` on every OS, so a snapshot written on Windows checks on macOS and Linux. */
const portable=(relative:string)=>relative.split(path.sep).join('/');

/** Every regular file under `folder` by its portable relative path, following symlinks (a skill linked in from a
 *  dotfiles repo is copied as its content) and skipping OS metadata and the names `skip`
 *  picks (`top` is true directly under `folder`). */
function walk(folder:string,skip:(name:string,top:boolean)=>boolean=()=>false):Map<string,string>{
  const result=new Map<string,string>(),seen=new Set<string>();
  const visit=(current:string,relative:string)=>{
    for(const entry of fs.readdirSync(current,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
      if(osMetadata.has(entry.name)||skip(entry.name,!relative))continue;
      const source=path.join(current,entry.name),name=relative?relative+'/'+entry.name:entry.name;
      // Only a link needs a stat to learn what it points to.
      const stat=entry.isSymbolicLink()?fs.statSync(source,{throwIfNoEntry:false}):entry;
      if(stat?.isDirectory()){
        // A linked folder is followed once, so a link back to an ancestor can't loop.
        if(entry.isSymbolicLink()){const real=fs.realpathSync(source);if(seen.has(real))continue;seen.add(real);}
        visit(source,name);
      }else if(stat?.isFile())result.set(name,source);
    }
  };
  seen.add(fs.realpathSync(folder));visit(folder,'');return result;
}

/** What a snapshot folder must hold, by portable path: content hash, ignoring OS metadata. */
function contents(folder:string):Record<string,string>{
  return Object.fromEntries([...walk(folder)].filter(([relative])=>relative!=='checksums.json').map(([relative,file])=>[relative,hash(fs.readFileSync(file))]));
}

/** Files added in place to an installed plugin's sections, which its install receipt doesn't list, by portable path.
 *  Leaves out what a section folder collects that no profile needs: dot names, dependency and cache folders, and files
 *  over the limit. */
function unlisted(pluginRoot:string,listed:Record<string,string>):Map<string,string>{
  const result=new Map<string,string>();
  for(const section of localSections){
    const folder=path.join(pluginRoot,section);if(!fs.statSync(folder,{throwIfNoEntry:false})?.isDirectory())continue;
    for(const [relative,file] of walk(folder,name=>name.startsWith('.')||name==='node_modules'||name==='__pycache__')){
      const name=section+'/'+relative;
      if(!Object.hasOwn(listed,name)&&fs.statSync(file).size<=unlistedLimit)result.set(name,file);
    }
  }
  return result;
}
/** A receipt's checksums plus those of the files it doesn't list, as a snapshot's own receipt records them. */
const withUnlisted=(listed:Record<string,string>,added:Map<string,string>)=>({...listed,...Object.fromEntries([...added].map(([relative,file])=>[relative,hash(fs.readFileSync(file))]))});

/** Publish a nonempty lock directory atomically. A waiter removes only a dead owner's
 * unique marker. A late rmdir cannot remove the next owner's nonempty lock. */
function takeRepairLock(candidate:string,lock:string):boolean{
  try{fs.renameSync(candidate,lock);return true;}catch(error){
    if(!['ENOTEMPTY','EEXIST','EPERM','EACCES'].includes((error as NodeJS.ErrnoException).code!))throw error;
  }
  try{
    if(!fs.lstatSync(lock).isDirectory())return false;
    const [marker]=fs.readdirSync(lock);
    if(marker){
      const pid=/^([0-9]+)-[a-f0-9-]+$/.exec(marker)?.[1];
      if(!pid)return false;
      try{process.kill(Number(pid),0);return false;}catch(error){
        if((error as NodeJS.ErrnoException).code!=='ESRCH')return false;
      }
      fs.rmdirSync(path.join(lock,marker));
    }
    fs.rmdirSync(lock);
  }catch{/* The owner or another waiter released it. */}
  return false;
}

/** Copies what a config root can resolve (each installed plugin's receipt files and the files added to its sections
 *  since, which a new snapshot names on stderr; a receipt without its source path; the root's own agents, profiles,
 *  skills, instructions and references; and default_plugin) into `<directory>/.agent-farm/snapshots/<digest>/`, a folder that reads as a config root and never changes once written.
 *  The same installed files always give the same folder. A folder already at that name is reused only when its files
 *  are exactly the ones hashed now, so a folder committed to a repository can't stand in for the installed plugins. */
export function createSnapshot(configRoot:string,directory:string):Snapshot{
  const root=fs.realpathSync(configRoot);
  const sources=new Map<string,string>(),written=new Map<string,Buffer>();
  const add=(folder:string,prefix:string,skip?:(name:string,top:boolean)=>boolean)=>{for(const [relative,file] of walk(folder,skip))sources.set(prefix+relative,file);};
  const plugins:Record<string,string>={},warnings:string[]=[];
  const [direct,...installed]=namespaces(root);
  // A config root that is itself a plugin folder (a plugin source) is copied whole, minus what a host root adds;
  // any other root gives its own sections.
  if(direct!.plugin){plugins[direct!.plugin]=direct!.version!;add(root,'',(name,top)=>top&&hostEntries.includes(name));}
  else for(const section of localSections){const folder=path.join(root,section);if(fs.statSync(folder,{throwIfNoEntry:false})?.isDirectory())add(folder,section+'/');}
  for(const item of installed){
    if(!item.plugin)continue;
    plugins[item.plugin]=item.version!;
    const receipt=JSON.parse(fs.readFileSync(path.join(root,'.plugins',item.plugin+'.json'),'utf8')) as {checksums?:Record<string,string>;gallery?:object},listed=receipt.checksums??{};
    // OS metadata a receipt recorded is left out, as walk() leaves it out; a listed file deleted from the folder is
    // skipped rather than failing every launch (a name that needs it still fails to resolve, naming it).
    for(const relative of Object.keys(listed).sort()){
      const file=path.join(item.root,...relative.split('/'));
      if(osMetadata.has(path.posix.basename(relative))||!fs.statSync(file,{throwIfNoEntry:false})?.isFile())continue;
      sources.set(`plugins/${item.plugin}/${relative}`,file);
    }
    const added=unlisted(item.root,listed);
    for(const [relative,file] of added)sources.set(`plugins/${item.plugin}/${relative}`,file);
    if(added.size)warnings.push(`Snapshot includes ${added.size} ${added.size===1?'file':'files'} ${item.plugin}'s install receipt doesn't list: ${[...added.keys()].join(', ')} (added in place). ${added.size===1?'It is':'They are'} used as is; run Reload profile after editing a profile, so the change is checked.`);
    written.set(`.plugins/${item.plugin}.json`,Buffer.from(JSON.stringify({name:item.plugin,version:item.version,layout:2,checksums:withUnlisted(listed,added),...(receipt.gallery?{gallery:{...receipt.gallery,updated:undefined,waiting:undefined}}:{})},null,2)+'\n'));
  }
  const preferred=loadHostSettings(root).default_plugin;
  written.set('settings.json',Buffer.from(JSON.stringify(preferred?{default_plugin:preferred}:{},null,2)+'\n'));
  // Read each file once: the digest, the check of a reused folder and the copy all use this content.
  const entries=[...[...sources].map(([relative,source])=>{const stat=fs.statSync(source);return {relative,content:fs.readFileSync(source),mode:stat.mode&0o777};}),
    ...[...written].map(([relative,content])=>({relative,content,mode:0o644}))].sort((a,b)=>a.relative.localeCompare(b.relative));
  const expected=Object.fromEntries(entries.map(e=>[e.relative,hash(e.content)]));
  const digest=hash(canonical({format:snapshotFormat,files:entries.map(e=>[e.relative,expected[e.relative],e.mode&0o111])})).slice(0,24);
  const parent=path.join(fs.realpathSync(directory),snapshotFolder),target=path.join(parent,digest);
  // A folder at the name is used only when it is intact and its checksums are exactly the files hashed now.
  const reuse=():Snapshot|undefined=>{
    if(!fs.existsSync(target))return undefined;
    // Another launch may be moving a bad folder aside while this one reads it: a vanished file means "not reusable".
    try{
      const opened=openSnapshot(target,directory),found=JSON.parse(fs.readFileSync(path.join(target,'checksums.json'),'utf8'));delete found['snapshot.json'];
      return canonical(found)===canonical(expected) ? opened : undefined;
    }catch(error){if(error instanceof SnapshotUnreadable||(error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
  };
  const existing=reuse();if(existing)return existing;
  generatedHint(directory,undefined,'snapshots');
  fs.mkdirSync(parent,{recursive:true});
  const staging=fs.mkdtempSync(path.join(parent,'.building-'));
  try{
    for(const entry of entries){
      const destination=path.join(staging,...entry.relative.split('/'));fs.mkdirSync(path.dirname(destination),{recursive:true});
      fs.writeFileSync(destination,entry.content,{mode:entry.mode});fs.chmodSync(destination,entry.mode);
    }
    fs.writeFileSync(path.join(staging,'snapshot.json'),JSON.stringify({format:snapshotFormat,digest,plugins,created_at:new Date().toISOString()},null,2)+'\n');
    fs.writeFileSync(path.join(staging,'checksums.json'),JSON.stringify(contents(staging),null,2));
    const lock=path.join(parent,'.repairing-'+digest),candidate=fs.mkdtempSync(path.join(parent,'.claim-'));
    try{
      fs.mkdirSync(path.join(candidate,process.pid+'-'+randomUUID()));
      const pause=new Int32Array(new SharedArrayBuffer(4));
      for(const deadline=Date.now()+30_000;Date.now()<deadline;Atomics.wait(pause,0,0,25)){
        if(!takeRepairLock(candidate,lock)){
          const found=reuse();if(found)return found;
          continue;
        }
        const aside=path.join(parent,'.replaced-'+randomUUID());
        try{
          // Recheck under the same lock that publishes the staged copy, even for an empty target.
          const found=reuse();if(found)return found;
          if(fs.lstatSync(target,{throwIfNoEntry:false}))fs.renameSync(target,aside);
          fs.renameSync(staging,target);
          for(const warning of warnings)console.error(warning);
          return {path:target,digest,plugins};
        }catch(error){
          if(!['EPERM','EACCES','ENOTEMPTY','EEXIST'].includes((error as NodeJS.ErrnoException).code!))throw error;
        }finally{
          fs.renameSync(lock,candidate);
          fs.rmSync(aside,{recursive:true,force:true,maxRetries:3});
        }
      }
    }finally{fs.rmSync(candidate,{recursive:true,force:true});}
  }finally{fs.rmSync(staging,{recursive:true,force:true});}
  return refuse(target,'does not hold the files its name was computed from, and could not be replaced');
}

/** Opens the snapshot a launch was given. A relative path resolves against the launch directory. It is refused,
 *  naming Reload, when it is missing, fails its checksum, or was written by a newer Agent Farm. OS metadata files a
 *  file browser drops into it (.DS_Store, Thumbs.db, desktop.ini) are ignored. */
export function openSnapshot(reference:string,directory:string):Snapshot{
  const location=path.resolve(directory,reference);
  if(!fs.statSync(location,{throwIfNoEntry:false})?.isDirectory())refuse(location,'is missing');
  let info:{format?:unknown;digest?:unknown;plugins?:unknown};
  try{info=JSON.parse(fs.readFileSync(path.join(location,'snapshot.json'),'utf8'));}catch{refuse(location,'has no readable snapshot.json');}
  if(typeof info.format!=='number'||info.format>snapshotFormat)refuse(location,`was written in format ${String(info.format)}, which this Agent Farm (format ${snapshotFormat}) can't read`);
  if(typeof info.digest!=='string'||!info.plugins||typeof info.plugins!=='object')refuse(location,'has an invalid snapshot.json');
  let expected:unknown;
  try{expected=JSON.parse(fs.readFileSync(path.join(location,'checksums.json'),'utf8'));}catch{refuse(location,'has no readable checksums.json');}
  if(canonical(contents(location))!==canonical(expected))refuse(location,'failed its checksum (a file in it was changed, added or removed)');
  return {path:fs.realpathSync(location),digest:info.digest,plugins:info.plugins as Record<string,string>};
}

/** Each installed plugin's checksums by name (its receipt's, plus files added in place), from a config root or a
 *  snapshot (both keep receipts in `.plugins/`). A missing folder means nothing is installed. */
function receipts(root:string):Record<string,string>{
  const folder=path.join(root,'.plugins'),result:Record<string,string>={};
  for(const file of fs.existsSync(folder)?fs.readdirSync(folder).filter(name=>name.endsWith('.json')).sort():[]){
    try{const receipt=JSON.parse(fs.readFileSync(path.join(folder,file),'utf8')) as {name?:unknown;layout?:unknown;checksums?:Record<string,string>};
      if(receipt.layout===2&&typeof receipt.name==='string'){const listed=receipt.checksums??{};result[receipt.name]=canonical(withUnlisted(listed,unlisted(path.join(root,'plugins',receipt.name),listed)));}}catch{/* An unreadable receipt differs from anything. */result[file]='unreadable';}
  }
  return result;
}

/** True when a snapshot's plugins differ from those installed in a config root: a plugin added, removed,
 *  reinstalled with any file changed (receipts compare by checksum, so no version bump is needed), or with files added
 *  in place since, or a different default_plugin, which decides what a bare name resolves to. */
export function differsFromInstalled(snapshot:string,configRoot:string):boolean{
  const preferred=(root:string)=>{try{return loadHostSettings(root).default_plugin;}catch{return 'unreadable';}};
  return canonical(receipts(snapshot))!==canonical(receipts(configRoot))||preferred(snapshot)!==preferred(configRoot);
}
