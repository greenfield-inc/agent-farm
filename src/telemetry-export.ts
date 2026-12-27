import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {TelemetryStore,exportLimits,uuid,type QueryOptions} from './telemetry-query.js';

type Options={bundle:string;sessionIds?:string[];launchIds?:string[];includeContent?:boolean;requireFinished?:boolean;maxBytes?:number};
function previousExport(value:any){
  if(!value||typeof value!=='object'||!('version' in value))return;
  const sessions=(ids:unknown)=>Array.isArray(ids)&&ids.length>0&&ids.length<=500&&ids.every(id=>typeof id==='string'&&uuid.test(id));
  if(value.version!==1||!sessions(value.session_ids)||
    (value.exported_session_ids!==undefined&&(!sessions(value.exported_session_ids)||!value.session_ids.every((id:string)=>value.exported_session_ids.includes(id))))||
    (value.launch_ids!==undefined&&(!Array.isArray(value.launch_ids)||!value.launch_ids.every((id:unknown)=>typeof id==='string'&&id.trim())))||
    (value.directory!==undefined&&value.directory!=='evidence/telemetry')||
    (value.complete!==undefined&&typeof value.complete!=='boolean'))throw Error('Invalid or unsupported bundle telemetry metadata');
  return value as {session_ids:string[];launch_ids?:string[]};
}
function regular(file:string){const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.size>1024*1024)throw Error('Expected a regular bundle manifest, at most 1 MiB');}
function directory(parent:string,name:string){const result=path.join(parent,name);try{fs.mkdirSync(result,{mode:0o700});}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}const s=fs.lstatSync(result);if(!s.isDirectory()||s.isSymbolicLink())throw Error('Artifact directories must not be symlinks');return result;}
function checkTarget(file:string){
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(stat&&!stat.isFile())throw Error('Artifact files must be regular files. Refusing symlinks and special files.');
}
function write(file:string,data:string|Buffer){checkTarget(file);const temp=file+'.'+randomUUID()+'.tmp';try{fs.writeFileSync(temp,data,{flag:'wx',mode:0o600});fs.renameSync(temp,file);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}}

/** Copy only explicitly associated sessions, keeping the record of what happened (TelemetryStore.exportSnapshot).
 *  Publishing remains the destination's job. */
