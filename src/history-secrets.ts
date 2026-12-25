import fs from 'node:fs';
import path from 'node:path';
import {secretRules} from './profile-scan.js';

const gap='[\\s"\'`\\]]{0,8}(?:=>|[:=])[\\s"\'`]{0,8}';
const named='(?:passw(?:or)?d|passphrase|secret|(?:api|access|private|auth|encryption|signing)[_-]?key)[\\w.-]{0,40}';
type Rule={pattern:RegExp;allowed?:(match:RegExpMatchArray)=>boolean};
/** What publishing a profile refuses, and looser rules: here a wrong guess hides a word, there it stops the person. */
const rules:Rule[]=[...secretRules,
 {pattern:/-----BEGIN [A-Z ]*PRIVATE KEY-----[\w+/=:,.\s-]*?(?:-----END [A-Z ]*PRIVATE KEY-----|(?![\w+/=:,.\s-]))/g},
 {pattern:/\bafh_[\w-]{30,}/g},
 // password: "anything in quotes"
 {pattern:new RegExp(`${named}["'\`\\]\\s]{0,4}(?:=>|[:=])\\s{0,5}["'\`]([^"'\`\\n]{4,500})(?=["'\`])`,'gi')},
 // password: hunter2, but not password: string
 {pattern:new RegExp(`${named}${gap}([^\\s"'\`,;<>(){}[\\]$*]{4,500})`,'gi'),allowed:match=>!/\d/.test(match[1]!)},
 {pattern:new RegExp(`(?:token|credential)[\\w.-]{0,40}${gap}([\\w+/=.~-]{16,2000})`,'gi'),allowed:match=>!/\d/.test(match[1]!)||!/[A-Za-z]/.test(match[1]!)},
 {pattern:/--?(?:password|passwd|token|secret|api-?key|access-token)(?:=|\s{1,3})["']?([^\s"'`$<>[\]-][^\s"'`<>]{3,500})/g},
 // A line of an .env file
 {pattern:/\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASS|DSN|CREDENTIALS?)=\s{0,2}["']?([^\s"'`$<>][^\s"'`<>]{3,2000})/g},
];
const sensitive=/key|token|secret|passw|pass$|credential|dsn|auth/i;

/** Hides what looks like a secret, and every value it was told is one. Each hidden character becomes one character, so
 *  a place in a file is the same place in what was sent: nothing has to remember how the two line up. */
export class Secrets{
 private values=new Set<string>();private known:RegExp|undefined;private folders=new Map<string,number>();
 constructor(env:NodeJS.ProcessEnv={}){for(const [name,value] of Object.entries(env))if(sensitive.test(name))this.add(name,value??'');}
 private add(name:string,value:string){
  const harmless=/^(true|false|null|none|undefined|example|changeme)$/i.test(value)||/^(\.{0,2}|~|[A-Za-z]:)[\\/]/.test(value)||/^https?:\/\/(localhost|127\.0\.0\.1)[:/\d]*$/.test(value);
  if(harmless||(sensitive.test(name)?value.length<6:value.length<8||/^([A-Za-z]+|[\d.]+)$/.test(value)))return;
  const size=this.values.size;
  for(const form of [value,JSON.stringify(value).slice(1,-1)]){this.values.add(form);this.values.add(Buffer.from(form).toString('latin1'));}
  if(this.values.size>size)this.known=undefined;
 }
 /** Learns the values in a folder's .env files, down to two folders below it. */
 learn(folder:string){
  if(Date.now()-(this.folders.get(folder)??0)<5*60_000)return;
  this.folders.set(folder,Date.now());
  const look=(directory:string,depth:number)=>{
   let entries:fs.Dirent[];try{entries=fs.readdirSync(directory,{withFileTypes:true});}catch{return;}
   for(const entry of entries){
    const file=path.join(directory,entry.name);
    if(entry.isDirectory()){if(depth<2&&!entry.name.startsWith('.')&&entry.name!=='node_modules')look(file,depth+1);continue;}
    if(!/^\.env(?!.*(example|sample|template))|\.env$/i.test(entry.name))continue;
    try{
     for(const line of fs.readFileSync(file,'utf8').split('\n')){
      const [,name,quoted,,plain]=/^\s*(?:export\s+)?([\w.-]+)\s*=\s*(?:((["'`]).*\3)|(.*?))\s*(?:\s#.*)?$/.exec(line)??[];
      if(name)this.add(name,quoted?quoted.slice(1,-1):plain??'');
     }
    }catch{/* unreadable, so no agent read it here either */}
   }
  };
  look(folder,0);
 }
 hide(text:string):string{
  const spans:Array<[number,number]>=[];
  // The same text with its escapes blanked, one character for one, so "\nghp_…" inside JSON starts a word.
  const view=text.replace(/\\+(?:[nrtbf]|u[0-9a-fA-F]{4})?/g,escape=>' '.repeat(escape.length));
  for(const {pattern,allowed} of rules)for(const match of view.matchAll(pattern)){
   if(allowed?.(match))continue;
   const value=(match[1]??match[0]).trimEnd(),start=match.index+(match[1]===undefined?0:match[0].lastIndexOf(match[1]));
   spans.push([start,start+value.length]);
  }
  if(this.values.size){
   this.known??=new RegExp([...this.values].sort((a,b)=>b.length-a.length).map(value=>/^\d+$/.test(value)?`(?<!\\d)${value}(?!\\d)`:value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'g');
   for(const match of text.matchAll(this.known))spans.push([match.index,match.index+match[0].length]);
  }
  if(!spans.length)return text;
  let result='',at=0;
  for(const [start,end] of spans.sort((a,b)=>a[0]-b[0])){
   if(end<=at)continue;
   const from=Math.max(start,at),value=text.slice(from,end);
   // Digits stay digits: a bare number in JSON must still be one.
   result+=text.slice(at,from)+(/^\d+$/.test(value)?'9'.repeat(value.length):value.replace(/[^\n]/g,'*'));at=end;
  }
  return result+text.slice(at);
 }
 /** The same for bytes: as many come out as went in. */
 hideBytes(bytes:Buffer):Buffer{return Buffer.from(this.hide(bytes.toString('latin1')),'latin1');}
}
