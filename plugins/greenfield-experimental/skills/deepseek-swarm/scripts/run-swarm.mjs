import {execFileSync,spawn} from 'node:child_process';
import {hash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

export const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));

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

export function childEnv(){
  return Object.fromEntries(Object.entries(process.env).filter(([name])=>
    !/^(BOUNDLESS_API_KEY|CORAL_BRICKS_API_KEY|AGENT_FARM_SNAPSHOT|AGENT_FARM_PARENT)$/i.test(name)));
}

export function createSnapshot(agentFarm,directory){
  const [file,...args]=command(agentFarm);
  const snapshot=execFileSync(file,[...args,'snapshot','create','--directory',directory],{
    env:childEnv(),windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','inherit']
  }).trim();
  if(!path.isAbsolute(snapshot))throw new Error('Expected an absolute path from agent-farm snapshot create');
  return snapshot;
}

// Switch data directories after the secrets CLI has read its own state.
const isolatedLaunch=`
  const [data,file,...args]=process.argv.slice(1);
  process.env.XDG_DATA_HOME=data;
  if(process.platform==='win32')process.env.LOCALAPPDATA=data;
  if(args.includes('--snapshot'))process.env.HOME=process.env.USERPROFILE=data;
  const child=require('node:child_process').spawnSync(file,args,{windowsHide:true,stdio:'inherit'});
  if(child.error)throw child.error;
  process.exitCode=child.status??1;
`;

function launch(track,stdout,stderr,options){
  const {maxSteps}=options;
  const message='Read-only harvest. Aim for 2 to 5 minutes and at most '+maxSteps+' focused tool calls. '+
    'Prefer grep and targeted line ranges over whole files. Skip binary files, including images, audio, video, models and PDFs '+
    '(.png, .jpg, .jpeg, .webp, .gif, .mp4, .wav, .glb, .bin, .pdf). Read them only if the track explicitly requires visual inspection and your model supports vision. '+
    'Reserve your final turns for a complete Markdown report of at most 2,500 words on stdout. '+
    'Include the snapshot, queries, source locations, verified receipts, coverage and a separate Exclusion Ledger.\n'+track.prompt;
  return launchAgent({agent:'greenfield-experimental/swarm-reader',model:track.model,message,readOnly:true},stdout,stderr,options);
}

export async function launchAgent({agent,model,message,readOnly},stdout,stderr,
  {runner,agentFarm,targetDir,snapshot,idleTimeout,cwd}){
  const {project,secret}=classifyTrack({model});
  const argv=runner?[process.execPath]:[
    ...command(process.env.SWARM_SECRETS_CLI),'secrets','exec','--project',project,'--only',secret,'--',process.execPath
  ];
  const [file,...args]=argv;
  const env=childEnv();
  if(process.platform==='win32' && !runner)env.ELECTRON_RUN_AS_NODE='1';
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'swarm-'));
  try{
    args.push('-e',isolatedLaunch,data,...command(runner||agentFarm));
    args.push('run',agent,'--exec','--isolated-db');
    if(readOnly)args.push('--read-only-permissions');
    args.push('--idle-timeout',String(idleTimeout),'--no-workspace','--directory',targetDir,'--model',model,'--message='+message);
    if(snapshot)args.push('--snapshot',snapshot);
    // Snapshot launches also use a private home for the skill registry lock.
    if(!runner && snapshot){
      env.AGENT_FARM_NATIVE_OPENCODE_CONFIG_HOME??=path.join(env.XDG_CONFIG_HOME||path.join(os.homedir(),'.config'),'opencode');
      args.push('--config-root',path.join(os.homedir(),'.config/agent-farm'));
    }
    return await new Promise((resolve,reject)=>{
      spawn(file,args,{cwd,env,windowsHide:true,stdio:['ignore',stdout,stderr]})
        .once('error',reject).once('close',resolve);
    });
  }finally{fs.rmSync(data,{recursive:true,force:true,maxRetries:3});}
}

export function workerText(stream,log){
  const chunks=[],tools=new Set();
  let failed=false,reasoningCapHit=false;
  for(const line of stream.split('\n')){
    if(!line.trim())continue;
    let event;
    try{event=JSON.parse(line);}
    catch{
      // A banner can precede the events. A truncated event can hide a worker error.
      if(line.trimStart().startsWith('{'))failed=true;
      fs.appendFileSync(log,line+'\n');
      continue;
    }
    if(event?.type==='error'){
      failed=true;
      fs.appendFileSync(log,line+'\n');
    }
    if(event?.type==='step_finish'){
      const {reason,tokens}=event.part??{};
      if(reason==='length' && (tokens?.output??0)===0 && (tokens?.reasoning??0)>0)reasoningCapHit=true;
    }
    if(event?.type==='text' && typeof event.part?.text==='string')chunks.push(event.part.text);
    if(event?.type==='tool_use'){
      const {tool,state}=event.part??{};
      const input=state?.input;
      const detail=input?.command??input?.filePath??input?.path??input?.pattern??state?.title;
      tools.add('- '+(tool??'tool')+(typeof detail==='string'?' '+detail.replace(/\s+/g,' ').slice(0,500):''));
    }
  }
  return {text:chunks.join(''),failed,reasoningCapHit,tools:[...tools]};
}

