import {randomBytes} from 'node:crypto';
import type pg from 'pg';
import {inTransaction,outOfTime,Refusal,secretHash} from '../../registry/src/common.js';
import type {GitHubPerson} from '../../registry/src/github.js';

export interface Person{id:string;login:string;name:string|null;hash:string}
export interface Organization{key:string;name:string;admin:boolean}

/** A sign-in ends after 30 days without use, and after 90 however much it is used. */
const day=86_400_000,signInDays=30,longestDays=90;

/** What happened to who can see what, one line each. Ids only: never names, words or tokens. */
export const record=(event:string,ids:Record<string,unknown>)=>JSON.stringify({event,...ids});

/** Never the message: the database quotes the text it was given in some of them. */
export function logFailure(error:unknown){
 const {code,name,stack=''}=error as Error&{code?:string};console.error('Request failed:',code??name,stack.split('\n').filter(line=>/^\s+at /.test(line)).join('\n'));
}
/** The only place that knows who belongs where. Not knowing is a 503, never a no: a computer that is sending keeps everything and tries again. */
export async function organizationsOf(db:pg.Pool,person:string):Promise<Organization[]>{
 try{return (await db.query('SELECT o.key, o.name, m.admin FROM members m JOIN organizations o ON o.key = m.organization WHERE m.person = $1 ORDER BY o.name, o.key',[person])).rows;}
 catch(error){logFailure(error);throw new Refusal(503,'The service can\'t check memberships right now. Try again in a moment.',{retry_after:5});}
}

export async function signedIn(db:pg.Pool,token:string):Promise<Person>{
 const hash=secretHash(token);
 const {rows:[row]}=await db.query('SELECT p.id, p.login, p.name, s.expires_at, s.started_at FROM sign_ins s JOIN people p ON p.id = s.person WHERE s.token_hash = $1 AND s.expires_at > now()',[hash]);
 if(!row)throw new Refusal(401,'Your sign-in has ended. Sign in again.');
 // A computer that keeps sending stays signed in. Written at most once a day.
 const until=Math.min(Date.now()+signInDays*day,row.started_at.getTime()+longestDays*day);
 if(until-row.expires_at.getTime()>day)await db.query('UPDATE sign_ins SET expires_at = $2 WHERE token_hash = $1',[hash,new Date(until)]);
 return {id:row.id,login:row.login,name:row.name,hash};
}
export async function startSignIn(db:pg.Pool,who:GitHubPerson){
 const {rows:[account]}=await db.query(`SELECT person FROM accounts WHERE provider = 'github' AND id = $1`,[who.id]);
 if(!account||!(await organizationsOf(db,account.person)).length){
  console.log(record('sign-in refused',{reason:'not a member',github_id:String(who.id)}));
  throw new Refusal(403,`${who.login} is not a member of any organization here`);
 }
 if(!who.two_factor){
  console.log(record('sign-in refused',{reason:'two-factor is off',person:account.person}));
  throw new Refusal(403,'Turn on two-factor authentication for your GitHub account, then sign in again');
 }
 const token='afh_'+randomBytes(32).toString('base64url');
 const expires=await inTransaction(db,async client=>{
  await client.query('UPDATE people SET login = $2, name = $3 WHERE id = $1',[account.person,who.login,who.name]);
  await client.query('DELETE FROM sign_ins WHERE expires_at < now()');
  return (await client.query('INSERT INTO sign_ins (token_hash, person, expires_at) VALUES ($1, $2, now() + make_interval(days => $3)) RETURNING expires_at',[secretHash(token),account.person,signInDays])).rows[0].expires_at as Date;
 });
 console.log(record('signed in',{person:account.person}));
 return {token,expires_at:expires,login:who.login};
}
/** Read on every request, so removing someone takes effect at once. Someone else's organization looks like one that doesn't exist. */
export async function membership(db:pg.Pool,who:Person,key:string):Promise<Organization>{
 const found=(await organizationsOf(db,who.id)).find(item=>item.key===key);
 if(!found)throw new Refusal(404,`There is no organization ${key}, or you are not a member`);
 return found;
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
