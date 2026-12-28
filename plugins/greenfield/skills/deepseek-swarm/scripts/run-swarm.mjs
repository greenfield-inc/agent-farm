import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

export function classifyTrack({model}){
  if(typeof model==='string' && /^(boundless|coral)(\/[\w][\w.-]*)+$/.test(model)){
    return model.startsWith('boundless/')
      ? {provider:'boundless',project:'boundless',secret:'BOUNDLESS_API_KEY'}
      : {provider:'coral',project:'coral-bricks',secret:'CORAL_BRICKS_API_KEY'};
  }
  throw new Error('Expected a boundless/ or coral/ model');
}

export function validateIds(tracks){
  if(!Array.isArray(tracks) || !tracks.length)throw new Error('Expected a nonempty tracks array');
  const ids=new Set();
  for(const track of tracks){
    const id=track?.id;
    if(typeof id!=='string' || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id) || /^(con|nul|prn|aux|com\d|lpt\d)$/.test(id))
      throw new Error('Invalid track id');
    if(ids.has(id))throw new Error('Duplicate track id: '+id);
    ids.add(id);
  }
}

export function validateManifest(tracks){
  validateIds(tracks);
  for(const track of tracks){
    for(const key of ['lens','prompt']){
      if(typeof track[key]!=='string' || !track[key].trim() || track[key].includes('\0'))throw new Error(track.id+' needs '+key);
    }
    classifyTrack(track);
  }
}

export function createPool(limit){
  if(!Number.isInteger(limit) || limit<1)throw new Error('Expected a positive pool size');
  const waiting=[];
  let slots=limit;
  return async task=>{
    if(slots)slots--;
    else await new Promise(resolve=>waiting.push(resolve));
    try{return await task();}
    finally{
      if(waiting.length)waiting.shift()();
      else slots++;
    }
  };
}

export function detectShallowOutput(text,durationSec,minSeconds=90){
  const citations=text.match(/https?:\/\/[^\s<>"'()[\]]+|\b[\w./-]+\.\w+:\d+\b/gi)??[];
  const citationCount=new Set(citations).size;
  return {citationCount,shallowWarning:durationSec<minSeconds || citationCount===0};
}

// Launch the program inside a Windows shim directly so the
// prompt never crosses cmd.exe, even when it contains quotes or newlines.
function command(name){
  if(/\.[cm]?js$/i.test(name))return [process.execPath,path.resolve(name)];
  if(process.platform!=='win32')return [name];
  const candidates=path.extname(name)?[name]:[name+'.exe',name+'.cmd'];
  const dirs=path.dirname(name)==='.' && !name.includes('/') && !name.includes('\\')
    ? process.env.PATH.split(';').filter(Boolean):[''];
  const file=dirs.flatMap(dir=>candidates.map(candidate=>path.resolve(dir,candidate))).find(f=>fs.existsSync(f));
  if(!file)throw new Error('Command not found: '+name);
  if(/\.exe$/i.test(file))return [file];
  const shim=fs.readFileSync(file,'utf8');
  const npm=shim.match(/"%~?dp0%?\\([^"]+\.[cm]?js)"\s+%\*/i);
  if(npm)return [process.execPath,path.resolve(path.dirname(file),npm[1])];
  const entry=shim.match(/^"([^"]+\.exe)" "([^"]+\.c?js)" %\*/im);
  if(!entry || !path.isAbsolute(entry[1]) || !path.isAbsolute(entry[2]))
    throw new Error('Expected an executable, Node script or absolute Windows launcher: '+name);
  return [entry[1],entry[2]];
}

async function launch(track,runner,report,log){
  const {project,secret}=classifyTrack(track);
  const argv=runner?command(runner):[
    ...command(process.env.SWARM_SECRETS_CLI),'secrets','exec','--project',project,'--only',secret,'--',...command('agent-farm')
  ];
  const [file,...args]=argv;
  const message='Read-only harvest. Return the snapshot, verified receipts, coverage and separate exclusion ledger as Markdown on stdout for the lead to save. Include queries and source locations.\n'+track.prompt;
  args.push('run','greenfield/prior-art-harvester','--exec','--isolated-db','--read-only-permissions',
    '--idle-timeout','360','--no-workspace','--directory',process.cwd(),'--model',track.model,'--message='+message);
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(BOUNDLESS|CORAL_BRICKS)_API_KEY$/i.test(name)));
  if(process.platform==='win32' && !runner)env.ELECTRON_RUN_AS_NODE='1';
  const stdout=fs.openSync(report,'w');
  try{
    const stderr=fs.openSync(log,'w');
    try{
      return await new Promise((resolve,reject)=>{
        spawn(file,args,{env,windowsHide:true,stdio:['ignore',stdout,stderr]})
          .once('error',reject).once('close',resolve);
      });
    }finally{fs.closeSync(stderr);}
  }finally{fs.closeSync(stdout);}
}