async function runTrack(track,workers,attempts,options){
  const {id,lens,model}=track;
  const {provider}=classifyTrack(track);
  const {runner,keepTraces,minSeconds}=options;
  const base=path.join(workers,id),report=base+'.md',log=base+'.log',trace=base+'.ndjson';
  console.error('[swarm] start '+id+' ('+model+')');
  const start=performance.now();
  let exitCode=null,text='',failed=false,reasoningCapHit=false,tools=[];
  const stderr=fs.openSync(log,'w',0o600);
  try{
    const stdout=fs.openSync(runner?report:trace,'w',0o600);
    try{
      if(typeof runner==='function'){
        const result=await runner(track);
        fs.writeFileSync(stdout,result.stdout);
        fs.writeFileSync(stderr,result.stderr??'');
        exitCode=result.exitCode??0;
      }else exitCode=await launch(track,stdout,stderr,options);
    }catch(error){
      fs.writeSync(stderr,error.message+'\n');
    }finally{fs.closeSync(stdout);}
  }finally{fs.closeSync(stderr);}

  if(runner)text=fs.readFileSync(report,'utf8');
  else ({text,failed,reasoningCapHit,tools}=workerText(fs.readFileSync(trace,'utf8'),log));
  const status=exitCode===0 && !failed && !reasoningCapHit && text.trim()?'ok':'failed';
  const durationSec=(performance.now()-start)/1000;
  const record={id,lens,model,provider,attempts,exitCode,durationSec,status,...detectShallowOutput(text,durationSec,minSeconds)};
  if(!runner){
    if(reasoningCapHit)record.reasoningCapHit=true;
    if(reasoningCapHit || (!text.trim() && fs.statSync(trace).size)){
      record.partialTrace=true;
      text='# Partial trace (status: failed, exitCode: '+exitCode+(reasoningCapHit?', reasoning cap hit':'')+')\n\n'+
        (text.trim()?text+'\n\n':'')+
        (tools.length?'Recorded tool calls\n\n'+tools.join('\n'):'No tool calls recovered. See the raw trace.')+'\n';
    }
    fs.writeFileSync(report,text,{mode:0o600});
    if(status==='failed' || keepTraces)record.rawTrace='workers/'+id+'.ndjson';
    else fs.unlinkSync(trace);
  }
  console.error('[swarm] done '+id+' status='+status+' '+durationSec.toFixed(1)+'s citations='+record.citationCount+' shallow='+record.shallowWarning);
  return record;
}

