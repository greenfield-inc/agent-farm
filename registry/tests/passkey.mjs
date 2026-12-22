import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';

const sha256=data=>createHash('sha256').update(data).digest(),text=data=>Buffer.from(data).toString('base64url');

/** A passkey in software. It answers what the service asks the way a browser does; `lie` changes one part of an answer. */
export function virtualPasskey(origin,type='ec'){
 const {privateKey,publicKey}=type==='ec'?generateKeyPairSync('ec',{namedCurve:'P-256'}):generateKeyPairSync('rsa',{modulusLength:2048}),id=randomBytes(16);let counter=0;
 const answer=(kind,challenge,extra,lie)=>{
  const clientData=Buffer.from(JSON.stringify({type:kind,challenge,origin,crossOrigin:false,...lie.client}));
  const count=Buffer.alloc(4);count.writeUInt32BE(lie.counter??++counter);
  const data=Buffer.concat([sha256(lie.host??new URL(origin).hostname),Buffer.from([lie.flags??0b1000101]),count,extra]);
  return {id:text(id),clientDataJSON:text(clientData),authenticatorData:text(data),signature:text(sign('sha256',Buffer.concat([data,sha256(clientData)]),privateKey))};
 };
 return {
  id:text(id),
  create:({challenge},lie={})=>({...answer('webauthn.create',challenge,Buffer.concat([Buffer.alloc(16),Buffer.from([0,id.length]),id]),lie),publicKey:text(publicKey.export({type:'spki',format:'der'}))}),
  use:({challenge},lie={})=>answer('webauthn.get',challenge,Buffer.alloc(0),lie),
 };
}
