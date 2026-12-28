import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

/** Older registries use an empty lock directory. Only publish by rename for
 * locks that have always had a marker, since POSIX rename replaces empty directories. */
export function takeLock(candidate:string|undefined,lock:string):boolean{
  try{
    if(!candidate){fs.mkdirSync(lock);return true;}
    if(!fs.existsSync(lock)){fs.renameSync(candidate,lock);return true;}
  }catch(error){
    if(!['ENOTEMPTY','EEXIST','EPERM','EACCES','EBUSY'].includes((error as NodeJS.ErrnoException).code!))throw error;
  }
  try{
    const held=fs.lstatSync(lock);
    if(!held.isDirectory())return false;
    const [marker]=fs.readdirSync(lock);
    if(!marker&&Date.now()-held.mtimeMs<60_000)return false;
    if(marker){
      const pid=/^([0-9]+)-[a-f0-9-]+$/.exec(marker)?.[1];
      if(!pid)return false;
      try{process.kill(Number(pid),0);return false;}catch(error){
        if((error as NodeJS.ErrnoException).code!=='ESRCH')return false;
      }
      fs.rmdirSync(path.join(lock,marker));
    }
    fs.rmdirSync(lock);
  }catch{/* The owner or another waiter released it. */}
  return false;
}

/** Serialize short updates. Only the owner can remove its marker. */
export function withLock<T>(lock:string,action:()=>T):T{
  const marker=path.join(lock,process.pid+'-'+randomUUID());
  const pause=new Int32Array(new SharedArrayBuffer(4)),deadline=Date.now()+5000;
  while(!takeLock(undefined,lock)){
    if(Date.now()>=deadline)throw new Error('Another operation holds '+lock);
    Atomics.wait(pause,0,0,25);
  }
  try{
    fs.mkdirSync(marker);
    try{return action();}finally{fs.rmdirSync(marker);}
  }finally{fs.rmdirSync(lock);}
}

export function writeWhole(file:string,text:string){
  const temp=file.replace(/\.json$/,'')+'.'+process.pid+'.'+randomUUID()+'.tmp';
  try{
    fs.writeFileSync(temp,text,{mode:0o600,flag:'wx'});
    fs.renameSync(temp,file);
  }finally{fs.rmSync(temp,{force:true});}
}
