import {createPublicKey,verify} from 'node:crypto';

/** The list of pulled versions. A signed list is {schema, key, payload, signature}: payload is the exact JSON text the
 *  signature covers (P-256, SHA-256, DER), so nobody has to rebuild those bytes to check it. */
export interface PulledVersion{profile:string;version:string;fingerprint:string;reason:string;pulled_at:string}
export interface PulledList{type:'agent-farm-pulled-versions';sequence:number;issued_at:string;pulled:PulledVersion[]}
export interface SignedList{schema:1;key:string;payload:string;signature:string}
export const listFile='pulled.json';

// Parser errors can quote arbitrary bytes from the response, including terminal controls.
export function registryJson(text:string,route:string):unknown{
 try{return JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw new Error(`The registry sent invalid JSON for /v1/${route}`);}
}

const mapping=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function pulledVersion(value:unknown):value is PulledVersion{
 return mapping(value)&&['profile','version','fingerprint','reason','pulled_at'].every(field=>typeof value[field]==='string');
}

/** Returns the list only when this key signed it and it is not older than one already seen. */
export function readList(text:string,publicKey:string,lastSequence=0):PulledList{
 const signed=registryJson(text,'pulled');
 if(!mapping(signed)||signed.schema!==1||typeof signed.key!=='string'||typeof signed.payload!=='string'||typeof signed.signature!=='string'||!verify('sha256',Buffer.from(signed.payload),createPublicKey(publicKey),Buffer.from(signed.signature,'base64')))throw new Error('The list of pulled versions is not signed by the registry');
 const list=registryJson(signed.payload,'pulled');
 if(!mapping(list)||list.type!=='agent-farm-pulled-versions'||typeof list.sequence!=='number'||!Number.isSafeInteger(list.sequence)||list.sequence<0||
    typeof list.issued_at!=='string'||!Number.isFinite(Date.parse(list.issued_at))||!Array.isArray(list.pulled)||!list.pulled.every(pulledVersion))throw new Error('This is not a list of pulled versions');
 if(list.sequence<lastSequence)throw new Error(`The list of pulled versions is older than one already seen (${list.sequence}, seen ${lastSequence})`);
 return {type:list.type,sequence:list.sequence,issued_at:list.issued_at,pulled:list.pulled};
}
