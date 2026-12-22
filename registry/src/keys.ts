import {createHash,createPrivateKey,createPublicKey,sign} from 'node:crypto';
import fs from 'node:fs';
import {deployed,googleFetch} from './google.js';

/** A P-256 key that signs SHA-256 digests. */
export interface SigningKey{id:string;publicKey():Promise<string>;sign(payload:Buffer):Promise<Buffer>}

/** A key file, for tests and local runs only. */
export function localTestKey(file:string):SigningKey{
 if(deployed())throw new Error('A local test key can\'t sign in a deployed job');
 const key=createPrivateKey(fs.readFileSync(file));
 return {id:'local-test',publicKey:async()=>createPublicKey(key).export({type:'spki',format:'pem'}).toString(),sign:async payload=>sign('sha256',payload,key)};
}

/** A key in Google's key service (EC_SIGN_P256_SHA256), named projects/…/cryptoKeyVersions/N. The private key never leaves it. */
export function googleKey(name:string,request:typeof googleFetch=googleFetch):SigningKey{
 const call=async(route:string,init?:RequestInit)=>{
  const answer=await request(`https://cloudkms.googleapis.com/v1/${name}${route}`,init);if(!answer.ok)throw new Error(`Google's key service answered ${answer.status}`);
  return await answer.json() as Record<string,string>;
 };
 return {
  id:name,
  publicKey:async()=>(await call('/publicKey')).pem!,
  sign:async payload=>Buffer.from((await call(':asymmetricSign',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({digest:{sha256:createHash('sha256').update(payload).digest('base64')}})})).signature!,'base64'),
 };
}

export const openKey=(address:string)=>address.startsWith('projects/')?googleKey(address):localTestKey(address);
