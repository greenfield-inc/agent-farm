import {createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {gunzip,gzip} from 'node:zlib';
import type pg from 'pg';
import {inTransaction,Refusal} from '../../registry/src/common.js';
import type {FileStore} from '../../registry/src/store.js';
import type {Person} from './access.js';
import {clean,fileText,longestText,oneOf,optional,time,whole,words,type Fields} from './input.js';

/** Everything a Session stores is under its own folder, so deleting the folder deletes all of it. */
const recordFile=(session:string,stream:string,start:number)=>`${session}/records/${stream}/${start}`;
const storedFile=(session:string,file:string)=>`${session}/files/${file}`;
const pack=promisify<Buffer,Buffer>(gzip),unpack=promisify<Buffer,Buffer>(gunzip);
const read=async(files:FileStore,name:string)=>{const bytes=await files.get(name);if(!bytes)throw new Error('A stored file is missing');return unpack(bytes);};

export function createSending(db:pg.Pool,files:FileStore){
 const gone=async(client:pg.PoolClient,organization:string,id:string)=>!!(await client.query('SELECT 1 FROM deleted_sessions WHERE organization = $1 AND id = $2',[organization,id])).rowCount;
 const deleted=()=>new Refusal(410,'This Session was deleted');
 const notYours=()=>new Refusal(403,'Only the person who first sent this Session can add to it');

 /** Runs work holding the Session's row, so what is sent to one Session takes turns, also with its deletion. */
 const adding=<T>(who:Person,organization:string,id:string,work:(client:pg.PoolClient,session:string)=>Promise<T>)=>inTransaction(db,async client=>{
  const {rows:[row]}=await client.query('SELECT key, owner FROM sessions WHERE organization = $1 AND id = $2 FOR UPDATE',[organization,id]);
  if(!row)throw await gone(client,organization,id)?deleted():new Refusal(404,'There is no such Session. Send its facts first.');
  if(row.owner!==who.id)throw notYours();
  const result=await work(client,row.key);
  await client.query('UPDATE sessions SET updated_at = now() WHERE key = $1',[row.key]);
  return result;
 });
 /** How much of a piece is already saved, where the next one is expected at `next`. */
 const overlap=(from:number,next:number|null)=>{if(next!==null&&from>next)throw new Refusal(409,`Something is missing before this. Continue from ${next}.`,{next});return next===null?0:next-from;};
 const facts=(fields:Fields)=>[words(fields,'name'),words(fields,'agent'),optional(fields,'model',words),time(fields,'started_at'),optional(fields,'ended_at',time)];

 return {
  async session(who:Person,organization:string,id:string,fields:Fields){
   const values=[organization,id,who.id,words(fields,'computer'),...facts(fields)];
   await inTransaction(db,async client=>{
    if(fields.again===true)await client.query('DELETE FROM deleted_sessions WHERE organization = $1 AND id = $2 AND owner = $3',[organization,id,who.id]);
    const {rowCount}=await client.query(`INSERT INTO sessions (organization, id, owner, computer, name, agent, model, started_at, ended_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (organization, id) DO UPDATE SET computer = $4, name = $5, agent = $6, model = $7, started_at = $8, ended_at = $9, updated_at = now() WHERE sessions.owner = $3`,values);
    if(!rowCount)throw notYours();
    // After the insert, which waits for a deletion under way: looking first could miss it.
    if(await gone(client,organization,id))throw deleted();
   });
  },
  conversation(who:Person,organization:string,id:string,conversation:string,fields:Fields){
   const values=[conversation,oneOf(fields,'kind',['orchestrator','worker']),...facts(fields)];
   return adding(who,organization,id,async(client,session)=>{
    await client.query(`INSERT INTO conversations (session, id, kind, name, agent, model, started_at, ended_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (session, id) DO UPDATE SET kind = $3, name = $4, agent = $5, model = $6, started_at = $7, ended_at = $8`,[session,...values]);
   });
  },
  messages(who:Person,organization:string,id:string,conversation:string,fields:Fields){
   const from=whole(fields.from,'from',undefined,0,2_000_000_000);
   if(!Array.isArray(fields.messages)||fields.messages.length>500)throw new Refusal(400,'messages must be a list of at most 500');
   const messages=fields.messages.map((value:unknown)=>{
    const message=(value&&typeof value==='object'?value:{}) as Fields;
    if(typeof message.text!=='string'||message.text.length>longestText)throw new Refusal(400,`A message's text must be at most ${longestText} characters`);
    return {role:oneOf(message,'role',['user','assistant','tool']),at:time(message,'at'),text:clean(message.text)};
   });
   return adding(who,organization,id,async(client,session)=>{
    const {rows:[row]}=await client.query('SELECT key, next FROM conversations WHERE session = $1 AND id = $2',[session,conversation]);
    if(!row)throw new Refusal(404,'There is no such conversation. Send its facts first.');
    const skip=overlap(from,row.next),added=messages.slice(skip);
    if(!added.length)return {next:(row.next??from) as number};
    await client.query(`INSERT INTO messages (conversation, number, role, at, text) SELECT $1, $2::integer + place - 1, role, at, text FROM unnest($3::text[], $4::timestamptz[], $5::text[]) WITH ORDINALITY AS sent (role, at, text, place)`,
     [row.key,from+skip,added.map(item=>item.role),added.map(item=>item.at),added.map(item=>item.text)]);
    const next=from+messages.length;await client.query('UPDATE conversations SET first = coalesce(first, $2), next = $3 WHERE key = $1',[row.key,from,next]);
    return {next};
   });
  },
  records:(who:Person,organization:string,id:string,stream:string,offset:number,bytes:Buffer)=>adding(who,organization,id,async(client,session)=>{
   const next=(await client.query('SELECT max(start + size)::float8 AS next FROM records WHERE session = $1 AND stream = $2',[session,stream])).rows[0].next as number|null;
   const skip=overlap(offset,next),added=bytes.subarray(skip),start=offset+skip;
   if(!added.length)return {next:next??offset};
   // Replaces what a request that failed halfway may have left under this name.
   await files.put(recordFile(session,stream,start),await pack(added),{replace:true});
   await client.query('INSERT INTO records (session, stream, start, size) VALUES ($1, $2, $3, $4)',[session,stream,start,added.length]);
   return {next:start+added.length};
  }),
  async file(who:Person,organization:string,id:string,path:string,bytes:Buffer){
   const sha256=createHash('sha256').update(bytes).digest('hex');
   for(;;){
    const saved=await adding(who,organization,id,async(client,session)=>{
     const {rows:[old]}=await client.query('SELECT id, sha256 FROM files WHERE session = $1 AND path = $2',[session,path]);
     if(old?.sha256===sha256)return old.id as string;
     // Said on its own first, so it stays said if replacing the stored file then fails halfway.
     if(old?.sha256){await client.query(`UPDATE files SET sha256 = '' WHERE id = $1`,[old.id]);return undefined;}
     const {rows:[row]}=await client.query(`INSERT INTO files (session, path, size, sha256, text) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (session, path) DO UPDATE SET size = $3, sha256 = $4, text = $5, updated_at = now() RETURNING id`,[session,path,bytes.length,sha256,fileText(bytes)]);
     await files.put(storedFile(session,row.id),await pack(bytes),{replace:true});
     return row.id as string;
    });
    if(saved)return {id:saved};
   }
  },
  /** Answers whose Session it was. */
  remove:(who:Person,admin:boolean,organization:string,id:string)=>inTransaction(db,async client=>{
   const {rows:[row]}=await client.query('SELECT key, owner FROM sessions WHERE organization = $1 AND id = $2 FOR UPDATE',[organization,id]);
   if(!row)throw new Refusal(404,'There is no such Session');
   if(!admin&&row.owner!==who.id)throw new Refusal(403,'Only its owner or an admin can delete a Session');
   // Stored files first: if that fails, the Session is still listed and can be deleted again.
   await files.removeFolder(row.key);
   await client.query('INSERT INTO deleted_sessions (organization, id, owner) VALUES ($1, $2, $3)',[organization,id,row.owner]);
   // A long Session has many rows, and its files are gone already, so this gets the time it needs.
   await client.query(`SET LOCAL statement_timeout = '4min'`);await client.query({text:'DELETE FROM sessions WHERE key = $1',values:[row.key],query_timeout:240_000} as pg.QueryConfig);
   return row.owner as string;
  }),
  readRecord:async(session:string,stream:string,start:number)=>read(files,recordFile(session,stream,start)),
  readFile:async(session:string,file:string)=>read(files,storedFile(session,file)),
 };
}
