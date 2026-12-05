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

function restore(){
 if(!fs.existsSync(saved))return;
 for(const [relative,text] of Object.entries(JSON.parse(fs.readFileSync(saved,'utf8'))))fs.writeFileSync(path.join(root,relative),text);
 fs.rmSync(saved);
}

async function stamp(){
 restore();// A pack that failed before postpack left its stamps; start from the committed manifests.
 const refuse=reason=>{
  if(process.env[escape]==='1'){console.warn(`Packing the bundled plugins without source: ${reason}`);process.exit(0);}
  throw new Error(`${reason}. The bundled plugins are published with the commit they come from, so pack from a clean checkout, or set ${escape}=1 for a local package that is never published.`);
 };
 let dirty;
 try{dirty=git('status','--porcelain','--untracked-files=all','--','plugins');}catch{refuse(`${root} is not a git checkout`);}
 if(dirty)refuse(`plugins/ differs from HEAD:\n${dirty}`);
 const {packPlugin}=await import(new URL('../dist/plugins.js',import.meta.url));
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
 const repository=(manifest.repository?.url??manifest.repository).replace(/^git\+/,'');
 const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-bundled-')),originals={};
 try{
  for(const name of fs.readdirSync(path.join(root,'plugins')).sort()){
   const relative=`plugins/${name}/plugin.yaml`;
   if(!fs.existsSync(path.join(root,relative)))continue;
   const {info}=packPlugin(root,path.join(scratch,name),{path:`plugins/${name}`,repository});
   originals[relative]=fs.readFileSync(path.join(root,relative),'utf8');
   fs.mkdirSync(path.dirname(saved),{recursive:true});
   fs.writeFileSync(saved,JSON.stringify(originals,null,2));
   fs.copyFileSync(path.join(scratch,name,'plugin.yaml'),path.join(root,relative));
   console.log(`Stamped ${relative}: ${info.source.repository} ${info.source.commit} ${info.source.path}`);
  }
 }catch(error){restore();throw error;}
 finally{fs.rmSync(scratch,{recursive:true,force:true});}
}

const command=process.argv[2];
if(command==='stamp')await stamp();
else if(command==='restore')restore();
else{console.error('Use: node scripts/pack-bundled-plugins.mjs stamp|restore');process.exit(2);}
