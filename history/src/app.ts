import type {IncomingMessage,RequestListener} from 'node:http';
import type pg from 'pg';
import {outOfTime,readJson,Refusal} from '../../registry/src/common.js';
import type {GitHub} from '../../registry/src/github.js';
import {deployed} from '../../registry/src/google.js';
import type {FileStore} from '../../registry/src/store.js';
import {createLimits,createRoom,logFailure,membership,organizationsOf,record,signedIn,startSignIn,type Person} from './access.js';
import {filePath,inTime,mostBytes,parseFields,readBytes,whole} from './input.js';
import {createReading} from './reading.js';
import {createSending} from './sending.js';

/** Sending has its own connections, since it holds one while the file store works, and so has searching, which works the
 *  database hardest: reading and signing in never wait for either. */
export interface Services{db:pg.Pool;sendingDb:pg.Pool;searchDb:pg.Pool;files:FileStore;github:GitHub;limits?:{bodyTime?:number;held?:number}}
interface Answer{status?:number;body:unknown;headers?:Record<string,string>}
interface Asked{request:IncomingMessage;query:URLSearchParams;who:Person;admin:boolean;organization:string;parts:string[];bytes:(limit:number)=>Promise<Buffer>}

const mebibyte=1024*1024,pieceLimit=8*mebibyte,fileLimit=25*mebibyte;
const id='([A-Za-z0-9][A-Za-z0-9._-]{0,127})',session=`sessions/${id}`;

