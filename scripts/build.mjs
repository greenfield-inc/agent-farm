import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// A non-incremental build on another branch can overwrite dist without updating the
// cache. Check before a typecheck too, since it can advance the same cache timestamp.
const args=process.argv.slice(2),emit=!args.includes('--noEmit');
const info='tsconfig.tsbuildinfo';
const state=fs.statSync(info,{throwIfNoEntry:false});
if(state){
 const current=file=>{
  const output=fs.statSync(file,{throwIfNoEntry:false});
  return output?output.mtimeMs<=state.mtimeMs:!emit;
 };
 for(const source of fs.readdirSync('src',{recursive:true})){
  if(!source.endsWith('.ts')||source.endsWith('.d.ts'))continue;
  const out=path.join('dist',source.slice(0,-3));
  if(current(out+'.js')&&current(out+'.d.ts'))continue;
  fs.rmSync(info,{force:true});
  break;
 }
}

const tsc=fileURLToPath(import.meta.resolve('typescript/bin/tsc'));
const result=spawnSync(process.execPath,[tsc,'--incremental',...args],{stdio:'inherit'});
if(result.error)throw result.error;
if(result.status!==0)process.exit(result.status??1);
if(emit)fs.chmodSync('dist/cli.js',0o755);
