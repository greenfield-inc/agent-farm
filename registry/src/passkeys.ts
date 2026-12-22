import {createHash,createPublicKey,verify,type KeyObject} from 'node:crypto';
import {Refusal} from './shared.js';

/** Checks a passkey's answers, following the Web Authentication standard. The service doesn't ask which make of device
 *  made a key (attestation), so the browser hands the key over in a form Node reads and no parser is needed here. */
export interface Answer{id:string;clientData:Buffer;authenticatorData:Buffer;signature:Buffer;publicKey:Buffer}

const refuse=(message:string):never=>{throw new Refusal(400,message);};

export function readAnswer(body:Record<string,unknown>):Answer{
 const field=(name:string)=>{const value=body[name]??'';return typeof value==='string'&&/^[\w-]*$/.test(value)?value:refuse(`${name} must be base64url text`);},bytes=(name:string)=>Buffer.from(field(name),'base64url');
 return {id:field('id'),clientData:bytes('clientDataJSON'),authenticatorData:bytes('authenticatorData'),signature:bytes('signature'),publicKey:bytes('publicKey')};
}
function clientData(answer:Answer):Record<string,unknown>{
 try{const value:unknown=JSON.parse(answer.clientData.toString('utf8'));if(value&&typeof value==='object')return value as Record<string,unknown>;}catch{}
 return refuse('This is not a passkey\'s answer');
}
export const challengeOf=(answer:Answer)=>String(clientData(answer).challenge);

/** What holds for a new passkey and for a use of one: made at this address, by a person the device recognised. */
function checkCommon(answer:Answer,type:'webauthn.create'|'webauthn.get',publicUrl:string){
 const client=clientData(answer),data=answer.authenticatorData;
 if(client.type!==type)refuse('The passkey answered a different kind of request');
 if(client.origin!==publicUrl||client.crossOrigin===true)refuse('The passkey was used at another address');
 if(data.length<37||!data.subarray(0,32).equals(createHash('sha256').update(new URL(publicUrl).hostname).digest()))refuse('The passkey belongs to another address');
 // Bit 0: someone was there. Bit 2: the device checked who, by fingerprint, face or PIN.
 if((data[32]!&0b101)!==0b101)refuse('The device did not check that it was you');
}
function readKey(bytes:Buffer):KeyObject{
 try{
  const key=createPublicKey({key:bytes,format:'der',type:'spki'}),details=key.asymmetricKeyDetails;
  if(key.asymmetricKeyType==='ec'&&details?.namedCurve==='prime256v1'||key.asymmetricKeyType==='rsa'&&(details?.modulusLength??0)>=2048)return key;
 }catch{}
 return refuse('This kind of passkey is not supported');
}
/** The key types readKey accepts, as the standard numbers them: P-256, and RSA for older Windows computers. */
export const algorithms=[-7,-257];
const counter=(data:Buffer)=>data.readUInt32BE(33);

export function checkNewPasskey(answer:Answer,publicUrl:string):{id:string;publicKey:Buffer;counter:number}{
 checkCommon(answer,'webauthn.create',publicUrl);readKey(answer.publicKey);
 // After the counter come 16 bytes naming the model, then the id's length and the id.
 const data=answer.authenticatorData,id=data.length>55?data.subarray(55,55+data.readUInt16BE(53)).toString('base64url'):'';
 if(!id||id!==answer.id)refuse('The passkey\'s id does not match');
 return {id,publicKey:answer.publicKey,counter:counter(data)};
}
/** Returns the device's use counter, which the caller compares with the last one. */
export function checkUse(answer:Answer,publicKey:Buffer,publicUrl:string):number{
 checkCommon(answer,'webauthn.get',publicUrl);
 const signed=Buffer.concat([answer.authenticatorData,createHash('sha256').update(answer.clientData).digest()]);
 if(!verify('sha256',signed,readKey(publicKey),answer.signature))refuse('The passkey\'s signature is not valid');
 return counter(answer.authenticatorData);
}
