import {randomBytes} from 'node:crypto';
import type pg from 'pg';
import {storable} from '../../src/profile-check.js';
import {compareVersions,fingerprint} from '../../src/profile-package.js';
import {inTransaction,Refusal,secretHash} from './common.js';
import type {GitHubPerson} from './github.js';
import {profileFile,type FileStore} from './store.js';

export {inTransaction,readBody,readJson,Refusal,secretHash} from './common.js';

export interface Person{id:string;login:string;admin:boolean;publishers:string[]}

/** Text from outside that the database can hold, or a refusal. */
export const text=(value:string)=>{try{return storable(value);}catch(error){throw new Refusal(400,(error as Error).message);}};

const signInHours=1;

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