export async function runSwarm({tracks,out,maxBoundless=4,maxCoral=1,minSeconds=90,dryRun=false,runner,
  directory,agentFarm=process.env.SWARM_AGENT_FARM_CLI||'agent-farm',idleTimeout=480,maxSteps=24,
  snapshot,noSnapshot=false,keepTraces=false,retryFailed=false,fallbackModel}){
  validateManifest(tracks);
  if(fallbackModel!==undefined){
    if(!retryFailed)throw new Error('--fallback-model requires --retry-failed');
    classifyTrack({model:fallbackModel});
  }
  if(!out || maxBoundless>8 || maxCoral>2 || !Number.isFinite(minSeconds) || minSeconds<0)
    throw new Error('Supply an output directory, up to 8 Boundless and 2 Coral slots and a nonnegative threshold');
  for(const [flag,value] of [['--idle-timeout',idleTimeout],['--max-steps',maxSteps]]){
    if(!Number.isSafeInteger(value) || value<1)throw new Error(flag+' requires a positive integer');
  }
  if(snapshot!==undefined && (!snapshot || noSnapshot))throw new Error('Supply --snapshot <dir> or --no-snapshot');
  const pools={boundless:createPool(maxBoundless),coral:createPool(maxCoral)};
  const file=path.join(out,'manifest.json');
  const prior=retryFailed?readJson(file):undefined;
  const targetDir=path.resolve(directory??prior?.targetDir??process.cwd());
  const ordered=tracks.toSorted((a,b)=>a.id<b.id?-1:1);
  // Detect changed assignments without copying private prompts into the manifest.
  const assignments=ordered.map(({id,lens,model,prompt})=>[id,lens,model,prompt]);
  const batchHash=hash('sha256',JSON.stringify([Boolean(runner),assignments]));
  const previous=new Map();
  if(retryFailed){
    validateIds(prior.tracks);
    for(const row of prior.tracks)previous.set(row.id,row);
    if((prior.batchHash && prior.batchHash!==batchHash) || (prior.targetDir && prior.targetDir!==targetDir) ||
       previous.size!==tracks.length || tracks.some(t=>!previous.has(t.id)))
      throw new Error('Retry requires the original tracks, runner mode and target directory');
  }
  const pending=ordered.filter(t=>previous.get(t.id)?.status!=='ok')
    .map(t=>fallbackModel?{...t,originalModel:t.model,model:fallbackModel}:t);
  if(dryRun){
    const next={boundless:0,coral:0};
    const waves=[];
    for(const {id,model} of pending){
      const {provider}=classifyTrack({model});
      const wave=Math.floor(next[provider]++/(provider==='boundless'?maxBoundless:maxCoral));
      (waves[wave]??=[]).push({id,provider,model});
    }
    return {waves};
  }

  if(!pending.length)return prior;
  if(!runner && !process.env.SWARM_SECRETS_CLI)throw new Error('Set SWARM_SECRETS_CLI to the host secrets CLI or supply --runner');
  if(!retryFailed && fs.existsSync(file))throw new Error('Manifest exists. Use --retry-failed or a fresh --out directory');
  fs.mkdirSync(out,{recursive:true,mode:0o700});
  const workers=path.join(out,'workers');
  const snapshotDir=path.resolve(out,'_snapshot');
  let createdSnapshot=false;
  try{
    if(snapshot)snapshot=path.resolve(snapshot);
    else if(!runner && !noSnapshot){
      createdSnapshot=fs.mkdirSync(snapshotDir,{recursive:true,mode:0o700})!==undefined;
      snapshot=createSnapshot(agentFarm,snapshotDir);
    }
    if(!retryFailed)fs.mkdirSync(workers,{mode:0o700});
    const options={runner,agentFarm,targetDir,snapshot,idleTimeout,maxSteps,keepTraces,minSeconds};
    const results=await Promise.allSettled(pending.map(track=>{
      const {provider}=classifyTrack(track);
      const old=previous.get(track.id);
      return pools[provider](()=>runTrack(track,workers,old?(old.attempts??1)+1:1,options));
    }));
    for(const [index,result] of results.entries()){
      if(result.status==='rejected')throw result.reason; // Storage failure after the queue drained.
      if(fallbackModel)result.value.originalModel=pending[index].originalModel;
      previous.set(result.value.id,result.value);
    }
    const manifest={targetDir,batchHash,tracks:ordered.map(t=>previous.get(t.id))};
    const temp=file+'.'+process.pid+'.tmp';
    fs.writeFileSync(temp,JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
    fs.renameSync(temp,file);
    return manifest;
  }finally{
    if(createdSnapshot)fs.rmSync(snapshotDir,{recursive:true,force:true,maxRetries:3});
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
  const string={type:'string'};
  const flag={type:'boolean'};
  const {values}=parseArgs({options:{tracks:string,out:string,'max-boundless':string,'max-coral':string,
    'min-seconds':string,'dry-run':flag,runner:string,directory:string,'agent-farm':string,snapshot:string,
    'idle-timeout':string,'max-steps':string,'no-snapshot':flag,'keep-traces':flag,'retry-failed':flag,'fallback-model':string}});
  if(!values.tracks || !values.out)throw new Error('Usage: run-swarm.mjs --tracks tracks.json --out <directory> [--retry-failed [--fallback-model <model>]]');
  const result=await runSwarm({tracks:readJson(values.tracks),out:values.out,
    maxBoundless:Number(values['max-boundless']??4),maxCoral:Number(values['max-coral']??1),
    directory:values.directory,agentFarm:values['agent-farm'],snapshot:values.snapshot,noSnapshot:values['no-snapshot'],
    idleTimeout:Number(values['idle-timeout']??480),maxSteps:Number(values['max-steps']??24),
    keepTraces:values['keep-traces'],retryFailed:values['retry-failed'],fallbackModel:values['fallback-model'],
    minSeconds:Number(values['min-seconds']??90),dryRun:values['dry-run'],runner:values.runner});
  console.log(JSON.stringify(result,null,2));
  if(result.tracks?.some(track=>track.status==='failed'))process.exitCode=1;
}