function workerText(stream,log){
  const chunks=[];
  let failed=false;
  for(const line of stream.split('\n')){
    if(!line.trim())continue;
    let event;
    try{event=JSON.parse(line);}
    catch{failed=true;fs.appendFileSync(log,line+'\n');continue;}
    if(event?.type==='error'){
      failed=true;
      fs.appendFileSync(log,line+'\n');
    }
    if(event?.type==='text' && typeof event.part?.text==='string')chunks.push(event.part.text);
  }
  return {text:chunks.join(''),failed};
}

export async function runSwarm({tracks,out,maxBoundless=4,maxCoral=1,minSeconds=90,dryRun=false,runner}){
  validateManifest(tracks);
  if(!out || maxBoundless>4 || maxCoral>1 || !Number.isFinite(minSeconds) || minSeconds<0)
    throw new Error('Supply an output directory, up to 4 Boundless and 1 Coral slots and a nonnegative threshold');
  const pools={boundless:createPool(maxBoundless),coral:createPool(maxCoral)};
  const ordered=tracks.toSorted((a,b)=>a.id<b.id?-1:1);
  if(dryRun){
    const next={boundless:0,coral:0};
    const waves=[];
    for(const {id,model} of ordered){
      const {provider}=classifyTrack({model});
      const wave=Math.floor(next[provider]++/(provider==='boundless'?maxBoundless:maxCoral));
      (waves[wave]??=[]).push({id,provider,model});
    }
    return {waves};
  }

  if(!runner && !process.env.SWARM_SECRETS_CLI)throw new Error('Set SWARM_SECRETS_CLI to the host secrets CLI or supply --runner');
  fs.mkdirSync(out,{recursive:true,mode:0o700});
  const workers=path.join(out,'workers');
  fs.mkdirSync(workers,{mode:0o700});
  const results=await Promise.allSettled(ordered.map(track=>{
    const {id,lens,model}=track;
    const {provider}=classifyTrack(track);
    return pools[provider](async()=>{
      const report=path.join(workers,id+'.md'),log=path.join(workers,id+'.log');
      const start=performance.now();
      let exitCode=null,text='',failed=false;
      try{
        if(typeof runner==='function'){
          const result=await runner(track);
          text=result.stdout;
          fs.writeFileSync(log,result.stderr??'');
          exitCode=result.exitCode??0;
        }else{
          exitCode=await launch(track,runner,report,log);
          const raw=fs.readFileSync(report,'utf8');
          if(runner)text=raw;
          else ({text,failed}=workerText(raw,log));
        }
      }catch(error){
        fs.appendFileSync(log,error.message+'\n');
        exitCode=null;
      }
      fs.writeFileSync(report,text);
      const durationSec=(performance.now()-start)/1000;
      return {id,lens,model,provider,exitCode,durationSec,status:exitCode===0 && !failed && text.trim()?'ok':'failed',
        ...detectShallowOutput(text,durationSec,minSeconds)};
    });
  }));
  const manifest={tracks:results.map(result=>{
    if(result.status==='rejected')throw result.reason; // Storage failure after the queue drained.
    return result.value;
  })};
  fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
  return manifest;
}

if(process.argv[1] && import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
  const string={type:'string'};
  const {values}=parseArgs({options:{tracks:string,out:string,'max-boundless':string,'max-coral':string,
    'min-seconds':string,'dry-run':{type:'boolean'},runner:string}});
  if(!values.tracks || !values.out)throw new Error('Usage: run-swarm.mjs --tracks tracks.json --out <new directory>');
  const result=await runSwarm({tracks:JSON.parse(fs.readFileSync(values.tracks,'utf8')),out:values.out,
    maxBoundless:Number(values['max-boundless']??4),maxCoral:Number(values['max-coral']??1),
    minSeconds:Number(values['min-seconds']??90),dryRun:values['dry-run'],runner:values.runner});
  console.log(JSON.stringify(result,null,2));
  if(result.tracks?.some(track=>track.status==='failed'))process.exitCode=1;
}
