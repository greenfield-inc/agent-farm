import type {IncomingMessage} from 'node:http';
import {promisify} from 'node:util';
import {gunzip} from 'node:zlib';
import {readBody,Refusal} from '../../registry/src/common.js';

export type Fields=Record<string,unknown>;
export const longestText=100_000;

/** Text the database can hold. The first two control characters mark matches in a search answer. */
export const clean=(value:string)=>value.replace(/[\0-\x02]|\p{Surrogate}/gu,'\uFFFD');

/** Gives up on a body that takes too long. Answering then closes the connection. */
export async function inTime<T>(body:Promise<T>,milliseconds:number):Promise<T>{
 let timer:NodeJS.Timeout|undefined;
 try{return await Promise.race([body,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Refusal(408,'The upload took too long')),milliseconds);})]);}
 finally{clearTimeout(timer);}
}
/** The most memory a body can need, known before it is read: a gzipped one may unpack to the limit. */
export const mostBytes=({headers}:IncomingMessage,limit:number)=>headers['content-encoding']===undefined&&headers['content-length']!==undefined?Math.min(Number(headers['content-length']),limit):limit;
export async function readBytes(request:IncomingMessage,limit:number,milliseconds:number):Promise<Buffer>{
 const body=await inTime(readBody(request,limit),milliseconds),encoding=request.headers['content-encoding'];
 if(encoding===undefined)return body;
 if(encoding!=='gzip')throw new Refusal(415,'Only gzip is accepted as content-encoding');
 return promisify(gunzip)(body,{maxOutputLength:limit}).catch(error=>{throw error.code==='ERR_BUFFER_TOO_LARGE'?new Refusal(413,'The upload is too large'):new Refusal(400,'The body is not valid gzip');});
}
export function parseFields(bytes:Buffer):Fields{
 try{const value:unknown=JSON.parse(bytes.toString('utf8'));if(value&&typeof value==='object'&&!Array.isArray(value))return value as Fields;}catch{/* refused below */}
 throw new Refusal(400,'Expected a JSON object');
}
export function words(fields:Fields,name:string,longest=200):string{
 const value=fields[name];if(typeof value!=='string'||!value.trim()||value.length>longest)throw new Refusal(400,`${name} must be text of 1 to ${longest} characters`);
 return clean(value);
}
export function time(fields:Fields,name:string):Date{
 const value=fields[name],date=typeof value==='string'&&/^\d{4}-\d\d-\d\dT/.test(value)?new Date(value):undefined;
 if(!date||Number.isNaN(date.getTime()))throw new Refusal(400,`${name} must be an ISO 8601 time`);
 return date;
}
export const optional=<T>(fields:Fields,name:string,read:(fields:Fields,name:string)=>T):T|null=>fields[name]===undefined||fields[name]===null?null:read(fields,name);
export function oneOf(fields:Fields,name:string,allowed:string[]):string{
 const value=fields[name];if(typeof value!=='string'||!allowed.includes(value))throw new Refusal(400,`${name} must be one of: ${allowed.join(', ')}`);
 return value;
}
export function whole(value:unknown,name:string,otherwise:number|undefined,least:number,most:number):number{
 if((value===undefined||value===null)&&otherwise!==undefined)return otherwise;
 const number=typeof value==='string'&&/^\d+$/.test(value)?Number(value):value;
 if(!Number.isSafeInteger(number)||(number as number)<least||(number as number)>most)throw new Refusal(400,`${name} must be a whole number from ${least} to ${most}`);
 return number as number;
}
/** A path inside the Session. A reader may save the file under it, so it can't lead anywhere else. */
export function filePath(header:string|string[]|undefined):string{
 let value='';try{value=decodeURIComponent(String(header??''));}catch{/* refused below */}
 if(!value||value.length>500||/[\p{C}\\]/u.test(value)||value.split('/').some(part=>['','.','..'].includes(part)))throw new Refusal(400,'The file-name header must be a percent-encoded path inside the Session');
 return value;
}
export const fileText=(bytes:Buffer)=>{
 try{const value=new TextDecoder('utf-8',{fatal:true}).decode(bytes);return value.includes('\0')?'':clean(value.slice(0,longestText));}catch{return '';}
};
