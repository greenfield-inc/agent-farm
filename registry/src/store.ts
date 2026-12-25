import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {googleFetch} from './google.js';

export interface FileStore{
 /** Keeps what is already there unless replace is set: profile files are named by their contents, so they never change. */
 put(name:string,bytes:Buffer,options?:{replace?:boolean}):Promise<void>;
 get(name:string):Promise<Buffer|undefined>;
 /** Deletes everything stored under a folder. */
 removeFolder(name:string):Promise<void>;
}

export const profileFile=(fingerprint:string)=>`profiles/${fingerprint.replace(':','-')}.json`;

export function localStore(root:string):FileStore{
 return {
  async put(name,bytes,{replace=false}={}){
   const target=path.join(root,name),temporary=`${target}.${randomUUID()}`;await fs.mkdir(path.dirname(target),{recursive:true});
   try{
    await fs.writeFile(temporary,bytes);
    if(replace)await fs.rename(temporary,target);
    else await fs.link(temporary,target).catch(error=>{if(error.code!=='EEXIST')throw error;});
   }finally{await fs.rm(temporary,{force:true});}
  },
  get:name=>fs.readFile(path.join(root,name)).catch(error=>{if(error.code==='ENOENT')return undefined;throw error;}),
  removeFolder:name=>fs.rm(path.join(root,name),{recursive:true,force:true}),
 };
}

/** Each request is given up after `wait` milliseconds, its answer's contents included. */
export function cloudStore(bucket:string,send:typeof googleFetch=googleFetch,wait=15_000):FileStore{
 const request:typeof googleFetch=(url,init)=>send(url,{...init,signal:AbortSignal.timeout(wait)}),base='https://storage.googleapis.com';
 return {
  async removeFolder(name){
   // Always the first page: what it listed is gone by the next round.
   for(;;){
    const answer=await request(`${base}/storage/v1/b/${bucket}/o?${new URLSearchParams({prefix:`${name}/`,maxResults:'100',fields:'items(name),nextPageToken'})}`);
    if(!answer.ok)throw new Error(`Cloud Storage answered ${answer.status} to a list`);
    const {items=[],nextPageToken}=await answer.json() as {items?:Array<{name:string}>;nextPageToken?:string};
    await Promise.all(items.map(async item=>{
     const answer=await request(`${base}/storage/v1/b/${bucket}/o/${encodeURIComponent(item.name)}`,{method:'DELETE'});
     if(!answer.ok&&answer.status!==404)throw new Error(`Cloud Storage answered ${answer.status} to a delete`);
    }));
    if(!nextPageToken)return;
   }
  },
  async put(name,bytes,{replace=false}={}){
   // Generation 0 means "only if nothing has this name"; 412 is Google saying something does.
   const answer=await request(`${base}/upload/storage/v1/b/${bucket}/o?uploadType=media&name=${encodeURIComponent(name)}${replace?'':'&ifGenerationMatch=0'}`,{method:'POST',headers:{'content-type':'application/json'},body:new Uint8Array(bytes)});
   if(!answer.ok&&!(answer.status===412&&!replace))throw new Error(`Cloud Storage answered ${answer.status} to a write`);
  },
  async get(name){
   const answer=await request(`${base}/storage/v1/b/${bucket}/o/${encodeURIComponent(name)}?alt=media`);
   if(answer.status===404)return undefined;
   if(!answer.ok)throw new Error(`Cloud Storage answered ${answer.status} to a read`);
   return Buffer.from(await answer.arrayBuffer());
  },
 };
}

/** gs://bucket, or a folder on this computer. */
export const openStore=(address:string)=>address.startsWith('gs://')?cloudStore(address.slice(5)):localStore(path.resolve(address));
