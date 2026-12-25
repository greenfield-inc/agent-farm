import fs from 'node:fs';
import path from 'node:path';
import {secretRules} from './profile-scan.js';

const gap='[\\s"\'`\\]]{0,8}(?:=>|[:=])[\\s"\'`]{0,8}';
const named='(?:passw(?:or)?d|passphrase|secret|(?:api|access|private|auth|encryption|signing)[_-]?key)[\\w.-]{0,40}';
type Rule={pattern:RegExp;allowed?:(match:RegExpMatchArray)=>boolean};
/** What publishing a profile refuses, and looser rules: here a wrong guess hides a word, there it stops the person. */
const rules:Rule[]=[...secretRules,
 {pattern:/\b(?:afh_|GOCSPX-|whsec_|hf_|lin_api_|dop_v1_|ops_|AGE-SECRET-KEY-)[\w+/=-]{20,}/g},
 {pattern:/\bSG\.[\w-]{16,}\.[\w-]{16,}|\b1\/\/[\w-]{20,}/g},
 // password: "anything in quotes"
 {pattern:new RegExp(`${named}["'\`\\]\\s]{0,4}(?:=>|[:=])\\s{0,5}["'\`]([^"'\`\\n]{4,500})(?=["'\`])`,'gi')},
 // password: hunter2, but not password: string
 {pattern:new RegExp(`${named}${gap}([^\\s"'\`,;<>(){}[\\]$*]{4,500})`,'gi'),allowed:match=>!/\d/.test(match[1]!)},
 {pattern:new RegExp(`(?:token|credential)[\\w.-]{0,40}${gap}([\\w+/=.~-]{16,2000})`,'gi'),allowed:match=>!/\d/.test(match[1]!)||!/[A-Za-z]/.test(match[1]!)},
 {pattern:/--?(?:password|passwd|token|secret|api-?key|access-token)(?:=|\s{1,3})["']?([^\s"'`$<>[\]-][^\s"'`<>]{3,500})/g},
 // A line of an .env file
 {pattern:/\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASS|DSN|CREDENTIALS?)=\s{0,2}["']?([^\s"'`$<>][^\s"'`<>]{3,2000})/g},
];
/** An .env file's name. Examples hold no secrets. */
export const envFile=/^\.env(?!.*(example|sample|template))|\.env$/i;
const sensitive=/key|token|secret|passw|pass$|credential|dsn|auth/i;

/** The longest private key looked for, with whatever its lines are wrapped in. */
const longestKey=50_000;
/** The words of private keys, PGP's too, from BEGIN to END whatever stands between: quotes, commas, line numbers. Those
 *  stay, so a line of JSON is still one. Without its END, only what is as long as a key's lines. */
function* privateKeys(view:string,oneLine:boolean):Generator<[number,number]>{
 const marks=[...view.matchAll(/-----(BEGIN|END) [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----/g)];
 for(const [index,mark] of marks.entries()){
  if(mark[1]!=='BEGIN')continue;
  const next=marks[index+1],line=oneLine?view.indexOf('\n',mark.index):-1;
  const limit=Math.min(mark.index+longestKey,line<0?view.length:line,next?.[1]==='BEGIN'?next.index:view.length);
  const whole=next?.[1]==='END'&&next.index<limit,end=whole?next.index+next[0].length:limit;
  for(const word of view.slice(mark.index,end).matchAll(/[\w+/=-]+/g))if((whole||word[0].length>=40)&&!/^(true|false|null)$/.test(word[0]))yield [mark.index+word.index,mark.index+word.index+word[0].length];
 }
}

/** Hides what looks like a secret, and every value it was told is one. Each hidden character becomes one character, so
 *  a place in a file is the same place in what was sent: nothing has to remember how the two line up. */
export class Secrets{
 private values=new Set<string>();private known:RegExp|undefined;private folders:string[]=[];private looked=new Map<string,{changed:number;folders:string[];files:string[]}>();private read=new Map<string,string>();
 constructor(env:NodeJS.ProcessEnv={}){for(const [name,value] of Object.entries(env))if(sensitive.test(name))this.add(name,value??'');}
 private add(name:string,value:string){
  const harmless=/^(true|false|null|none|undefined|example|changeme)$/i.test(value)||/^(\.{0,2}|~|[A-Za-z]:)[\\/]/.test(value)||/^https?:\/\/(localhost|127\.0\.0\.1)[:/\d]*$/.test(value);
  if(harmless||(sensitive.test(name)?value.length<6:value.length<8||/^([A-Za-z]+|[\d.]+)$/.test(value)))return;
  const size=this.values.size;
  for(const form of [value,JSON.stringify(value).slice(1,-1)]){this.values.add(form);this.values.add(Buffer.from(form).toString('latin1'));}
  if(this.values.size>size)this.known=undefined;
 }
 /** The folders whose .env files count, each with two folders below it. */
 watch(folders:string[]){this.folders=folders;this.learn();}
 /** To be called after reading what will be sent and before hiding, so that a value written in between is known. A folder
  *  is listed again only when something in it was added or removed, and a file read again only when it changed. */
 learn(){
  const look=(directory:string,depth:number)=>{
   let known=this.looked.get(directory);
   try{
    const changed=fs.statSync(directory).mtimeMs;
    if(known?.changed!==changed){
     const entries=fs.readdirSync(directory,{withFileTypes:true});
     known={changed,folders:entries.filter(entry=>entry.isDirectory()&&!entry.name.startsWith('.')&&entry.name!=='node_modules').map(entry=>path.join(directory,entry.name)),
      files:entries.filter(entry=>!entry.isDirectory()&&envFile.test(entry.name)).map(entry=>path.join(directory,entry.name))};
     this.looked.set(directory,known);
    }
   }catch{return;}
   for(const file of known.files)this.learnFile(file);
   if(depth<2)for(const folder of known.folders)look(folder,depth+1);
  };
  for(const folder of new Set(this.folders))look(folder,0);
 }
 private learnFile(file:string){
  try{
   const {mtimeMs,size,ino}=fs.statSync(file),version=`${mtimeMs} ${size} ${ino}`;if(this.read.get(file)===version)return;
   this.learnText(fs.readFileSync(file,'utf8'));this.read.set(file,version);
  }catch{/* unreadable, so no agent read it here either */}
 }
 /** Learns the values in an .env file's text. */
 learnText(text:string){
  for(const line of text.split('\n')){
   const [,name,quoted,,plain]=/^\s*(?:export\s+)?([\w.-]+)\s*=\s*(?:((["'`]).*\3)|(.*?))\s*(?:\s#.*)?$/.exec(line)??[];
   if(name)this.add(name,quoted?quoted.slice(1,-1):plain??'');
  }
 }
 hide(text:string,oneLine=false):string{
  const spans:Array<[number,number]>=[];
  // The same text with its escapes blanked, one character for one, so "\nghp_…" inside JSON starts a word.
  const view=text.replace(/\\+(?:[nrtbf]|u[0-9a-fA-F]{4})?/g,escape=>' '.repeat(escape.length));
  for(const {pattern,allowed} of rules)for(const match of view.matchAll(pattern)){
   if(allowed?.(match))continue;
   const value=(match[1]??match[0]).trimEnd(),start=match.index+(match[1]===undefined?0:match[0].lastIndexOf(match[1]));
   spans.push([start,start+value.length]);
  }
  for(const span of privateKeys(view,oneLine))spans.push(span);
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
 /** The same for bytes: as many come out as went in. `oneLine`: each line stands alone, as in JSON Lines. */
 hideBytes(bytes:Buffer,oneLine=false):Buffer{return Buffer.from(this.hide(bytes.toString('latin1'),oneLine),'latin1');}
}
