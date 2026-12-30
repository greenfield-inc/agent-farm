import {parentPort,workerData} from 'node:worker_threads';
import {createSnapshot,openSnapshot} from '../../dist/snapshot.js';

const {workers,root,target}=workerData;
parentPort.on('message',gate=>{
 // The last arrival releases this round. Both counters are fresh for each damaged snapshot.
 if(Atomics.add(gate,0,1)===workers-1)Atomics.notify(gate,0);
 else for(let n=Atomics.load(gate,0);n<workers;n=Atomics.load(gate,0))Atomics.wait(gate,0,n);
 let error,finished=false;
 try{
  const {path}=createSnapshot(root,target);
  Atomics.add(gate,1,1);finished=true;
  do openSnapshot(path,target);while(Atomics.load(gate,1)<workers);
 }catch(e){
  if(!finished)Atomics.add(gate,1,1);
  error=String(e);
 }
 parentPort.postMessage(error??'');
});
