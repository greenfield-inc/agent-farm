import {createHash,randomBytes} from 'node:crypto';
import fs from 'node:fs';
import type {IncomingMessage,ServerResponse} from 'node:http';
import type pg from 'pg';
import {decodePackage} from '../../src/profile-package.js';
import type {Flag,Powers} from '../../src/profile-powers.js';
import {createGallery,galleryProblem} from './gallery.js';
import type {GitHub} from './github.js';
import {approvePage,messagePage,passkeysPage,type Html,type Release} from './pages.js';
import {algorithms,challengeOf,checkNewPasskey,checkUse,readAnswer} from './passkeys.js';
import {inTransaction,readJson,Refusal,secretHash,signedIn,startSignIn,storedProfile,updateCurrent,type Person} from './shared.js';
import type {FileStore} from './store.js';

/** Everything a browser opens: the gallery, and the pages a publisher's member approves releases on. Only on those, and only by a passkey, does a version become live. */
export interface SiteServices{db:pg.Pool;files:FileStore;github:GitHub;publicUrl:string}

const challengeMinutes=5,signInMinutes=10;
const releasePath='/@([a-z][a-z0-9_-]{0,63})/([a-z][a-z0-9_-]{0,63})/(\\d+\\.\\d+\\.\\d+)$';
const pagePath=new RegExp(`^/passkeys$|^/approve${releasePath}`);
// Nothing is loaded from elsewhere, nothing inline runs, and no other site can frame the page.
const policy="default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'";
const galleryHeaders={'content-security-policy':policy+"; img-src 'self'; form-action 'self'"};
const headers={
 'content-security-policy':policy+"; connect-src 'self'; form-action 'none'",
 'x-frame-options':'DENY','x-content-type-options':'nosniff','referrer-policy':'same-origin','cross-origin-opener-policy':'same-origin','cross-origin-resource-policy':'same-origin','cache-control':'no-store',
};
const asset=(name:string,type:string)=>({type,body:fs.readFileSync(new URL(`../../../public/${name}`,import.meta.url))});
const random=()=>randomBytes(32).toString('base64url');

