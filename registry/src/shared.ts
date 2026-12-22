import {createHash,randomBytes} from 'node:crypto';
import type {IncomingMessage} from 'node:http';
import type pg from 'pg';
import {storable} from '../../src/profile-check.js';
import {compareVersions,fingerprint} from '../../src/profile-package.js';
import type {GitHubPerson} from './github.js';
import {profileFile,type FileStore} from './store.js';

export interface Person{id:string;login:string;admin:boolean;publishers:string[]}
export class Refusal extends Error{constructor(readonly status:number,message:string,readonly more:Record<string,unknown>={}){super(message);}}

/** Text from outside that the database can hold, or a refusal. */
export const text=(value:string)=>{try{return storable(value);}catch(error){throw new Refusal(400,(error as Error).message);}};

const signInHours=1;
export const secretHash=(secret:string)=>createHash('sha256').update(secret).digest('hex');

export async function readBody(request:IncomingMessage,limit=64*1024):Promise<Buffer>{
 const parts:Buffer[]=[];let size=0;
 for await(const part of request){size+=part.length;if(size>limit)throw new Refusal(413,'The upload is too large');parts.push(part);}
 return Buffer.concat(parts);
}
export async function readJson(request:IncomingMessage):Promise<Record<string,unknown>>{
 try{const value:unknown=JSON.parse((await readBody(request)).toString('utf8'));if(value&&typeof value==='object')return value as Record<string,unknown>;}catch(error){if(error instanceof Refusal)throw error;}
 throw new Refusal(400,'Expected a JSON object');
}

export async function inTransaction<T>(db:pg.Pool,work:(client:pg.PoolClient)=>Promise<T>):Promise<T>{
 const client=await db.connect();let lost:Error|undefined;
 // The pool stops listening while a client is out, and an unheard error would end the process.
 const onError=(error:Error)=>{lost=error;};client.on('error',onError);
 try{await client.query('BEGIN');const result=await work(client);await client.query('COMMIT');return result;}
 catch(error){await client.query('ROLLBACK').catch((failed:Error)=>{lost=failed;});throw error;}
 finally{client.off('error',onError);client.release(lost);}
}

/** Membership is read on every request, so removing someone takes effect at once. */
export async function signedIn(db:pg.Pool,token:string,usedBy:'command'|'browser'):Promise<Person|undefined>{
 const {rows}=await db.query(`SELECT p.github_id AS id, p.login, p.admin, ARRAY(SELECT publisher FROM members WHERE person = p.github_id ORDER BY 1) AS publishers
  FROM sign_ins s JOIN people p ON p.github_id = s.person WHERE s.token_hash = $1 AND s.used_by = $2 AND s.expires_at > now()`,[secretHash(token),usedBy]);
 return rows[0];
}
export async function startSignIn(db:pg.Pool,who:GitHubPerson,usedBy:'command'|'browser'):Promise<{token:string;expires:Date}>{
 const {rowCount}=await db.query('SELECT 1 FROM people WHERE github_id = $1 AND (admin OR EXISTS (SELECT 1 FROM members WHERE person = $1))',[who.id]);
 if(!rowCount)throw new Refusal(403,`${who.login} is not an approved publisher`);
 if(!who.two_factor)throw new Refusal(403,'Turn on two-factor authentication for your GitHub account, then sign in again');
 const token='afr_'+randomBytes(32).toString('base64url'),expires=new Date(Date.now()+signInHours*3_600_000);
 await inTransaction(db,async client=>{
  await client.query('UPDATE people SET login = $2, name = $3 WHERE github_id = $1',[who.id,who.login,who.name]);
  await client.query('DELETE FROM sign_ins WHERE expires_at < now()');
  await client.query('INSERT INTO sign_ins (token_hash, person, used_by, expires_at) VALUES ($1, $2, $3, $4)',[secretHash(token),who.id,usedBy,expires]);
 });
 return {token,expires};
}

export async function storedProfile(files:FileStore,expected:string):Promise<Buffer>{
 const bytes=await files.get(profileFile(expected));
 if(!bytes||fingerprint(bytes)!==expected)throw new Error(`The stored file for ${expected} is missing or changed`);
 return bytes;
}
/** What people get is the highest live version. The caller holds the profile's row lock. */
export async function updateCurrent(client:pg.PoolClient,profile:string):Promise<void>{
 const {rows}=await client.query(`SELECT number FROM versions WHERE profile = $1 AND status = 'live'`,[profile]);
 await client.query('UPDATE profiles SET current_version = $2 WHERE id = $1',[profile,rows.map(item=>item.number as string).sort(compareVersions).at(-1)??null]);
}
