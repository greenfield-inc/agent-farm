// Publishes the bundled plugins packed: `stamp` (prepack) rewrites each plugins/<name>/plugin.yaml in place with
// checksums and source {repository, commit, path}, as `agent-farm plugin pack` writes them, so an install from the
// npm package records which commit of this repository it came from. `restore` (postpack) puts the original
// manifests back. Run it after `pnpm build`: it uses dist/plugins.js.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const generated=path.join(root,'.agent-farm/generated');
// The lock: stamp creates it exclusively and holds it through the archive on every path (the unstamped override
// too); only restore (postpack) removes it. So a second pack of this checkout refuses at prepack, and never reaches a
// postpack that could restore the first pack's stamps.
const lock=path.join(generated,'bundled-pack.lock');
// The journal: each stamped manifest's original and stamped text, replaced atomically before each manifest write.
const saved=path.join(generated,'bundled-plugin-manifests.json');
const escape='AGENT_FARM_PACK_UNSTAMPED';
const show=file=>path.relative(root,file).split(path.sep).join('/');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
/** Write by rename, so an interrupted write leaves the old or the new file, never half of one. */
const replace=(file,text)=>{fs.writeFileSync(file+'.tmp',text);fs.renameSync(file+'.tmp',file);};
const record=entries=>replace(saved,JSON.stringify(entries,null,2));
// Line endings don't count: git on Windows checks a manifest out with CRLF.
const same=(a,b)=>a!==undefined&&b!==undefined&&a.replace(/\r\n/g,'\n')===b.replace(/\r\n/g,'\n');
const current=relative=>fs.existsSync(path.join(root,relative))?fs.readFileSync(path.join(root,relative),'utf8'):undefined;

// Puts back each manifest that still holds what the stamp wrote, and forgets one already back to its original. One
// changed since the stamp is never overwritten: it stays in the journal, and restore names it. Releases the lock.
function restore(){
 const kept={};
 if(fs.existsSync(saved)){
  for(const [relative,entry] of Object.entries(JSON.parse(fs.readFileSync(saved,'utf8')))){
   if(same(current(relative),entry.stamped))replace(path.join(root,relative),entry.original);
   else if(!same(current(relative),entry.original))kept[relative]=entry;
  }
  if(Object.keys(kept).length)record(kept);else fs.rmSync(saved);
 }
 fs.rmSync(lock,{force:true});
 const conflicts=Object.keys(kept);
 if(conflicts.length)throw new Error(`${conflicts.join(', ')} changed since a pack stamped it, so restore kept your edit; every other manifest is restored. Before packing again: compare it with HEAD (git diff ${conflicts.join(' ')}), remove any source and checksums lines the stamp added, commit the edit you want or revert it, then delete ${show(saved)}.`);
}

async function stamp(){
 fs.mkdirSync(generated,{recursive:true});
 try{fs.writeFileSync(lock,String(process.pid),{flag:'wx'});}
 catch(error){
  if(error.code!=='EEXIST')throw error;
  throw new Error(`Another pack of this checkout is running, or one stopped before postpack (${show(lock)} exists). Wait for it; if none is running, run node scripts/pack-bundled-plugins.mjs restore and pack again.`);
 }
 if(fs.existsSync(saved)){fs.rmSync(lock);throw new Error(`An earlier restore kept an edited manifest (${show(saved)} names it). Reconcile it as that restore said, then delete ${show(saved)} and pack again.`);}
 let scratch;
 try{
  let dirty,reason;
  try{dirty=git('status','--porcelain','--untracked-files=all','--ignored','--','plugins');}catch{reason=`${root} is not a git checkout`;}
  if(dirty)reason=`plugins/ differs from HEAD:\n${dirty}`;
  if(reason){
   // The override packs unstamped but keeps the lock: this pack's postpack releases it.
   if(process.env[escape]==='1'){console.warn(`Packing the bundled plugins without source: ${reason}`);return;}
   throw new Error(`${reason}. The bundled plugins are published with the commit they come from, so pack from a clean checkout, or set ${escape}=1 for a local package that is never published.`);
  }
  scratch=fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-bundled-'));
  const {packPlugin}=await import(new URL('../dist/plugins.js',import.meta.url));
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
  const repository=(manifest.repository?.url??manifest.repository).replace(/^git\+/,'');
  const originals={};
  for(const name of fs.readdirSync(path.join(root,'plugins')).sort()){
   const relative=`plugins/${name}/plugin.yaml`;
   if(!fs.existsSync(path.join(root,relative)))continue;
   const {info,warnings}=packPlugin(root,path.join(scratch,name),{path:`plugins/${name}`,repository});
   if(warnings.length)throw new Error(warnings.join('\n'));// The dirty check above should make this unreachable.
   originals[relative]={original:fs.readFileSync(path.join(root,relative),'utf8'),stamped:fs.readFileSync(path.join(scratch,name,'plugin.yaml'),'utf8')};
   record(originals);
   replace(path.join(root,relative),originals[relative].stamped);
   console.log(`Stamped ${relative}: ${info.source.repository} ${info.source.commit} ${info.source.path}`);
  }
 }catch(error){restore();throw error;}
 finally{if(scratch)fs.rmSync(scratch,{recursive:true,force:true});}
}

const command=process.argv[2];
if(command==='stamp')await stamp();
else if(command==='restore')restore();
else{console.error('Use: node scripts/pack-bundled-plugins.mjs stamp|restore');process.exit(2);}
