import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Incremental tsc rechecks imported types, but assumes its previous outputs still exist.
const info='tsconfig.tsbuildinfo';
if(fs.existsSync(info)){
 for(const source of fs.readdirSync('src',{recursive:true})){
  if(!source.endsWith('.ts')||source.endsWith('.d.ts'))continue;
  const out=path.join('dist',source.slice(0,-3));
  if(fs.existsSync(out+'.js')&&fs.existsSync(out+'.d.ts'))continue;
  fs.rmSync(info,{force:true});
  break;
 }
}

const tsc=fileURLToPath(import.meta.resolve('typescript/bin/tsc'));
const result=spawnSync(process.execPath,[tsc,'--incremental'],{stdio:'inherit'});
if(result.error)throw result.error;
if(result.status!==0)process.exit(result.status??1);
fs.chmodSync('dist/cli.js',0o755);