export function exportTelemetry(storeOptions:QueryOptions,options:Options){
  const {maxBytes=exportLimits.total}=options;
  const bundle=fs.realpathSync(options.bundle);if(!fs.statSync(bundle).isDirectory())throw Error('Bundle must be a directory');
  const manifestFile=path.join(bundle,'bundle.json');regular(manifestFile);
  const lock=path.join(bundle,'.agent-farm-export.lock'),fd=fs.openSync(lock,'wx',0o600);
  try{
    const original=fs.readFileSync(manifestFile,'utf8'),manifest=JSON.parse(original);
    if(!manifest||typeof manifest!=='object'||Array.isArray(manifest))throw Error('Invalid bundle manifest');
    // A key the exporter didn't write (a path, or an object without version) is replaced, keeping every other field.
    const previous=previousExport(manifest.telemetry);
    const note=manifest.telemetry!==undefined&&!previous?'bundle.json had a telemetry key the exporter did not write; replaced it with the export record':undefined;
    const store=new TelemetryStore({...storeOptions,scope:'project'});
    const launched=(options.launchIds??[]).flatMap(id=>store.launchSessions(id));
    const ids=[...new Set<string>([...(previous?.session_ids??[]),...(options.sessionIds??[]),...launched].map(id=>id==='current'?storeOptions.currentSession??'':id))];
    const snapshots=store.exportSnapshot(ids,options.includeContent,options.requireFinished,maxBytes);
    const target=directory(directory(bundle,'evidence'),'telemetry');
    const statusFile=path.join(target,'export-status.json');
    checkTarget(statusFile);
    // A descendant may have disappeared from the store since the last export.
    // Its old files would still be published, outside this snapshot's budget.
    const exported_session_ids=snapshots.map(s=>s.id);
    for(const name of fs.readdirSync(target)){
      if(uuid.test(name)&&!exported_session_ids.includes(name))throw Error('Telemetry contains a session outside this export. Use a fresh bundle.');
    }
    // Validate every destination before replacing any telemetry files. A signal an earlier export wrote and this one
    // leaves out (traces.jsonl) is removed, so the folder matches the record; unlinking never follows a link.
    const stale:string[]=[];
    for(const s of snapshots){
      const dir=directory(target,s.id);
      for(const name of ['traces.jsonl','logs.jsonl','metrics.jsonl'])if(!(name in s.files)&&fs.lstatSync(path.join(dir,name),{throwIfNoEntry:false}))stale.push(path.join(dir,name));
      for(const name of Object.keys(s.files))checkTarget(path.join(dir,name));
    }
    if(fs.readFileSync(manifestFile,'utf8')!==original)throw Error('Bundle manifest changed during export; retry');
    const total=(pick:(s:typeof snapshots[number])=>Record<string,number>)=>{const sum:Record<string,number>=Object.create(null);for(const s of snapshots)for(const [k,n] of Object.entries(pick(s)))sum[k]=(sum[k]??0)+n;return Object.fromEntries(Object.entries(sum).sort());};
    const launch_ids=[...new Set([...(previous?.launch_ids??[]),...(options.launchIds??[])])];
    const events_over_budget=snapshots.reduce((n,s)=>n+s.events_over_budget,0);
    const oversized_log_batches=snapshots.reduce((n,s)=>n+s.oversized_log_batches,0);
    const metrics_left_out_bytes=snapshots.reduce((n,s)=>n+s.metrics_left_out_bytes,0);
    const status={
      complete:snapshots.every(s=>s.finished),truncated:events_over_budget+oversized_log_batches+metrics_left_out_bytes>0,
      max_bytes:maxBytes,session_bytes:snapshots.flatMap(s=>Object.values(s.files)).reduce((n,file)=>n+file.length,0),
      events_over_budget,oversized_log_batches,metrics_left_out_bytes
    };
    const statusJson=JSON.stringify(status)+'\n';
    if(Buffer.byteLength(statusJson)>exportLimits.status)throw Error('Export status exceeds its byte reservation');
    const telemetry={version:1,session_ids:ids,...(launch_ids.length?{launch_ids}:{}),exported_session_ids,directory:'evidence/telemetry',exported_at:new Date().toISOString(),...status,publication:'pending',
      contents:'events',events:{kept:total(s=>s.events.kept),left_out:total(s=>s.events.left_out)},shortened_fields:snapshots.reduce((n,s)=>n+s.shortened_fields,0),traces_left_out_bytes:snapshots.reduce((n,s)=>n+s.traces_left_out_bytes,0),
      delta_events_left_out:snapshots.reduce((n,s)=>n+s.delta_events_left_out,0)};
    // A failed refresh must never leave an earlier "complete" claim over mixed files.
    const pending=JSON.stringify({...manifest,telemetry:{...telemetry,complete:false}},null,2)+'\n';
    if(Buffer.byteLength(pending)>1024*1024)throw Error('Exported bundle manifest exceeds 1 MiB');
    write(manifestFile,pending);
    if(fs.existsSync(statusFile))fs.unlinkSync(statusFile);
    for(const s of snapshots){const dir=path.join(target,s.id);for(const [name,data] of Object.entries(s.files))write(path.join(dir,name),data);}
    for(const file of stale)fs.unlinkSync(file);
    if(fs.readFileSync(manifestFile,'utf8')!==pending)throw Error('Bundle manifest changed during export; retry');
    write(statusFile,statusJson);
    write(manifestFile,JSON.stringify({...manifest,telemetry},null,2)+'\n');
    return {bundle,...telemetry,...(note?{note}:{})};
  }finally{fs.closeSync(fd);fs.unlinkSync(lock);}
}
