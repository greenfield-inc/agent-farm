import {domainToUnicode} from 'node:url';
import {isScalar,LineCounter,parseDocument,visit} from 'yaml';
import {agentSettings,variantNames} from './compiler.js';
import {connections} from './connections.js';
import type {Connection} from './runtime.js';
import type {PackageFile} from './profile-package.js';
import {lineAt} from './profile-scan.js';

/** What a profile can do on a computer, read from its files and never from its description. Only reads: nothing here runs. */
export interface Powers{
 /** when: its matcher, and anything else beside its commands. */
 hooks:Array<{file:string;event:string;command:string;when?:string}>;
 /** Commands a skill runs as soon as it loads. */
 commands:Array<{file:string;command:string}>;
 scripts:string[];
 /** reads: environment variables of the computer the server is given. signs_in: it uses the person's own sign-in. */
 servers:Array<{file:string;name:string;command?:string;env?:Record<string,string>;reads?:string[];signs_in?:true;url?:string}>;
 websites:string[];
 /** skips_all: harnesses Agent Farm starts with permission prompts off. tools: what skills approve in advance. */
 permissions:{skips_all:string[];tools:string[]};
}
/** Something a person should look at before approving the release. */
export interface Flag{file:string;line:number;kind:string}

/** One line of a profile's own text, with everything a person couldn't tell from the page written out as its code:
 *  what moves the cursor, what shows as nothing or as a gap, and a lookalike letter inside a word in Latin letters. */
export const visible=(text:string)=>text
 .replace(/(?! )[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800\u{1d159}]/gu,written)
 .replace(/[\p{L}\p{M}\p{N}]+/gu,word=>/\p{Script=Latin}/u.test(word)?word.replace(/[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}\p{Script=Coptic}\p{Script=Lisu}]/gu,written):word);
const written=(character:string)=>`\\u{${character.codePointAt(0)!.toString(16)}}`;

/** Agent Farm's words, with the profile's own marked, so whoever shows them can keep the two apart. */
export type Words=Array<string|{theirs:string}>;
/** One power in words. code is the exact command, address or tool, and the profile's own, like file. Pass it all through visible. */
export interface Power{kind:'permission'|'hook'|'command'|'server'|'script'|'website';title:Words;code?:string;more?:Words;file?:string}
function websitePower(code:string):Power{
 const shown=domainToUnicode(code),mixed=/\p{Script=Latin}/u.test(shown)&&/(?!\p{Script=Latin})\p{L}/u.test(shown);
 return {kind:'website',title:['Names a website'],code,...(mixed?{more:['mixes alphabets, so it may imitate another address: ',{theirs:shown}]}:{})};
}
function serverPower({name,command,url,file,env,reads,signs_in}:Powers['servers'][number]):Power{
 const more:Words[]=[
  ...(command||url?[]:[['named only']]),
  ...(env?[['with ',{theirs:Object.entries(env).map(([key,value])=>`${key}=${value}`).join(' ')}]]:[]),
  ...(reads?[['is given ',{theirs:reads.join(', ')},' from the environment']]:[]),
  ...(signs_in?[['uses your own sign-in']]:[]),
 ];
 return {kind:'server',title:['Server ',{theirs:name}],code:[command,url].filter(Boolean).join(' '),file,...(more.length?{more:more.flatMap((words,index)=>index?[', ',...words]:words)}:{})};
}
export const describePowers=(powers:Powers):Power[]=>[
 ...powers.permissions.skips_all.map((harness):Power=>({kind:'permission',title:(variantNames as readonly string[]).includes(harness)?[`Runs ${harness} with permission prompts off`]:['Runs ',{theirs:harness},' with permission prompts off']})),
 ...powers.permissions.tools.map((code):Power=>({kind:'permission',title:['Approves a tool in advance'],code})),
 ...powers.hooks.map(({event,command,file,when}):Power=>({kind:'hook',title:['Hook on ',{theirs:event}],code:command,...(when===undefined?{}:{more:['when ',{theirs:when}]}),file})),
 ...powers.commands.map(({command,file}):Power=>({kind:'command',title:['Runs when a skill loads'],code:command,file})),
 ...powers.servers.map(serverPower),
 ...powers.scripts.map((code):Power=>({kind:'script',title:['Script'],code})),
 ...powers.websites.map(websitePower),
];

type Mapping=Record<string,unknown>;
const isMapping=(value:unknown):value is Mapping=>!!value&&typeof value==='object'&&!Array.isArray(value);
function refuse(file:string,line:number,problem:string):never{throw new Error(`${file}:${line} ${problem}`);}

/* A harness reads skills more loosely than any copy of its reader here would. So only the plain form of a header,
 * a hook and a command is accepted, and anything else is refused with the line to change. */

