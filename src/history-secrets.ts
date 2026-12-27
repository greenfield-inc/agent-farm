import fs from 'node:fs';
import path from 'node:path';
import {secretRules} from './profile-scan.js';

const gap='[\\s"\'`\\]]{0,8}(?:=>|[:=])[\\s"\'`]{0,8}';
const named='(?:passw(?:or)?d|passphrase|secret|(?:api|access|private|auth|encryption|signing)[_-]?key)[\\w.-]{0,40}';
/** What is hidden is the group called value, else the first group, else all of it; with `inside`, each value that finds in there. */
type Rule={pattern:RegExp;allowed?:(match:RegExpMatchArray)=>boolean;inside?:RegExp};
const re=(flags:string,...parts:string[])=>new RegExp(parts.join(''),flags),raw=String.raw;
/** Names whose value is private where names and values stand apart, as in saved requests, cookies and settings lists. */
const privateName=raw`[\w.-]{0,40}(?:api[_-]?key|(?:access|private|auth|encryption|signing)[_-]?key|token|secret|passw|pwd|credential|auth(?!or)|cookie|sess|sid|jwt|csrf|xsrf|signature)[\w.-]{0,40}`;
/** Between a name and its value: a colon or an equals sign, and quotes, which have blanks before them where they were escaped. */
const open=raw`\s{0,9}["']?`,is=raw`${open}\s{0,9}[:=]\s{0,20}`;
/** What can stand between a name and its value without being in another list item. */
const between=raw`(?:(?!\b(?:name|key|value)\b)[^{}\[\]]){1,300}`;
/** A value in double quotes, in single ones, or in none. */
const doubleQuoted=['"',raw`[^"\n]`],singleQuoted=["'",raw`[^'\n]`],bare=['',raw`[^\s"'${'`'},;<>(){}\[\]$*]`];
const placeholder=/^(?:true|false|null|none|undefined|string|password|pass|x+|\*+|\.+|\d{1,6})\s*$/i;
/** Between the words of an entry over several lines, which may be numbered, quoted or part of a diff. */
const lineBreak=raw`\s{1,20}(?:(?:\d{1,6}[^\w\s"']{0,3}|[^\w\s"']{1,3})\s{0,20}){0,3}`;
/** `"name": "session", "value": "ordinary-words"` can be anything; a sign-in has digits, or is long. */
const ordinaryPair=({groups}:RegExpMatchArray)=>placeholder.test(groups!.value!)||(/sess|sid/i.test(groups!.name!)&&!/\d/.test(groups!.value!)&&groups!.value!.length<20);
const plainWord=(match:RegExpMatchArray)=>!/\d/.test(match[1]!)||!/[A-Za-z]/.test(match[1]!);
const awayFromCurl=({input,index}:RegExpMatchArray)=>!/\b(?:curl|https?|xh|wget)\b/.test(input!.slice(Math.max(0,index!-400),index));
const curlUser=raw`(?<![\w-])(?:-[A-Za-z]{0,8}[uU]|-a|--(?:proxy-)?user|--auth)[\s=",]{0,9}`;
const cookieValue=/(?:^|[\s;,"'`])(?!(?:path|domain|expires|max-age|samesite|priority|version)=)[^\s=;,"'`]{1,200}=\s{0,9}["']?([^\s;,"'`<>(){}$][^\s;,"'`]{3,})/gi;
/** What publishing a profile refuses, and looser rules: here a wrong guess hides a word, there it stops the person. */
const rules:Rule[]=[...secretRules,
 {pattern:/\b(?:afh_|GOCSPX-|whsec_|hf_|lin_api_|dop_v1_|ops_|AGE-SECRET-KEY-)[\w+/=-]{20,}/g},
 {pattern:/\bSG\.[\w-]{16,}\.[\w-]{16,}|\b1\/\/[\w-]{20,}/g},
 // password: "anything in quotes"
 {pattern:new RegExp(`${named}["'\`\\]\\s]{0,4}(?:=>|[:=])\\s{0,5}["'\`]([^"'\`\\n]{4,500})(?=["'\`])`,'gi')},
 // password: hunter2, but not password: string
 {pattern:new RegExp(`${named}${gap}([^\\s"'\`,;<>(){}[\\]$*]{4,500})`,'gi'),allowed:match=>!/\d/.test(match[1]!)},
 {pattern:new RegExp(`(?:token|credential)[\\w.-]{0,40}${gap}([\\w+/=.~-]{16,2000})`,'gi'),allowed:plainWord},
 {pattern:/--?(?:password|passwd|token|secret|api-?key|access-token)(?:=|\s{1,3})["']?([^\s"'`$<>[\]-][^\s"'`<>]{3,500})/g},
 // An address with a password and perhaps a user, with only a long token before its host, or signed
 {pattern:/:\/\/[^\s/:@'"<>]{0,100}:((?!\$[A-Z({])[^\s/@'"<>{}]{3,200})@/gi,allowed:match=>/^(password|pass|secret|token|x+|\*+|\.+)$/i.test(match[1]!)},
 {pattern:/:\/\/([^\s/:@'"<>${}]{16,300}):?@/g,allowed:plainWord},
 {pattern:/[?&](?:sig|signature|x-(?:amz|goog)-signature)=([\w%+/=.~-]{16,2000})/gi},
 // A connection string
 {pattern:/(?<![\w-])(?:pwd|AccountKey|SharedAccessKey)=(?![/~]|[A-Za-z]:[\\/])([^\s"'`;&<>(){}$]{4,500})/gi},
 // The same tokens as above where a name goes on in front of them, as in backup_ghp_…
 {pattern:/(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|glpat-[\w-]{20,}|npm_[A-Za-z0-9]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])|AIza[\w-]{35}|xox[abeoprs]-[A-Za-z0-9-]{10,})/g},
 {pattern:/(?<![A-Za-z0-9])sk[-_](?:ant-|proj-|live_|test_)[A-Za-z0-9_-]{20,}/g,allowed:match=>!/\d/.test(match[0])},
 // A name and its value apart: saved requests and cookies, settings lists, form fields. Either may come first.
 ...[doubleQuoted,singleQuoted,bare].map(([quote,letter]):Rule=>({pattern:re('gi',raw`(?<![\w-])(?:name|key|header)${is}["']?(?<name>${privateName})`,between,raw`\bvalue${is}${quote}(?<value>${letter}{4,8000})`),allowed:ordinaryPair})),
 ...[doubleQuoted,singleQuoted].map(([quote,letter]):Rule=>({pattern:re('gi',raw`(?<![\w-])value${is}${quote}(?<value>${letter}{4,8000})(?=${quote}\s{0,20},`,raw`[^{}\[\]]{0,200}?\b(?:name|key)${is}["']?(?<name>${privateName})${open})`),allowed:ordinaryPair})),
 // Any cookie a browser saved, whatever its name
 ...[doubleQuoted,singleQuoted].map(([quote,letter]):Rule=>({pattern:re('gi',raw`(?<![\w-])value${is}${quote}(${letter}{4,8000})(?=${quote}[^{}\[\]]{0,300}?\b(?:httpOnly|sameSite)\b)`),allowed:match=>placeholder.test(match[1]!)})),
 // ["x-api-key", "…"]
 {pattern:re('gi',raw`["']${privateName}\s{0,9}["']\s{0,5},\s{0,20}["'](?!https?:)([^\s"']{12,8000})(?=\s{0,9}["'])`),allowed:plainWord},
 // Cookie headers, curl's -b, a cookies = {…} list, and a line of a browser's cookies.txt
 {pattern:re('gi',raw`(?<![A-Za-z0-9])(?:set-)?cookie\]?${is}["'${'`'}]?((?:=\s{0,9}["'][^"'\n]{0,4000}["']|[^\r\n"'${'`'}]){1,8000})`),inside:cookieValue},
 {pattern:/(?<![\w-])(?:-b|--cookie)[\s=",]{1,9}["']?([^\r\n"'`]{1,8000})/g,allowed:awayFromCurl,inside:cookieValue},
 {pattern:re('gi',raw`(?<![A-Za-z0-9])cookies${is}\{([^{}]{1,8000})`),inside:/["'][^"'\n]{1,200}["']\s{0,5}:\s{0,9}["']([^"'\n]{4,8000})/g},
 {pattern:/\b(?:TRUE|FALSE)\s{1,2}\/\S{0,200}\s{1,2}(?:TRUE|FALSE)\s{1,2}\d{1,12}\s{1,2}\S{1,200}\s{1,2}([^\s"']{4,8000})/g},
 // curl -u user:password, and Basic in a header, which is the same
 {pattern:re('g',curlUser,raw`["'][^\s:"']{0,100}:([^"'\n]{1,500})(?=["'])`),allowed:awayFromCurl},
 {pattern:re('g',curlUser,raw`["']?[^\s:"']{0,100}:([^\s"'${'`'}$<>{}][^\s"'${'`'}]{0,500})`),allowed:awayFromCurl},
 {pattern:re('gi',`authorization${is}`,raw`["']?Basic\s{1,5}(?![a-z]+\s)([\w+/=-]{6,2000})`)},
 // A .netrc entry, on one line or several, and a line of a .pgpass
 {pattern:re('g',raw`\b(?:machine\s{1,20}\S{1,200}|default${lineBreak}login\s{1,20}\S{1,200})${lineBreak}(?:(?:login|account)\s{1,20}\S{1,200}${lineBreak}){0,2}password\s{1,20}["']?([^\s"']{1,500})`)},
 {pattern:/(?<![\w.*-])[\w.*-]{1,200}:(?:543\d|6432|\*):[\w.*-]{1,100}:[\w.*-]{1,100}:([^\s"']{1,500})/g},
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
  for(const {pattern,allowed,inside} of rules)for(const match of view.matchAll(pattern)){
   if(allowed?.(match))continue;
   const group=match.groups?.value??match[1],value=(group??match[0]).trimEnd(),start=match.index+(group===undefined?0:match[0].lastIndexOf(group));
   if(!inside)spans.push([start,start+value.length]);
   else for(const found of value.matchAll(inside)){const at=start+found.index+found[0].lastIndexOf(found[1]!);spans.push([at,at+found[1]!.trimEnd().length]);}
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