export function createSite({db,files,github,publicUrl}:SiteServices){
 const address=new URL(publicUrl),secure=address.protocol==='https:';
 if(address.origin!==publicUrl||!secure&&address.hostname!=='localhost')throw new Error('PUBLIC_URL must be https://HOST, or http://localhost:PORT on your computer, with nothing after it');
 const assets:Record<string,{type:string;body:Buffer}>={'/page.css':asset('page.css','text/css'),'/page.js':asset('page.js','text/javascript'),'/copy.js':asset('copy.js','text/javascript'),'/farm.webp':asset('farm.webp','image/webp')};

 const gallery=createGallery(db);

 // __Host- ties a cookie to exactly this host over https. Lax still sends it when the person follows a link here.
 const cookieName=(name:string)=>secure?`__Host-${name}`:name;
 const cookie=(name:string,value:string,seconds:number)=>`${cookieName(name)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure?'; Secure':''}`;
 const readCookie=(request:IncomingMessage,name:string)=>(request.headers.cookie??'').split('; ').find(item=>item.startsWith(cookieName(name)+'='))?.slice(cookieName(name).length+1);

 async function signIn(request:IncomingMessage):Promise<{who:Person;hash:string}|undefined>{
  const token=readCookie(request,'session'),who=token&&await signedIn(db,token,'browser');
  return who?{who,hash:secretHash(token)}:undefined;
 }
 const passkeysOf=async(person:string)=>(await db.query('SELECT id, created_at, used_at FROM passkeys WHERE person = $1 ORDER BY created_at',[person])).rows as Array<{id:string;created_at:Date;used_at:Date|null}>;

 async function findRelease(who:Person,publisher:string,name:string,number:string){
  const {rows:[row]}=who.publishers.includes(publisher)?await db.query(`SELECT v.*, p.current_version, u.login AS uploaded_by FROM versions v JOIN profiles p ON p.id = v.profile JOIN people u ON u.github_id = v.published_by
   WHERE p.publisher = $1 AND p.name = $2 AND v.number = $3`,[publisher,name,number]):{rows:[]};
  if(!row)throw new Refusal(404,`There is no release @${publisher}/${name} ${number}, or ${who.login} is not a member of @${publisher}`);
  return row;
 }
 async function release(who:Person,publisher:string,name:string,number:string):Promise<Release>{
  const row=await findRelease(who,publisher,name,number),contents=async(fingerprint:string)=>new Map(decodePackage(JSON.parse((await storedProfile(files,fingerprint)).toString())).map(file=>[file.path,`${file.executable} ${file.content.toString('base64')}`]));
  const {rows:[live]}=await db.query('SELECT number, fingerprint, powers FROM versions WHERE profile = $1 AND number = $2 AND number <> $3',[row.profile,row.current_version,number]);
  return {
   publisher,name,version:number,title:row.title,description:row.description,notes:row.notes,fingerprint:row.fingerprint,status:row.status,wasLive:!!row.live_at,uploadedBy:row.uploaded_by,uploadedAt:row.created_at,
   powers:row.powers as Powers,flags:row.checks.flags as Flag[],files:await contents(row.fingerprint),
   ...(live?{live:{version:live.number,powers:live.powers as Powers,files:await contents(live.fingerprint)}}:{}),
  };
 }

 /** What the browser is asked to do next. The challenge row, not the browser, says what an answer to it will do. */
 async function challenge(signInHash:string,purpose:string,about:{profile?:string;version?:string;fingerprint?:string;passkey?:string}={}){
  const value=random();
  await db.query('DELETE FROM challenges WHERE expires_at < now()');
  await db.query(`INSERT INTO challenges (hash, sign_in, purpose, profile, version, fingerprint, passkey, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(mins => $8))`,
   [secretHash(value),signInHash,purpose,about.profile,about.version,about.fingerprint,about.passkey,challengeMinutes]);
  return value;
 }
 const useOptions=(value:string,passkeys:Array<{id:string}>)=>({use:{challenge:value,rpId:address.hostname,timeout:challengeMinutes*60_000,userVerification:'required',allowCredentials:passkeys.map(({id})=>({type:'public-key',id}))}});
 const createOptions=(value:string,who:Person,passkeys:Array<{id:string}>)=>({create:{
  challenge:value,rp:{id:address.hostname,name:'Agent Farm'},timeout:challengeMinutes*60_000,attestation:'none',
  user:{id:createHash('sha256').update(who.id).digest('base64url'),name:who.login,displayName:who.login},
  pubKeyCredParams:algorithms.map(alg=>({type:'public-key',alg})),authenticatorSelection:{residentKey:'preferred',userVerification:'required'},
  // A spare on the same device would be lost with it.
  excludeCredentials:passkeys.map(({id})=>({type:'public-key',id})),
 }});

 async function ask(who:Person,hash:string,body:Record<string,unknown>){
  const passkeys=await passkeysOf(who.id),text=(name:string)=>typeof body[name]==='string'?body[name] as string:'';
  if(body.for==='add')return passkeys.length?useOptions(await challenge(hash,'add'),passkeys):createOptions(await challenge(hash,'first passkey'),who,[]);
  if(!passkeys.length)throw new Refusal(409,'Set up a passkey first');
  if(body.for==='remove'){
   if(!passkeys.some(item=>item.id===body.passkey))throw new Refusal(404,'You have no such passkey');
   if(passkeys.length===1)throw new Refusal(409,'This is your only passkey. Add another one before you remove it.');
   return useOptions(await challenge(hash,'remove',{passkey:text('passkey')}),passkeys);
  }
  if(body.for==='approve'){
   const row=await findRelease(who,text('publisher'),text('name'),text('version'));
   if(row.status!=='waiting'||row.fingerprint!==body.fingerprint)throw new Refusal(409,'This release is no longer waiting as shown. Reload the page.');
   return useOptions(await challenge(hash,'approve',{profile:row.profile,version:row.number,fingerprint:row.fingerprint}),passkeys);
  }
  throw new Refusal(400,'Unknown request');
 }

 async function answer(who:Person,hash:string,body:Record<string,unknown>):Promise<unknown>{
  const given=readAnswer(body);
  // Deleted on its own, before anything is checked, so a challenge can never be tried twice.
  const {rows:[asked]}=await db.query('DELETE FROM challenges WHERE hash = $1 AND sign_in = $2 AND expires_at > now() RETURNING *',[secretHash(challengeOf(given)),hash]);
  if(!asked)throw new Refusal(400,'This request expired or was already used. Start again.');
  // Not FOR UPDATE: that would block the history row a pull writes about this person, while this waits for the pull.
  const lockPerson=(client:pg.PoolClient)=>client.query('SELECT 1 FROM people WHERE github_id = $1 FOR NO KEY UPDATE',[who.id]);
  const record=(client:pg.PoolClient,action:string,detail:string)=>client.query('INSERT INTO history (person, action, profile, version, detail) VALUES ($1, $2, $3, $4, $5)',[who.id,action,asked.profile,asked.version,detail]);

  if(asked.purpose==='first passkey'||asked.purpose==='spare passkey'){
   const made=checkNewPasskey(given,publicUrl);
   await inTransaction(db,async client=>{
    await lockPerson(client);
    if(asked.purpose==='first passkey'&&(await client.query('SELECT 1 FROM passkeys WHERE person = $1',[who.id])).rowCount)throw new Refusal(409,'You have a passkey already. Use it to add another.');
    const {rowCount}=await client.query('INSERT INTO passkeys (id, person, public_key, counter) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',[made.id,who.id,made.publicKey,made.counter]);
    if(!rowCount)throw new Refusal(409,'This passkey is registered already');
    await record(client,'passkey added',made.id);
   });
   return {};
  }

  const {rows:[passkey]}=await db.query('SELECT public_key FROM passkeys WHERE id = $1 AND person = $2',[given.id,who.id]);
  if(!passkey)throw new Refusal(403,'This passkey is not one of yours');
  const counter=checkUse(given,passkey.public_key,publicUrl);
  if(asked.purpose==='approve')await storedProfile(files,asked.fingerprint);
  await inTransaction(db,async client=>{
   await lockPerson(client);
   // A counter that doesn't rise means a copied key. Passkeys that sync between devices always send 0.
   const used=await client.query('UPDATE passkeys SET counter = $3, used_at = now() WHERE id = $1 AND person = $2 AND (counter < $3 OR (counter = 0 AND $3 = 0))',[given.id,who.id,counter]);
   if(!used.rowCount)throw new Refusal(403,'This passkey was removed, or a copy of it was used');
   if(asked.purpose==='remove'){
    const {rows}=await client.query('SELECT id FROM passkeys WHERE person = $1',[who.id]);if(rows.length<2)throw new Refusal(409,'This is your only passkey. Add another one before you remove it.');
    await client.query('DELETE FROM passkeys WHERE id = $1 AND person = $2',[asked.passkey,who.id]);await record(client,'passkey removed',asked.passkey);
   }
   if(asked.purpose==='approve'){
    const {rows:[profile]}=await client.query('SELECT publisher FROM profiles WHERE id = $1 FOR UPDATE',[asked.profile]);
    // Locked, so a removal happening right now either stops this or comes after it.
    if(!(await client.query('SELECT 1 FROM members WHERE publisher = $1 AND person = $2 FOR SHARE',[profile.publisher,who.id])).rowCount)throw new Refusal(403,`${who.login} is no longer a member of @${profile.publisher}`);
    const {rowCount}=await client.query(`UPDATE versions SET status = 'live', live_at = now() WHERE profile = $1 AND number = $2 AND fingerprint = $3 AND status = 'waiting'`,[asked.profile,asked.version,asked.fingerprint]);
    if(!rowCount)throw new Refusal(409,'This release is no longer waiting as shown. Reload the page.');
    await updateCurrent(client,asked.profile);await record(client,'approved',`${asked.fingerprint} with passkey ${given.id}`);
   }
  });
  return asked.purpose==='add'?createOptions(await challenge(hash,'spare passkey'),who,await passkeysOf(who.id)):{};
 }

 /** Refusing needs no passkey: like pulling, it only takes something away. */
 async function refuse(who:Person,[publisher,name,number]:string[],body:Record<string,unknown>){
  const row=await findRelease(who,publisher!,name!,number!);
  await inTransaction(db,async client=>{
   await client.query('SELECT 1 FROM profiles WHERE id = $1 FOR UPDATE',[row.profile]);
   const {rowCount}=await client.query(`UPDATE versions SET status = 'pulled', pulled_at = now(), pull_reason = 'Refused before release' WHERE profile = $1 AND number = $2 AND status = 'waiting'`,[row.profile,number]);
   if(!rowCount)throw new Refusal(409,'This release is no longer waiting. Reload the page.');
   if(body.sign_out===true)await client.query('DELETE FROM sign_ins WHERE person IN ($1, $2)',[who.id,row.published_by]);
   await client.query(`INSERT INTO history (person, action, profile, version, detail) VALUES ($1, 'refused', $2, $3, $4)`,[who.id,row.profile,number,body.sign_out===true?'and ended every sign-in':null]);
  });
  return body.sign_out===true?{message:'Refused. Every sign-in of yours and of whoever uploaded it has ended.'}:{};
 }

 async function post(request:IncomingMessage,path:string):Promise<unknown>{
  // Browsers always say which site a request comes from, and a page can't change it.
  if(request.headers.origin!==publicUrl||request.headers['content-type']!=='application/json')throw new Refusal(403,'This request did not come from the approval page');
  const refused=new RegExp('^/refuse'+releasePath).exec(path);
  if(!refused&&path!=='/passkey/ask'&&path!=='/passkey/answer'&&path!=='/sign-out')throw new Refusal(404,'Not found');
  const current=await signIn(request);if(!current)throw new Refusal(401,'Your sign-in has ended. Reload the page to sign in again.');
  const body=await readJson(request);
  if(path==='/sign-out'){await db.query('DELETE FROM sign_ins WHERE token_hash = $1',[current.hash]);return {};}
  return refused?refuse(current.who,refused.slice(1),body):path==='/passkey/ask'?ask(current.who,current.hash,body):answer(current.who,current.hash,body);
 }

 return async(request:IncomingMessage,response:ServerResponse):Promise<void>=>{
  const send=(status:number,type:string,body:string|Buffer,more:Record<string,string|string[]>={})=>{response.writeHead(status,{...headers,'content-type':type.startsWith('image/')?type:`${type}; charset=utf-8`,...(request.complete?{}:{connection:'close'}),...more});response.end(body);};
  const page=(status:number,body:Html,more={})=>send(status,'text/html',body.text,more);
  const redirect=(to:string,cookies:string[]=[])=>send(303,'text/plain','',{location:to,...(cookies.length?{'set-cookie':cookies}:{})});
  const problem=(error:unknown):[number,string]=>{if(error instanceof Refusal)return [error.status,error.message];console.error(error);return [500,'The registry had a problem. Try again.'];};
  if(request.method==='POST'){
   try{send(200,'application/json',JSON.stringify(await post(request,request.url!)));}
   catch(error){const [status,message]=problem(error);send(status,'application/json',JSON.stringify({error:message}));}
   return;
  }
  try{
   if(request.method!=='GET')throw new Refusal(405,'Not allowed');
   const url=URL.parse(request.url!,publicUrl);if(!url)throw new Refusal(404,'There is nothing here');
   // Passkeys and cookies work only at the public address, so any other name for the service leads there.
   if(request.headers.host!==address.host)return redirect(publicUrl+url.pathname+url.search);
   const file=Object.hasOwn(assets,url.pathname)&&assets[url.pathname];if(file)return send(200,file.type,file.body);
   if(url.pathname==='/sign-in'){
    const state=random(),verifier=random(),to=url.searchParams.get('to')??'';
    return redirect(github.authorize(state,verifier,publicUrl+'/signed-in'),[cookie('sign-in',`${state}.${verifier}.${pagePath.test(to)?to:'/passkeys'}`,signInMinutes*60)]);
   }
   if(url.pathname==='/signed-in'){
    const [state,verifier,...rest]=(readCookie(request,'sign-in')??'').split('.'),code=url.searchParams.get('code'),to=rest.join('.');
    if(!state||!verifier||!code||url.searchParams.get('state')!==state||!pagePath.test(to))throw new Refusal(400,'The sign-in was cancelled or took too long. Start again.');
    const result=await github.exchange(code,verifier,publicUrl+'/signed-in');if('refused' in result)throw new Refusal(400,result.refused);
    const {token,expires}=await startSignIn(db,result.person,'browser');
    return redirect(to,[cookie('sign-in','',0),cookie('session',token,Math.floor((expires.getTime()-Date.now())/1000))]);
   }
   if(!pagePath.test(url.pathname)){
    try{return page(200,await gallery(url),galleryHeaders);}
    catch(error){const [status,message]=problem(error);return page(status,galleryProblem(status,message),galleryHeaders);}
   }
   const current=await signIn(request);
   if(!current)return page(401,messagePage('Sign in to continue','Approving a release starts with your GitHub account. Your passkey comes after.',url.pathname));
   const passkeys=await passkeysOf(current.who.id),parts=pagePath.exec(url.pathname)!.slice(1);
   page(200,parts[0]?approvePage(current.who.login,await release(current.who,parts[0],parts[1]!,parts[2]!),passkeys.length>0):passkeysPage(current.who.login,passkeys));
  }catch(error){const [status,message]=problem(error);page(status,messagePage(status===404?'Not found':'That didn\'t work',message,status===400||status===403?'/passkeys':undefined));}
 };
}