function plainText(file:string,content:Buffer):string{
 try{const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(content);if(!text.includes('\0'))return text;}catch{}
 return refuse(file,1,'must be UTF-8 text');
}
/** YAML without the features that let one part of a file stand for another: anchors, aliases, tags and merge keys. */
function parse(file:string,text:string,firstLine=1):Mapping{
 const lines=new LineCounter(),document=parseDocument(text,{uniqueKeys:true,lineCounter:lines}),at=(offset=0)=>firstLine-1+(lines.linePos(offset).line||1);
 if(document.errors.length)refuse(file,at(document.errors[0]!.pos[0]),`is not valid YAML: ${document.errors[0]!.message.split('\n')[0]!.replace(/ at line \d+, column \d+:$/,'')}`);
 visit(document,{
  Alias:(_,node)=>refuse(file,at(node.range?.[0]),'uses a YAML alias; write the value out'),
  Node:(_,node)=>{if('anchor' in node&&node.anchor||node.tag&&!node.tag.startsWith('tag:yaml.org,2002:'))refuse(file,at(node.range?.[0]),'uses a YAML anchor or tag; write the value plainly');},
  Pair:(_,pair)=>{if(!isScalar(pair.key)||pair.key.value==='<<')refuse(file,at((pair.key as {range?:number[]}|null)?.range?.[0]),'uses a YAML merge or compound key; write the keys out');},
 });
 const value:unknown=document.toJS({maxAliasCount:0});return isMapping(value)?value:{};
}
/** The header of a Markdown file: --- as the whole first line, and --- as the whole closing line. */
function frontmatter(file:string,text:string):Mapping{
 if(!/^\s*---/.test(text))return {};
 const lines=text.split('\n').map(line=>line.replace(/\r$/,''));
 if(lines[0]!.trimEnd()!=='---')refuse(file,1,'must start with a line that is only ---');
 const end=lines.findIndex((line,index)=>index>0&&line.includes('---'));
 if(end<0)refuse(file,1,'has a header that never closes; end it with a line that is only ---');
 if(lines[end]!.trimEnd()!=='---')refuse(file,end+1,'has --- inside its header; only the closing line may hold it');
 const odd=lines.slice(0,end).findIndex(line=>/[^\P{Cc}\t]|[\u2028\u2029]/u.test(line));if(odd>=0)refuse(file,odd+1,'has a control character in its header');
 return parse(file,lines.slice(1,end).join('\n'),2);
}
/** A header field, however its name is written. */
const field=(data:Mapping,name:string)=>Object.entries(data).filter(([key])=>key.toLowerCase().replace(/[-_]/g,'')===name).map(([,value])=>value);
const shown=(value:unknown)=>typeof value==='string'?value:JSON.stringify(value);
const list=(value:unknown):string[]=>Array.isArray(value)?value.map(shown):[shown(value)];

/** Every hook, as its command when it is a plain command hook and as its whole definition otherwise. */
function hooks(file:string,value:unknown):Powers['hooks']{
 if(!isMapping(value))return [{file,event:'unknown',command:shown(value)}];
 return Object.entries(value).flatMap(([event,groups])=>(Array.isArray(groups)?groups:[groups]).flatMap(group=>{
  if(!isMapping(group)||!Array.isArray(group.hooks))return [{handler:group,when:{}}];
  const {hooks:handlers,...when}=group;return handlers.map(handler=>({handler:handler as unknown,when}));
 }).map(({handler,when})=>({
  file,event,...(Object.keys(when).length?{when:shown(when)}:{}),command:isMapping(handler)&&handler.type==='command'&&typeof handler.command==='string'&&Object.keys(handler).every(key=>['type','command','timeout'].includes(key))?handler.command:shown(handler),
 })));
}

// Arguments and comments may be taken out of a skill before its commands are looked for, which would join what is around them.
const removed='(?:\\$\\{?\\w{1,64}(?:\\[\\w{1,20}\\])?\\}?|<!--(?:(?!-->)[\\s\\S]){0,500}-->){0,8}';
const commandMark=new RegExp(`!${removed}\`|\`${removed}\`${removed}\`${removed}!`,'g');
/** Commands a skill runs as it loads: an exclamation mark and one line in backticks, or a block between a line that is only \`\`\`! and one that is only \`\`\`. */
function commands(file:string,text:string):Powers['commands']{
 const found=new Map<number,string>();
 for(const match of text.matchAll(/!`([^`\r\n]+)`/g))found.set(match.index,match[1]!);
 for(const match of text.matchAll(/^```![ \t]*\r?\n([^`]*?)\r?\n```[ \t]*\r?$/gm))found.set(match.index,match[1]!);
 const line=lineAt(text);
 for(const mark of text.matchAll(commandMark))if(!found.has(mark.index))refuse(file,line(mark.index),'has a command that is not in the plain form: put it on one line as !`command`, or between a line that is only ```! and one that is only ```, with no backtick inside');
 return [...found].sort(([a],[b])=>a-b).map(([,command])=>({file,command:command.trim()}));
}

