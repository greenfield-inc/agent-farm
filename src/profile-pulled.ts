import {createPublicKey,verify} from 'node:crypto';

/** The list of pulled versions. A signed list is {schema, key, payload, signature}: payload is the exact JSON text the
 *  signature covers (P-256, SHA-256, DER), so nobody has to rebuild those bytes to check it. */
export interface PulledVersion{profile:string;version:string;fingerprint:string;reason:string;pulled_at:string}
export interface PulledList{type:'agent-farm-pulled-versions';sequence:number;issued_at:string;pulled:PulledVersion[]}
export interface SignedList{schema:1;key:string;payload:string;signature:string}
export const listFile='pulled.json';

// Parser errors can quote arbitrary bytes from the response, including terminal controls.
export function registryJson(text:string,route:string):unknown{
 try{return JSON.parse(text);}catch{throw new Error(`The registry sent invalid JSON for /v1/${route}`);}
}

/** Returns the list only when this key signed it and it is not older than one already seen. */
export function readList(text:string,publicKey:string,lastSequence=0):PulledList{
 const signed=registryJson(text,'pulled') as SignedList;
 if(signed.schema!==1||typeof signed.payload!=='string'||typeof signed.signature!=='string'||!verify('sha256',Buffer.from(signed.payload),createPublicKey(publicKey),Buffer.from(signed.signature,'base64')))throw new Error('The list of pulled versions is not signed by the registry');
 const list=registryJson(signed.payload,'pulled') as PulledList;
 if(list.type!=='agent-farm-pulled-versions')throw new Error('This is not a list of pulled versions');
 if(list.sequence<lastSequence)throw new Error(`The list of pulled versions is older than one already seen (${list.sequence}, seen ${lastSequence})`);
 return list;
}
