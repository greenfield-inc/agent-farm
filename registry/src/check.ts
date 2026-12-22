import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {checkPackage,storable,type CheckedPackage} from '../../src/profile-check.js';
import {decodePackage,encodePackage,fingerprint} from '../../src/profile-package.js';

export interface CheckedUpload extends CheckedPackage{notes:string;bytes:Uint8Array;fingerprint:string;files:Array<{path:string;bytes:number}>}

/** Checks an upload in a thread with its own memory and time limits, so one that is built to be slow only ends that thread. */
export async function checkUpload(body:Buffer,milliseconds=20_000):Promise<CheckedUpload>{
 // The folder is made and removed here, because a thread that is stopped can't tidy up after itself.
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'registry-upload-'));
 try{
  return await new Promise((resolve,reject)=>{
   let outcome:{checked:CheckedUpload}|{error:string}={error:'The profile could not be checked'};
   const worker=new Worker(fileURLToPath(import.meta.url),{workerData:{body,folder},resourceLimits:{maxOldGenerationSizeMb:256}});
   const timer=setTimeout(()=>{outcome={error:'The profile took too long to check'};void worker.terminate();},milliseconds);
   worker.once('message',value=>{outcome=value;});
   worker.once('error',()=>{});
   worker.once('exit',()=>{clearTimeout(timer);if('error' in outcome)reject(new Error(outcome.error));else resolve(outcome.checked);});
  });
 }finally{await fs.rm(folder,{recursive:true,force:true});}
}

if(!isMainThread){
 try{
  const {body,folder}=workerData as {body:Uint8Array;folder:string},upload=JSON.parse(Buffer.from(body).toString('utf8')) as {notes?:unknown;package?:unknown}|null;
  if(typeof upload?.notes!=='string'||!upload.notes.trim()||upload.notes.length>5000)throw new Error('Change notes are required, at most 5000 characters');
  const files=decodePackage(upload.package),bytes=encodePackage(files);
  const checked:CheckedUpload={...checkPackage(files,[],folder),notes:storable(upload.notes),bytes,fingerprint:fingerprint(bytes),files:files.map(file=>({path:file.path,bytes:file.content.length}))};
  parentPort!.postMessage({checked});
 }catch(error){parentPort!.postMessage({error:error instanceof Error?error.message:String(error)});}
}
