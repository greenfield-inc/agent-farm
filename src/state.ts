import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

/** Publish a nonempty lock directory atomically. A waiter removes only a dead owner's
 * unique marker. A late rmdir cannot remove the next owner's nonempty lock. */
export function takeLock(candidate:string,lock:string):boolean{
  try{fs.renameSync(candidate,lock);return true;}catch(error){
    if(!['ENOTEMPTY','EEXIST','EPERM','EACCES','EBUSY'].includes((error as NodeJS.ErrnoException).code!))throw error;
  }
  try{
    if(!fs.lstatSync(lock).isDirectory())return false;
    const [marker]=fs.readdirSync(lock);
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
  const claim=fs.mkdtempSync(path.join(path.dirname(lock),'.claim-')),marker=process.pid+'-'+randomUUID();
  try{
    fs.mkdirSync(path.join(claim,marker));
    const pause=new Int32Array(new SharedArrayBuffer(4)),deadline=Date.now()+5000;
    while(!takeLock(claim,lock)){
      if(Date.now()>=deadline)throw new Error('Another operation holds '+lock);
      Atomics.wait(pause,0,0,25);
    }
    try{return action();}finally{
      fs.rmdirSync(path.join(lock,marker));
      try{fs.rmdirSync(lock);}catch{/* A waiter already replaced the empty directory. */}
    }
  }finally{fs.rmSync(claim,{recursive:true,force:true,maxRetries:3});}
}

export function writeWhole(file:string,text:string){
  const temp=file.replace(/\.json$/,'')+'.'+process.pid+'.'+randomUUID()+'.tmp';
  try{
    fs.writeFileSync(temp,text,{mode:0o600,flag:'wx'});
    fs.renameSync(temp,file);
  }finally{fs.rmSync(temp,{force:true});}
}
