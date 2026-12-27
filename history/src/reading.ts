import type pg from 'pg';
import {inTransaction,Refusal} from '../../registry/src/common.js';
import {clean,time,whole,words,type Fields} from './input.js';

const columns=`s.id, s.name, json_build_object('id', p.id, 'login', p.login, 'name', p.name) AS owner, s.computer, s.agent, s.model, s.started_at, s.ended_at, s.updated_at`;
interface Listed{id:string;started_at:Date}
interface Found extends Listed{match:Record<string,unknown>;headline:string;snippet:string|null}

/** A page starts after the Session the last one ended with: its start and its id. */
const cursor=(value:unknown):[Date|null,string|null]=>{
 if(value===undefined||value===null)return [null,null];
 const [at,id]=String(value).split(',');if(!id)throw new Refusal(400,'before must be the next of an earlier answer');
 return [time({before:at},'before'),clean(id)];
};
const nextPage=(rows:Listed[],limit:number)=>rows.length>limit?`${rows[limit-1]!.started_at.toISOString()},${rows[limit-1]!.id}`:null;

/** What people type, as plain words too (see schema.sql), keeping "quotes" and a leading minus. */
const plainQuery=(query:string)=>query.replace(/[!#$%&()*+,./:;<=>?@[\\\]^_`{|}~]/g,' ').replace(/(?<=\S)-|-(?=\s|$)/g,' ');

export function createReading(db:pg.Pool,searchDb:pg.Pool){
 async function find(organization:string,id:string):Promise<string>{
  const {rows:[row]}=await db.query('SELECT key FROM sessions WHERE organization = $1 AND id = $2',[organization,id]);
  if(!row)throw new Refusal(404,'There is no such Session');
  return row.key;
 }
 return {
  find,
  async list(organization:string,before:unknown,asked:unknown){
   const limit=whole(asked,'limit',50,1,100);
   const {rows}=await db.query(`SELECT ${columns} FROM sessions s JOIN people p ON p.id = s.owner WHERE s.organization = $1 AND ($2::timestamptz IS NULL OR (s.started_at, s.id) < ($2, $3))
    ORDER BY s.started_at DESC, s.id DESC LIMIT $4`,[organization,...cursor(before),limit+1]);
   return {sessions:rows.slice(0,limit),next:nextPage(rows,limit)};
  },
  async session(organization:string,id:string){
   const key=await find(organization,id),all=async(text:string)=>(await db.query(text,[key])).rows;
   const [[session],conversations,files,records]=await Promise.all([
    all(`SELECT ${columns} FROM sessions s JOIN people p ON p.id = s.owner WHERE s.key = $1`),
    all('SELECT id, kind, name, agent, model, started_at, ended_at, coalesce(first, 0) AS first, coalesce(next, 0) AS next FROM conversations WHERE session = $1 ORDER BY started_at, id'),
    all('SELECT id, path, size, updated_at FROM files WHERE session = $1 ORDER BY path'),
    all('SELECT stream, min(start)::float8 AS first, max(start + size)::float8 AS next FROM records WHERE session = $1 GROUP BY stream ORDER BY stream'),
   ]);
   if(!session)throw new Refusal(404,'There is no such Session');
   return {...session,conversations,files,records};
  },
  async messages(organization:string,id:string,conversation:string,query:URLSearchParams){
   const from=whole(query.get('from'),'from',0,0,2_147_483_647),limit=whole(query.get('limit'),'limit',50,1,200);
   const {rows:[row]}=await db.query('SELECT key, coalesce(first, 0) AS first, coalesce(next, 0) AS next FROM conversations WHERE session = $1 AND id = $2',[await find(organization,id),conversation]);
   if(!row)throw new Refusal(404,'There is no such conversation');
   const {rows}=await db.query(`SELECT number, role, at, text FROM (SELECT *, sum(length(text)) OVER (ORDER BY number) - length(text) AS earlier
    FROM (SELECT number, role, at, text FROM messages WHERE conversation = $1 AND number >= $2 ORDER BY number LIMIT $3) asked) counted WHERE earlier < 1000000 ORDER BY number`,[row.key,from,limit]);
   return {messages:rows,first:row.first as number,next:rows.length?rows.at(-1).number+1:row.next as number};
  },
  /** Where the piece holding this offset starts, or only where the stream ends if nothing is there yet. */
  async record(session:string,stream:string,offset:number):Promise<{start?:number;next:number}>{
   const {rows:[row]}=await db.query('SELECT start::float8, (start + size)::float8 AS next FROM records WHERE session = $1 AND stream = $2 AND start + size > $3 ORDER BY start LIMIT 1',[session,stream,offset]);
   if(row)return row;
   const {rows:[{next}]}=await db.query('SELECT max(start + size)::float8 AS next FROM records WHERE session = $1 AND stream = $2',[session,stream]);
   if(next===null)throw new Refusal(404,'There are no such records');
   return {next};
  },
  async hasFile(session:string,file:string){
   if(!(await db.query('SELECT 1 FROM files WHERE session = $1 AND id = $2',[session,file])).rowCount)throw new Refusal(404,'There is no such file');
  },
  async search(organization:string,fields:Fields){
   const query=plainQuery(words(fields,'q',500)),only=fields.session===undefined||fields.session===null?null:words(fields,'session'),limit=whole(fields.limit,'limit',20,1,50);
   const rows=await inTransaction(searchDb,async client=>{
    await client.query(`SET LOCAL statement_timeout = '10s'`);
    // The organization is checked twice: for each kind of match, and again for the Sessions shown.
    return (await client.query(`WITH asked AS (SELECT websearch_to_tsquery('pg_catalog.english', $2) AS q),
     found AS (
      SELECT s.key, ts_rank(m.search, q) AS rank, m.conversation, m.number, NULL::uuid AS file FROM asked, messages m JOIN conversations c ON c.key = m.conversation JOIN sessions s ON s.key = c.session
       WHERE m.search @@ q AND s.organization = $1 AND ($3::text IS NULL OR s.id = $3)
      UNION ALL SELECT s.key, ts_rank(f.search, q), NULL, NULL, f.id FROM asked, files f JOIN sessions s ON s.key = f.session
       WHERE f.search @@ q AND s.organization = $1 AND ($3::text IS NULL OR s.id = $3)
      UNION ALL SELECT s.key, ts_rank(s.search, q), NULL, NULL, NULL FROM asked, sessions s
       WHERE s.search @@ q AND s.organization = $1 AND ($3::text IS NULL OR s.id = $3)),
     page AS (SELECT s.key, ${columns} FROM sessions s JOIN people p ON p.id = s.owner WHERE s.organization = $1 AND s.key IN (SELECT key FROM found) AND ($4::timestamptz IS NULL OR (s.started_at, s.id) < ($4, $5))
      ORDER BY s.started_at DESC, s.id DESC LIMIT $6),
     best AS (SELECT *, row_number() OVER (PARTITION BY key ORDER BY rank DESC, conversation, number, file) AS place FROM found WHERE key IN (SELECT key FROM page)),
     shown AS (SELECT page.*, best.place, coalesce(m.text, f.text, page.name) AS text,
       CASE WHEN m.number IS NOT NULL THEN json_build_object('kind', 'message', 'conversation', c.id, 'number', m.number, 'role', m.role, 'at', m.at)
        WHEN f.id IS NOT NULL THEN json_build_object('kind', 'file', 'file', f.id, 'path', f.path) ELSE json_build_object('kind', 'name') END AS match
      FROM page JOIN best ON best.key = page.key LEFT JOIN messages m ON m.conversation = best.conversation AND m.number = best.number LEFT JOIN conversations c ON c.key = m.conversation LEFT JOIN files f ON f.id = best.file
      WHERE best.place <= $7)
     SELECT shown.id, name, owner, computer, agent, model, started_at, ended_at, updated_at, match, headline, substr(near, nullif(strpos(plain(near), bare), 0), length(bare)) AS snippet
      -- OFFSET 0 makes each of these run once, however often its answer is used.
      FROM asked, shown, LATERAL (SELECT stretch(text, q) AS near OFFSET 0) n, LATERAL (SELECT ts_headline('pg_catalog.english', plain(near), CASE WHEN words(near) @@ q THEN q ELSE any_word(q) END, $8) AS headline OFFSET 0) h, LATERAL (SELECT translate(headline, $9, '') AS bare) b
      ORDER BY started_at DESC, shown.id DESC, place`,[organization,query,only,...cursor(fields.before),limit+1,only===null?3:20,'StartSel="\x01", StopSel="\x02", MinWords=12, MaxWords=30','\x01\x02'])).rows as Found[];
   }).catch(error=>{throw error.code==='57014'?new Refusal(503,'This search took too long. Add a word to narrow it.'):error;});
   const results=new Map<string,{session:Listed;matches:unknown[]}>();
   for(const {match,headline,snippet,...session} of rows){
    if(!results.has(session.id))results.set(session.id,{session,matches:[]});
    const marks:number[][]=[];let bare='';
    for(const part of headline.split('\x01')){const [marked,rest]=part.split('\x02');if(rest!==undefined)marks.push([bare.length,bare.length+marked!.length]);bare+=marked!+(rest??'');}
    results.get(session.id)!.matches.push({...match,...(match.at?{at:new Date(match.at as string)}:{}),snippet:snippet??bare,marks});
   }
   const found=[...results.values()];
   return {results:found.slice(0,limit),next:nextPage(found.map(item=>item.session),limit)};
  },
 };
}