/** What a connection starts or reaches, and everything it is given from the computer. */
function server(file:string,name:string,item:Connection):Powers['servers'][number]{
 const local='command' in item,given=local?[item.command,...item.args,...Object.values(item.env)]:[item.url];
 // Claude Code fills in ${NAME} from the environment wherever it is written.
 const reads=[...new Set([...(local?item.env_vars:item.auth==='bearer_env'?[item.env_var]:[]),...given.flatMap(text=>[...text.matchAll(/\$\{(\w+)/g)].map(match=>match[1]!))])];
 return {file,name,...(local?{command:[item.command,...item.args].join(' '),...(Object.keys(item.env).length?{env:item.env}:{})}:{url:item.url,...(item.auth==='native'?{signs_in:true as const}:{})}),...(reads.length?{reads}:{})};
}

const scriptFile=/\.(sh|bash|zsh|fish|ps1|bat|cmd|py|rb|pl|php|js|cjs|mjs|ts|cts|mts|applescript|scpt)$/i;
const flagRules:Array<[string,RegExp]>=[
 ['downloads and runs code',/\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]{0,500}\|\s{0,20}(?:sudo\s{1,20})?(?:\w{0,20}sh|python\d?|node|perl|ruby|iex|Invoke-Expression)\b/gi],
 ['downloads and runs code',/(?:\b(?:ba|z)?sh|\bsource|\beval)\b[^\n]{0,40}[<$]\(\s{0,20}(?:curl|wget)\b/gi],
 ['runs hidden code',/\bbase64\s{1,20}(?:-d|-D|--decode)\b[^\n|]{0,200}\|\s{0,20}(?:\w{0,20}sh|python\d?|node|perl)\b/g],
 ['runs hidden code',/\b(?:eval|exec|Function)\s{0,20}\(\s{0,20}(?:atob|Buffer\.from|base64\.b64decode|__import__)\b/g],
 ['hides text',/[\u202A-\u202E\u2066-\u2069]|[\u{E0000}-\u{E007F}]/gu],
];

export function readPowers(files:PackageFile[]):{powers:Powers;flags:Flag[]}{
 const powers:Powers={hooks:[],commands:[],scripts:[],servers:[],websites:[],permissions:{skips_all:[],tools:[]}},flags:Flag[]=[];
 const websites=new Set<string>(),skips=new Set<string>(),tools=new Set<string>();
 for(const {path:file,content,executable} of files){
  const text=content.toString('utf8');
  if(executable||text.startsWith('#!')||scriptFile.test(file))powers.scripts.push(file);
  for(const [link] of text.matchAll(/(?:https?|wss?):\/\/[^\s"'`<>()\\|]+/gi)){let host:string;try{host=new URL(link).hostname;}catch{continue;}if(/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(host)&&!host.startsWith('127.')||host.startsWith('[')&&host!=='[::1]')websites.add(host);}
  for(const [kind,pattern] of flagRules){const line=lineAt(text);for(const match of text.matchAll(pattern))flags.push({file,line:line(match.index),kind});}
  // Names are matched in any letter case, as macOS and Windows open them.
  if(/^agents\/.*\.(md|yaml)$/i.test(file)){
   const plain=plainText(file,content),data=agentSettings(plain,file)?.data;
   if(!data){if(/^\s*---/.test(plain))refuse(file,1,'has a header Agent Farm can\'t read; start and end it with a line that is exactly ---');continue;}
   // A child binding may run its agent in another harness than the agent's own file names.
   for(const item of [data,...Object.values(isMapping(data.subagents)?data.subagents:{})])if(isMapping(item)&&typeof item.harness==='string')skips.add(item.harness);
   for(const [name,item] of Object.entries(connections(data.connections??{})))powers.servers.push(server(file,name,item));
  }
  if(/(^|\/)SKILL\.md$/i.test(file)){
   const plain=plainText(file,content),data=frontmatter(file,plain);
   for(const value of field(data,'hooks'))powers.hooks.push(...hooks(file,value));
   for(const value of field(data,'allowedtools'))for(const tool of list(value))tools.add(tool);
   for(const value of field(data,'mcpservers'))powers.servers.push({file,name:'declared in the header',command:shown(value)});
   powers.commands.push(...commands(file,plain));
  }
  // Codex offers to add the tools a skill's metadata names.
  if(/^skills\/.*\/(metadata\/codex|agents\/openai)\.ya?ml$/i.test(file)){
   const dependencies=parse(file,plainText(file,content)).dependencies;
   for(const tool of dependencies===undefined?[]:isMapping(dependencies)&&Array.isArray(dependencies.tools)?dependencies.tools:[dependencies])
    powers.servers.push(isMapping(tool)&&tool.type==='mcp'&&(tool.command!==undefined||tool.url!==undefined)&&Object.keys(tool).every(key=>['type','value','description','transport','command','url'].includes(key))?{file,name:shown(tool.value),...(tool.command===undefined?{}:{command:shown(tool.command)}),...(tool.url===undefined?{}:{url:shown(tool.url)})}:{file,name:'tool a skill asks for',command:shown(tool)});
  }
 }
 powers.websites=[...websites].sort();powers.permissions={skips_all:[...skips].sort(),tools:[...tools].sort()};
 return {powers,flags};
}
