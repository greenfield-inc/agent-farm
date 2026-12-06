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
const saved=path.join(root,'.agent-farm/generated/bundled-plugin-manifests.json');
const escape='AGENT_FARM_PACK_UNSTAMPED';
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();

// The journal (`saved`) holds each stamped manifest's original and stamped text. It is also the pack's lock: stamp
// creates it exclusively before changing anything and refuses while one exists, so a second pack can't start (and
// its postpack can't restore) while the first is still archiving. Restore removes it.
const journal=()=>JSON.parse(fs.readFileSync(saved,'utf8'));
const record=entries=>fs.writeFileSync(saved,JSON.stringify(entries,null,2));
// Line endings don't count: git on Windows checks a manifest out with CRLF.
const same=(a,b)=>a!==undefined&&b!==undefined&&a.replace(/\r\n/g,'\n')===b.replace(/\r\n/g,'\n');
const current=relative=>fs.existsSync(path.join(root,relative))?fs.readFileSync(path.join(root,relative),'utf8'):undefined;

// Puts back each manifest that still holds what the stamp wrote, and forgets one already back to its original. One
// changed since the stamp is never overwritten: it stays in the journal, and restore stops and names it.
function restore(){
 if(!fs.existsSync(saved))return;
 const kept={};
 for(const [relative,entry] of Object.entries(journal())){
  if(same(current(relative),entry.stamped))fs.writeFileSync(path.join(root,relative),entry.original);
  else if(!same(current(relative),entry.original))kept[relative]=entry;
 }
 const conflicts=Object.keys(kept);
 if(!conflicts.length){fs.rmSync(saved);return;}
 record(kept);
 throw new Error(`${conflicts.join(', ')} changed since a pack stamped it, so restore kept your edit; every other manifest is restored. Check it (git diff ${conflicts.join(' ')}); once it holds what you want, delete ${path.relative(root,saved)} and pack again.`);
}

async function stamp(){
 fs.mkdirSync(path.dirname(saved),{recursive:true});
 try{fs.writeFileSync(saved,'{}',{flag:'wx'});}
 catch(error){
  if(error.code!=='EEXIST')throw error;
  throw new Error(`Another pack of this checkout is running, or one stopped before postpack (${path.relative(root,saved)} exists). Wait for it; if none is running, run node scripts/pack-bundled-plugins.mjs restore and pack again.`);
 }
 const refuse=reason=>{
  fs.rmSync(saved);
  if(process.env[escape]==='1'){console.warn(`Packing the bundled plugins without source: ${reason}`);process.exit(0);}
  throw new Error(`${reason}. The bundled plugins are published with the commit they come from, so pack from a clean checkout, or set ${escape}=1 for a local package that is never published.`);
 };
 let dirty;
 try{dirty=git('status','--porcelain','--untracked-files=all','--ignored','--','plugins');}catch{refuse(`${root} is not a git checkout`);}
 if(dirty)refuse(`plugins/ differs from HEAD:\n${dirty}`);
 const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-bundled-')),originals={};
 try{
  const {packPlugin}=await import(new URL('../dist/plugins.js',import.meta.url));
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
  const repository=(manifest.repository?.url??manifest.repository).replace(/^git\+/,'');
  for(const name of fs.readdirSync(path.join(root,'plugins')).sort()){
   const relative=`plugins/${name}/plugin.yaml`;
   if(!fs.existsSync(path.join(root,relative)))continue;
   const {info,warnings}=packPlugin(root,path.join(scratch,name),{path:`plugins/${name}`,repository});
   if(warnings.length)throw new Error(warnings.join('\n'));// The dirty check above should make this unreachable.
   originals[relative]={original:fs.readFileSync(path.join(root,relative),'utf8'),stamped:fs.readFileSync(path.join(scratch,name,'plugin.yaml'),'utf8')};
   record(originals);
   fs.writeFileSync(path.join(root,relative),originals[relative].stamped);
   console.log(`Stamped ${relative}: ${info.source.repository} ${info.source.commit} ${info.source.path}`);
  }
 }catch(error){restore();throw error;}
 finally{fs.rmSync(scratch,{recursive:true,force:true});}
}

const command=process.argv[2];
if(command==='stamp')await stamp();
else if(command==='restore')restore();
else{console.error('Use: node scripts/pack-bundled-plugins.mjs stamp|restore');process.exit(2);}
