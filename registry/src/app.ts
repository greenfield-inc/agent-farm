import type {IncomingMessage,RequestListener} from 'node:http';
import type pg from 'pg';
import {storable} from '../../src/profile-check.js';
import {compareVersions} from '../../src/profile-package.js';
import {scanText} from '../../src/profile-scan.js';
import {checkUpload} from '../../src/profile-upload.js';
import type {GitHub} from './github.js';
import {listFile} from '../../src/profile-pulled.js';
import {inTransaction,readBody,readJson,Refusal,signedIn,startSignIn,storedProfile,updateCurrent,type Person} from './shared.js';
import {createSite} from './site.js';
import {profileFile,type FileStore} from './store.js';

export interface Services{db:pg.Pool;files:FileStore;pulled:FileStore;github:GitHub;publicUrl:string}
interface VersionRow{number:string;status:'waiting'|'live'|'pulled';live_at:Date|null;[column:string]:unknown}

const uploadLimit=15*1024*1024;
const namePattern='@([a-z][a-z0-9_-]{0,63})/([a-z][a-z0-9_-]{0,63})';

const text=(value:string)=>{try{return storable(value);}catch(error){throw new Refusal(400,(error as Error).message);}};

export function createApp({db,files,pulled,github,publicUrl}:Services):RequestListener{
 const site=createSite({db,files,github,publicUrl});
 /** Who is asking. A browser's sign-in is not accepted here, nor the command's on the pages. */
 async function person(request:IncomingMessage):Promise<Person|undefined>{
  const header=request.headers.authorization;if(header===undefined)return undefined;
  const who=await signedIn(db,header.replace(/^Bearer /,''),'command');
  if(!who)throw new Refusal(401,'Your sign-in has expired. Sign in again.');
  return who;
 }
 async function publisherOf(request:IncomingMessage,publisher:string,adminToo:boolean):Promise<Person>{
  const who=await person(request);if(!who)throw new Refusal(401,'Sign in first');
  if(!who.publishers.includes(publisher)&&!(adminToo&&who.admin))throw new Refusal(403,`${who.login} can't do this for @${publisher}`);
  return who;
 }
 /** A profile and the versions this person may see: everyone sees what has been live, its publisher and admins see all. */
 async function profile(request:IncomingMessage,publisher:string,name:string){
  const who=await person(request),all=!!who&&(who.admin||who.publishers.includes(publisher));
  const {rows:[row]}=await db.query(`SELECT p.id, p.featured, p.current_version, u.verified FROM profiles p JOIN publishers u ON u.name = p.publisher WHERE p.publisher = $1 AND p.name = $2`,[publisher,name]);
  const versions:VersionRow[]=row?(await db.query('SELECT * FROM versions WHERE profile = $1',[row.id])).rows.filter((version:VersionRow)=>all||version.live_at):[];
  if(!versions.length)throw new Refusal(404,`There is no profile @${publisher}/${name}`);
  return {row,versions:versions.sort((a,b)=>compareVersions(b.number,a.number))};
 }
 async function version(request:IncomingMessage,publisher:string,name:string,number:string){
  const found=(await profile(request,publisher,name)).versions.find(item=>item.number===number);
  if(!found)throw new Refusal(404,`There is no version ${number} of @${publisher}/${name}`);
  return found;
 }
 const summary=(item:VersionRow)=>({version:item.number,status:item.status,fingerprint:item.fingerprint,size:item.size,notes:item.notes,created_at:item.created_at,live_at:item.live_at,...(item.status==='pulled'?{pulled_at:item.pulled_at,pull_reason:item.pull_reason}:{})});

 type Handler=(request:IncomingMessage,parts:string[],query:URLSearchParams)=>Promise<{status?:number;body:unknown}>;
 const routes:Array<[string,RegExp,Handler]>=[
  ['POST',/^sign-in$/,async()=>({body:await github.begin()})],
  ['POST',/^sign-in\/token$/,async request=>{
   const {device_code}=await readJson(request);if(typeof device_code!=='string')throw new Refusal(400,'device_code is required');
   const result=await github.finish(device_code);
   if('pending' in result)return {status:202,body:{interval:result.pending}};
   if('refused' in result)throw new Refusal(400,result.refused);
   const {token,expires}=await startSignIn(db,result.person,'command');
   return {body:{token,expires_at:expires,login:result.person.login}};
  }],
  ['GET',/^me$/,async request=>{const who=await person(request);if(!who)throw new Refusal(401,'Sign in first');return {body:{login:who.login,admin:who.admin,publishers:who.publishers}};}],
  ['GET',/^search$/,async(_request,_parts,query)=>{
   const like='%'+text(query.get('q')??'').slice(0,100).replace(/[\\%_]/g,'\\$&')+'%',offset=Math.min(Number.parseInt(query.get('offset')??'0',10)||0,100_000);
   const {rows}=await db.query(`SELECT '@' || p.publisher || '/' || p.name AS profile, v.title, v.description, v.number AS version, p.featured, u.verified
    FROM profiles p JOIN versions v ON v.profile = p.id AND v.number = p.current_version JOIN publishers u ON u.name = p.publisher
    WHERE '@' || p.publisher || '/' || p.name ILIKE $1 OR v.title ILIKE $1 OR v.description ILIKE $1 ORDER BY p.featured DESC, p.publisher, p.name LIMIT 50 OFFSET $2`,[like,Math.max(0,offset)]);
   return {body:{profiles:rows}};
  }],
  ['GET',new RegExp(`^profiles/${namePattern}$`),async(request,[publisher,name])=>{
   const {row,versions}=await profile(request,publisher!,name!),shown=versions.find(item=>item.number===row.current_version)??versions[0]!;
   return {body:{profile:`@${publisher}/${name}`,title:shown.title,description:shown.description,publisher:{name:publisher,verified:row.verified},featured:row.featured,current_version:row.current_version,versions:versions.map(summary)}};
  }],
  ['GET',new RegExp(`^profiles/${namePattern}/versions/([\\d.]+)$`),async(request,[publisher,name,number])=>{
   const found=await version(request,publisher!,name!,number!);
   return {body:{profile:`@${publisher}/${name}`,title:found.title,description:found.description,...summary(found),files:found.files,powers:found.powers,checks:found.checks}};
  }],
  ['GET',new RegExp(`^profiles/${namePattern}/versions/([\\d.]+)/download$`),async(request,[publisher,name,number])=>{
   const found=await version(request,publisher!,name!,number!);
   if(found.status==='pulled')throw new Refusal(410,`@${publisher}/${name} ${number} was pulled: ${found.pull_reason}`);
   return {body:await storedProfile(files,found.fingerprint as string)};
  }],
  ['POST',new RegExp(`^profiles/${namePattern}/versions$`),async(request,[publisher,name])=>{
   const who=await publisherOf(request,publisher!,false),body=await readBody(request,uploadLimit);
   const checked=await checkUpload(body).catch(error=>{throw new Refusal(422,error.message);});
   const findings=[...checked.findings,...scanText('--notes',checked.notes)];
   if(findings.length)throw new Refusal(422,'The profile holds private things',{findings});
   if(checked.name!==name)throw new Refusal(422,`plugin.yaml is named ${checked.name}, not ${name}`);
   await files.put(profileFile(checked.fingerprint),Buffer.from(checked.bytes));
   await inTransaction(db,async client=>{
    await client.query('INSERT INTO profiles (publisher, name) VALUES ($1, $2) ON CONFLICT DO NOTHING',[publisher,name]);
    // The lock makes two people publishing at once take turns, so the second sees the first one's version.
    const {rows:[row]}=await client.query('SELECT id FROM profiles WHERE publisher = $1 AND name = $2 FOR UPDATE',[publisher,name]);
    const {rows}=await client.query('SELECT number FROM versions WHERE profile = $1',[row.id]),latest=rows.map(item=>item.number as string).sort(compareVersions).at(-1);
    if(latest&&compareVersions(checked.version,latest)<=0)throw new Refusal(409,`Version ${checked.version} must be above ${latest}, the latest one published`);
    await client.query(`INSERT INTO versions (profile, number, fingerprint, size, files, title, description, notes, powers, checks, published_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
     [row.id,checked.version,checked.fingerprint,checked.bytes.length,JSON.stringify(checked.files),checked.title,checked.description,checked.notes,JSON.stringify(checked.powers),JSON.stringify({flags:checked.flags}),who.id]);
    await client.query(`INSERT INTO history (person, action, profile, version, detail) VALUES ($1, 'published', $2, $3, $4)`,[who.id,row.id,checked.version,checked.fingerprint]);
   });
   return {status:201,body:{profile:`@${publisher}/${name}`,version:checked.version,status:'waiting',fingerprint:checked.fingerprint}};
  }],
  ['POST',new RegExp(`^profiles/${namePattern}/versions/([\\d.]+)/pull$`),async(request,[publisher,name,number])=>{
   const who=await publisherOf(request,publisher!,true),{reason}=await readJson(request);
   if(typeof reason!=='string'||!reason.trim()||reason.length>500)throw new Refusal(400,'A reason is required, at most 500 characters');
   const findings=scanText('--reason',text(reason));if(findings.length)throw new Refusal(422,'The reason holds private things',{findings});
   await inTransaction(db,async client=>{
    const {rows:[row]}=await client.query('SELECT id FROM profiles WHERE publisher = $1 AND name = $2 FOR UPDATE',[publisher,name]);
    const {rowCount}=await client.query(`UPDATE versions SET status = 'pulled', pulled_at = now(), pull_reason = $3 WHERE profile = $1 AND number = $2 AND status <> 'pulled'`,[row?.id,number,reason]);
    if(!rowCount)throw new Refusal(404,`@${publisher}/${name} has no version ${number} to pull`);
    await updateCurrent(client,row.id);
    await client.query(`INSERT INTO history (person, action, profile, version, detail) VALUES ($1, 'pulled', $2, $3, $4)`,[who.id,row.id,number,reason]);
   });
   return {body:{profile:`@${publisher}/${name}`,version:number,status:'pulled'}};
  }],
  ['GET',/^pulled$/,async()=>{const list=await pulled.get(listFile);if(!list)throw new Refusal(404,'No list has been signed yet');return {body:list};}],
 ];

 return async(request,response)=>{
  if(!request.url?.startsWith('/v1/'))return site(request,response);
  let status=200,body:unknown;
  try{
   const url=new URL(request.url??'/','http://registry'),route=url.pathname.replace(/^\/v1\//,'');
   const match=routes.flatMap(([method,pattern,handler])=>{const parts=method===request.method?pattern.exec(route):null;return parts?[{parts:parts.slice(1),handler}]:[];})[0];
   if(!match)throw new Refusal(404,'Not found');
   ({status=200,body}=await match.handler(request,match.parts,url.searchParams));
  }catch(error){
   if(error instanceof Refusal){status=error.status;body={error:error.message,...error.more};}
   else{console.error(error);status=500;body={error:'The registry had a problem. Try again.'};}
  }
  // A refused upload may still be arriving; closing the connection stops it.
  response.writeHead(status,{'content-type':'application/json','x-content-type-options':'nosniff','cache-control':'no-store',...(request.complete?{}:{connection:'close'})});
  response.end(Buffer.isBuffer(body)?body:JSON.stringify(body));
 };
}
