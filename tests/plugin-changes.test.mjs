import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {offReceipt,readReceipt,receiptPath,replacePlugin,withInstallLock} from '../dist/plugins.js';

/** Runs work until its nth change to the disk, and then acts as if the process had ended there: nothing after it happens. */
function stoppedAt(count,work){
 const names=['mkdirSync','writeFileSync','renameSync','rmSync','rmdirSync','unlinkSync','cpSync'],real=Object.fromEntries(names.map(name=>[name,fs[name]]));let left=count;
 for(const name of names)fs[name]=(...args)=>{
  if(left--!==0){if(left<0)throw new Error('ended');return real[name](...args);}
  // These two take many steps, so they can end part way.
  if(name==='rmSync'&&fs.statSync(args[0],{throwIfNoEntry:false})?.isDirectory())real.rmSync(path.join(args[0],fs.readdirSync(args[0])[0]??'none'),{recursive:true,force:true});
  if(name==='cpSync')real.mkdirSync(args[1]);
  throw new Error('ended');
 };
 try{work();return true;}catch(error){if(error.message!=='ended')throw error;return false;}finally{Object.assign(fs,real);}
}

test('a change stopped at any step, and a repair stopped at any step, leave the old version or the new one whole',t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-stopped-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const receipt=version=>({name:'night-shift',version,layout:2,checksums:{},gallery:{registry:'r',profile:'@night-owls/night-shift',fingerprint:version,follows:true}});
 const write=version=>folder=>{for(const file of ['a','b'])fs.writeFileSync(path.join(folder,file),version);};
 const gone=root=>{const owner=path.join(root,'.plugins/install.lock/owner');if(fs.existsSync(owner))fs.writeFileSync(owner,'999999999');else if(fs.existsSync(path.dirname(owner)))fs.utimesSync(path.dirname(owner),0,0);const turn=path.join(root,'.plugins/install.lock.removing');if(fs.existsSync(turn))fs.utimesSync(turn,0,0);};
 const change=(root,version)=>withInstallLock(root,()=>replacePlugin(root,receipt(version),write(version)),1000);
 const seen=new Set();let cases=0;
 for(const had of ['installed','off',undefined])for(let step=0,finished=false;!finished;step++)for(let repair=0,repaired=false;!repaired;repair++){
  const root=path.join(base,String(cases++));fs.mkdirSync(root);if(had)change(root,'1');if(had==='off')fs.renameSync(receiptPath(root,'night-shift'),offReceipt(root,'night-shift'));
  finished=stoppedAt(step,()=>change(root,'2'));gone(root);repaired=stoppedAt(repair,()=>withInstallLock(root,()=>{},1000));gone(root);withInstallLock(root,()=>{},1000);
  const installed=readReceipt(receiptPath(root,'night-shift'))?.version,off=readReceipt(offReceipt(root,'night-shift'))?.version,folder=path.join(root,'plugins/night-shift'),text=['a','b'].map(file=>fs.existsSync(path.join(folder,file))?fs.readFileSync(path.join(folder,file),'utf8'):'-').join('');
  const result=`${had}: ${installed??'-'} ${off??'-'} ${text}`;seen.add(result);
  assert.ok(['installed: 1 - 11','installed: 2 - 22','off: - 1 11','off: 2 - 22','undefined: - - --','undefined: 2 - 22'].includes(result),`${result}, stopped at ${step}, repair at ${repair}`);
  assert.deepEqual(fs.readdirSync(path.join(root,'.plugins')).filter(name=>/changing|lock$/.test(name)),[]);
 }
assert.equal(seen.size,6);assert.ok(cases>50);
});

test('a lock left by a process that ended is taken over; a held one is waited for',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-lock-')),lock=path.join(root,'.plugins/install.lock');t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.mkdirSync(lock,{recursive:true});assert.throws(()=>withInstallLock(root,()=>1),/Another plugin install is active/);
 fs.writeFileSync(path.join(lock,'owner'),String(process.ppid));assert.throws(()=>withInstallLock(root,()=>1,100),/Another plugin install is active/);
 fs.writeFileSync(path.join(lock,'owner'),'999999999');assert.equal(withInstallLock(root,()=>1),1);assert.ok(!fs.existsSync(lock));
});
