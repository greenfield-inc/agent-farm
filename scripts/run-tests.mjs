import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {run} from 'node:test';
import {spec,tap} from 'node:test/reporters';

const files=process.argv.slice(2);
if(files[0]==='--')files.shift();
if(!files.length){
 // Start the long suites first so a small CI runner can overlap them with short ones.
 const long=new Set(['machine-security.test.mjs','subagents.test.mjs','runtime.test.mjs']);
 const all=fs.readdirSync('tests').filter(name=>name.endsWith('.test.mjs'));
 all.sort((a,b)=>Number(long.has(b))-Number(long.has(a)));
 for(const name of all)files.push(path.join('tests',name));
}
if(!files.length)throw new Error('No test files found in tests/');

// Change HOME only for the tests. The package manager needs its usual store during the build.
const home=fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-tests-'));
try{
 process.env.HOME=process.env.USERPROFILE=home;
 process.env.AGENT_FARM_CONFIG_ROOT=path.join(home,'.config','agent-farm');
 if(process.platform==='win32'){
  // PowerShell's MyDocuments lookup returns an empty path if the folder is absent.
  fs.mkdirSync(path.join(home,'Documents'));
  process.env.PSModuleAnalysisCachePath=path.join(home,'ModuleAnalysisCache');
 }
 // Each file can spawn more CLI and harness processes.
 const concurrency=Math.min(8,Math.max(1,os.availableParallelism()-1));
 const tests=run({files:files.map(file=>path.resolve(file)),concurrency,execArgv:['--import','./tests/clean-env.mjs']});
 tests.on('test:fail',()=>{process.exitCode=1;});
 await pipeline(tests,process.stdout.isTTY?spec():tap,process.stdout);
}finally{
 fs.rmSync(home,{recursive:true,force:true,maxRetries:3});
}
