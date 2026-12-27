import {createHash} from 'node:crypto';
import type {IncomingMessage} from 'node:http';
import type pg from 'pg';

/** What this service and ../../history both use. Nothing here knows about profiles. */
export class Refusal extends Error{constructor(readonly status:number,message:string,readonly more:Record<string,unknown>={}){super(message);}}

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

/** The database gave no connection or no answer in time (see database.ts). */
export const outOfTime=(error:unknown)=>{const {code,message=''}=error as Error&{code?:string};return code==='57014'||/^(timeout exceeded when trying to connect|Connection terminated due to connection timeout|Query read timeout)$/.test(message);};

export async function inTransaction<T>(db:pg.Pool,work:(client:pg.PoolClient)=>Promise<T>):Promise<T>{
 const client=await db.connect();let lost:Error|undefined;
 // The pool stops listening while a client is out, and an unheard error would end the process.
 const onError=(error:Error)=>{lost=error;};client.on('error',onError);
 try{await client.query('BEGIN');const result=await work(client);await client.query('COMMIT');return result;}
 // One that didn't answer won't answer this either: closing the connection ends its work.
 catch(error){if(outOfTime(error))lost=error as Error;else await client.query('ROLLBACK').catch((failed:Error)=>{lost=failed;});throw error;}
 finally{client.off('error',onError);client.release(lost);}
}