/** The requests in ../CONTRACT.md. */
export function createApp({db,sendingDb,searchDb,files,github,limits:{bodyTime=120_000,held=256*mebibyte}={}}:Services):RequestListener{
 const room=createRoom(held),sending=createSending(sendingDb,files),reading=createReading(db,searchDb),limit=createLimits();
 const fields=async({bytes}:Asked)=>parseFields(await bytes(pieceLimit));

 /** Requests about one organization. Each runs only for a member of it. */
 const routes:Array<[string,string,(asked:Asked)=>Promise<Answer>]>=[
  ['GET','sessions',async({organization,query})=>({body:await reading.list(organization,query.get('before'),query.get('limit'))})],
  ['POST','search',async asked=>({body:await reading.search(asked.organization,await fields(asked))})],
  ['GET',session,async({organization,parts})=>({body:await reading.session(organization,parts[0]!)})],
  ['PUT',session,async asked=>{await sending.session(asked.who,asked.organization,asked.parts[0]!,await fields(asked));return {body:{}};}],
  ['DELETE',session,async({who,admin,organization,parts})=>{
   const owner=await sending.remove(who,admin,organization,parts[0]!);console.log(record('Session deleted',{organization,session:parts[0],owner,person:who.id}));return {body:{}};
  }],
  ['PUT',`${session}/conversations/${id}`,async asked=>{await sending.conversation(asked.who,asked.organization,asked.parts[0]!,asked.parts[1]!,await fields(asked));return {body:{}};}],
  ['POST',`${session}/conversations/${id}/messages`,async asked=>({body:await sending.messages(asked.who,asked.organization,asked.parts[0]!,asked.parts[1]!,await fields(asked))})],
  ['GET',`${session}/conversations/${id}/messages`,async({organization,parts,query})=>({body:await reading.messages(organization,parts[0]!,parts[1]!,query)})],
  ['POST',`${session}/records/${id}`,async({who,organization,parts,query,bytes})=>{
   const offset=whole(query.get('offset'),'offset',undefined,0,1e15);
   return {body:await sending.records(who,organization,parts[0]!,parts[1]!,offset,await bytes(pieceLimit))};
  }],
  ['GET',`${session}/records/${id}`,async({organization,parts,query})=>{
   const offset=whole(query.get('offset'),'offset',0,0,1e15),key=await reading.find(organization,parts[0]!),{start,next}=await reading.record(key,parts[1]!,offset);
   const body=start===undefined?Buffer.alloc(0):(await sending.readRecord(key,parts[1]!,start)).subarray(Math.max(0,offset-start));
   return {body,headers:{'next-offset':String(next)}};
  }],
  ['PUT',`${session}/files`,async({request,who,organization,parts,bytes})=>{
   const path=filePath(request.headers['file-name']);
   return {body:await sending.file(who,organization,parts[0]!,path,await bytes(fileLimit))};
  }],
  ['GET',`${session}/files/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})`,async({organization,parts})=>{
   const key=await reading.find(organization,parts[0]!);await reading.hasFile(key,parts[1]!);
   return {body:await sending.readFile(key,parts[1]!)};
  }],
 ];
 const patterns=routes.map(([method,pattern,handler])=>({method,pattern:new RegExp(`^organizations/([a-z][a-z0-9-]{0,63})/${pattern}$`),handler}));

 async function signIn(request:IncomingMessage,route:string):Promise<Answer>{
  if(route==='sign-in')return {body:await github.begin()};
  const {device_code}=await inTime(readJson(request),bodyTime);if(typeof device_code!=='string')throw new Refusal(400,'device_code is required');
  const result=await github.finish(device_code);
  if('pending' in result)return {status:202,body:{interval:result.pending}};
  if('refused' in result){console.log(record('sign-in refused',{reason:'by GitHub'}));throw new Refusal(400,result.refused);}
  return {body:await startSignIn(db,result.person)};
 }
 async function answer(request:IncomingMessage):Promise<Answer>{
  // Google adds the address it saw last; what comes before it is whatever the sender wrote.
  const address=(deployed()?String(request.headers['x-forwarded-for']??'').split(',').at(-1)!.trim():request.socket.remoteAddress)??'';
  limit(`address ${address}`,1,3000);
  const url=new URL(request.url??'/','http://history'),route=url.pathname.replace(/^\/v1\//,''),{method}=request;
  if(method==='POST'&&(route==='sign-in'||route==='sign-in/token')){limit(`sign-in ${address}`,1,60);return signIn(request,route);}
  const token=/^Bearer (.+)$/.exec(request.headers.authorization??'')?.[1];if(!token)throw new Refusal(401,'Sign in first');
  const who=await signedIn(db,token);
  limit(`person ${who.id}`,1,600);
  if(method==='POST'&&route==='sign-out'){await db.query('DELETE FROM sign_ins WHERE token_hash = $1',[who.hash]);return {body:{}};}
  if(method==='GET'&&route==='me')return {body:{id:who.id,login:who.login,name:who.name,organizations:await organizationsOf(db,who.id)}};
  for(const {method:wanted,pattern,handler} of patterns){
   const match=wanted===method?pattern.exec(route):null;if(!match)continue;
   const organization=match[1]!,{admin}=await membership(db,who,organization);
   return room(hold=>handler({request,query:url.searchParams,who,admin,organization,parts:match.slice(2),async bytes(most){
    hold(mostBytes(request,most));
    const body=await readBytes(request,most,bodyTime);hold(body.length);limit(`bytes ${who.id}`,body.length,256*mebibyte);
    // Access may have ended while the body was on its way.
    await membership(db,await signedIn(db,token),organization);
    return body;
   }}));
  }
  throw new Refusal(404,'Not found');
 }

 return async(request,response)=>{
  let status=200,body:unknown,headers:Record<string,string>={};
  try{({status=200,body,headers={}}=await answer(request));}
  catch(error){
   if(error instanceof Refusal){status=error.status;body={error:error.message,...error.more};if(error.more.retry_after)headers={'retry-after':String(error.more.retry_after)};}
   else{
    logFailure(error);status=500;body={error:'The service had a problem. Try again.'};
    if(outOfTime(error)){status=503;body={error:'The service is slow right now. Try again in a moment.',retry_after:5};headers={'retry-after':'5'};}
   }
  }
  const raw=Buffer.isBuffer(body);
  // A refused upload may still be arriving; closing the connection stops it.
  response.writeHead(status,{'content-type':raw?'application/octet-stream':'application/json','x-content-type-options':'nosniff','cache-control':'no-store',...headers,...(request.complete?{}:{connection:'close'})});
  response.end(raw?body:JSON.stringify(body));
 };
}
