import {randomBytes} from 'node:crypto';
import type pg from 'pg';
import {inTransaction,Refusal,secretHash} from '../../registry/src/common.js';
import type {GitHubPerson} from '../../registry/src/github.js';

export interface Person{id:string;login:string;name:string|null;hash:string}

const signInDays=30;

export async function signedIn(db:pg.Pool,token:string):Promise<Person>{
 const hash=secretHash(token);
 const {rows:[row]}=await db.query('SELECT p.github_id AS id, p.login, p.name, s.expires_at FROM sign_ins s JOIN people p ON p.github_id = s.person WHERE s.token_hash = $1 AND s.expires_at > now()',[hash]);
 if(!row)throw new Refusal(401,'Your sign-in has ended. Sign in again.');
 // A computer that keeps sending stays signed in. Written at most once a day.
 if(row.expires_at.getTime()-Date.now()<(signInDays-1)*86_400_000)await db.query('UPDATE sign_ins SET expires_at = now() + make_interval(days => $2) WHERE token_hash = $1',[hash,signInDays]);
 return {id:row.id,login:row.login,name:row.name,hash};
}
export async function startSignIn(db:pg.Pool,who:GitHubPerson){
 const {rowCount}=await db.query('SELECT 1 FROM members WHERE person = $1',[who.id]);
 if(!rowCount)throw new Refusal(403,`${who.login} is not a member of any organization here`);
 if(!who.two_factor)throw new Refusal(403,'Turn on two-factor authentication for your GitHub account, then sign in again');
 const token='afh_'+randomBytes(32).toString('base64url');
 const expires=await inTransaction(db,async client=>{
  await client.query('UPDATE people SET login = $2, name = $3 WHERE github_id = $1',[who.id,who.login,who.name]);
  await client.query('DELETE FROM sign_ins WHERE expires_at < now()');
  return (await client.query('INSERT INTO sign_ins (token_hash, person, expires_at) VALUES ($1, $2, now() + make_interval(days => $3)) RETURNING expires_at',[secretHash(token),who.id,signInDays])).rows[0].expires_at as Date;
 });
 return {token,expires_at:expires,login:who.login};
}
/** Read on every request, so removing someone takes effect at once. Someone else's organization looks like one that doesn't exist. */
export async function membership(db:pg.Pool,who:Person,organization:string):Promise<{admin:boolean}>{
 const {rows:[row]}=await db.query('SELECT admin FROM members WHERE organization = $1 AND person = $2',[organization,who.id]);
 if(!row)throw new Refusal(404,`There is no organization ${organization}, or you are not a member`);
 return row;
}

/** Room for the bodies of all requests under way in this process. */
export function createRoom(limit:number){
 let held=0;
 return async<T>(work:(hold:(bytes:number)=>void)=>Promise<T>):Promise<T>=>{
  let mine=0;
  try{return await work(bytes=>{
   if(bytes>mine&&held-mine+bytes>limit)throw new Refusal(503,'The service is busy. Try again in a moment.',{retry_after:2});
   held+=bytes-mine;mine=bytes;
  });}finally{held-=mine;}
 };
}
/** Counts by the minute, in this process only: several copies of the service each allow this much. */
export function createLimits(){
 let started=0,used=new Map<string,number>();
 return (key:string,amount:number,limit:number)=>{
  const now=Date.now();if(now-started>=60_000){started=now;used=new Map();}
  const total=(used.get(key)??0)+amount;used.set(key,total);
  if(total>limit){const seconds=Math.ceil((started+60_000-now)/1000);throw new Refusal(429,`Too much at once. Try again in ${seconds} seconds.`,{retry_after:seconds});}
 };
}
