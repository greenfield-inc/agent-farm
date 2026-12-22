import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {checkPackage,type CheckedPackage} from '../../src/profile-check.js';
import {decodePackage,encodePackage,fingerprint} from '../../src/profile-package.js';

export interface CheckedUpload extends CheckedPackage{notes:string;bytes:Uint8Array;fingerprint:string;files:Array<{path:string;bytes:number}>}

/** Checks an upload in a thread with its own memory and time limits, so one that is built to be slow only ends that thread. */
export function checkUpload(body:Buffer,milliseconds=20_000):Promise<CheckedUpload>{
 return new Promise((resolve,reject)=>{
  const worker=new Worker(fileURLToPath(import.meta.url),{workerData:body,resourceLimits:{maxOldGenerationSizeMb:256}});
  const timer=setTimeout(()=>{reject(new Error('The profile took too long to check'));void worker.terminate();},milliseconds);
  worker.once('message',(value:{checked:CheckedUpload}|{error:string})=>'error' in value?reject(new Error(value.error)):resolve(value.checked));
  worker.once('error',()=>reject(new Error('The profile could not be checked')));
  worker.once('exit',()=>{clearTimeout(timer);reject(new Error('The profile could not be checked'));});
 });
}

if(!isMainThread){
 try{
  const upload=JSON.parse(Buffer.from(workerData as Uint8Array).toString('utf8')) as {notes?:unknown;package?:unknown}|null;
  if(typeof upload?.notes!=='string'||!upload.notes.trim()||upload.notes.length>5000)throw new Error('Change notes are required, at most 5000 characters');
  const files=decodePackage(upload.package),bytes=encodePackage(files);
  const checked:CheckedUpload={...checkPackage(files),notes:upload.notes,bytes,fingerprint:fingerprint(bytes),files:files.map(file=>({path:file.path,bytes:file.content.length}))};
  parentPort!.postMessage({checked});
 }catch(error){parentPort!.postMessage({error:error instanceof Error?error.message:String(error)});}
}
