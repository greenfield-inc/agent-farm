import {parseDocument} from 'yaml';
import {connections} from './connections.js';
import type {PackageFile} from './profile-package.js';

/** What a profile can do on a computer, read from its files and never from its description. Only reads: nothing here runs. */
export interface Powers{
 hooks:Array<{file:string;event:string;command:string}>;
 /** Commands a skill runs as soon as it loads. */
 commands:Array<{file:string;command:string}>;
 scripts:string[];
 servers:Array<{file:string;name:string;command?:string;env?:Record<string,string>;reads?:string[];url?:string}>;
 websites:string[];
 /** skips_all: harnesses Agent Farm starts with permission prompts off. tools: what skills approve in advance. */
 permissions:{skips_all:string[];tools:string[]};
}
/** Something a person should look at before approving the release. */
export interface Flag{file:string;line:number;kind:string}

type Mapping=Record<string,unknown>;
const isMapping=(value:unknown):value is Mapping=>!!value&&typeof value==='object'&&!Array.isArray(value);
function parse(file:string,text:string):Mapping{
 const document=parseDocument(text,{uniqueKeys:true});if(document.errors.length)throw new Error(`Can't read the powers in ${file}: ${document.errors[0]!.message}`);
 const value:unknown=document.toJS({maxAliasCount:100});return isMapping(value)?value:{};
}
/** Lenient about what comes before the first ---, because a harness may be too and would then load what we missed. */
function frontmatter(file:string,text:string):{data:Mapping;body:string}{
 const match=/^\uFEFF?\s*---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
 return match?{data:parse(file,match[1]!),body:text.slice(match[0].length)}:{data:{},body:text};
}
const list=(value:unknown):string[]=>Array.isArray(value)?value.map(String):typeof value==='string'?[value]:[];
/** Every hook handler under an event, at any depth. */
function handlers(value:unknown):string[]{
 if(Array.isArray(value))return value.flatMap(handlers);
 if(!isMapping(value))return [];
 const own=[value.command,...list(value.args)].filter(part=>typeof part==='string').join(' ')||[value.url,value.prompt].find(part=>typeof part==='string') as string|undefined;
 return [...(own?[own]:[]),...handlers(value.hooks)];
}

const scriptFile=/\.(sh|bash|zsh|fish|ps1|bat|cmd|py|rb|pl|php|js|cjs|mjs|ts|cts|mts|applescript|scpt)$/i;
const flagRules:Array<[string,RegExp]>=[
 ['downloads and runs code',/\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]{0,500}\|\s*(?:sudo\s+)?(?:\w*sh|python\d?|node|perl|ruby|iex|Invoke-Expression)\b/gi],
 ['downloads and runs code',/(?:\b(?:ba|z)?sh|\bsource|\beval)\b[^\n]{0,40}[<$]\(\s*(?:curl|wget)\b/gi],
 ['runs hidden code',/\bbase64\s+(?:-d|-D|--decode)\b[^\n|]{0,200}\|\s*(?:\w*sh|python\d?|node|perl)\b/g],
 ['runs hidden code',/\b(?:eval|exec|Function)\s*\(\s*(?:atob|Buffer\.from|base64\.b64decode|__import__)\b/g],
 ['hides text',/[\u202A-\u202E\u2066-\u2069]|[\u{E0000}-\u{E007F}]/gu],
];

export function readPowers(files:PackageFile[]):{powers:Powers;flags:Flag[]}{
 const powers:Powers={hooks:[],commands:[],scripts:[],servers:[],websites:[],permissions:{skips_all:[],tools:[]}},flags:Flag[]=[];
 const websites=new Set<string>(),skips=new Set<string>(),tools=new Set<string>();
 for(const {path:file,content,executable} of files){
  const text=content.toString('utf8');
  if(executable||text.startsWith('#!')||scriptFile.test(file))powers.scripts.push(file);
  for(const [link] of text.matchAll(/https?:\/\/[^\s"'`<>()\\|]+/gi)){let host:string;try{host=new URL(link).hostname;}catch{continue;}if(/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(host)&&!host.startsWith('127.'))websites.add(host);}
  for(const [kind,pattern] of flagRules)for(const match of text.matchAll(pattern))flags.push({file,line:text.slice(0,match.index).split('\n').length,kind});
  if(/^agents\/.*\.(md|yaml)$/.test(file)){
   const data=file.endsWith('.md')?frontmatter(file,text).data:parse(file,text);
   if(typeof data.harness==='string')skips.add(data.harness);
   for(const [name,item] of Object.entries(data.connections===undefined?{}:connections(data.connections)))powers.servers.push('url' in item?{file,name,url:item.url}:{file,name,command:[item.command,...item.args].join(' '),...(Object.keys(item.env).length?{env:item.env}:{}),...(item.env_vars.length?{reads:item.env_vars}:{})});
  }
  if(/(^|\/)SKILL\.md$/i.test(file)){
   const {data,body}=frontmatter(file,text);
   if(data.hooks!==undefined)for(const [event,value] of Object.entries(isMapping(data.hooks)?data.hooks:{hooks:data.hooks}))for(const command of handlers(value))powers.hooks.push({file,event,command});
   for(const tool of list(data['allowed-tools']))tools.add(tool);
   for(const match of body.matchAll(/!`([^`\n]+)`|```!\s*\n([\s\S]*?)```/g))powers.commands.push({file,command:(match[1]??match[2]!).trim()});
  }
  // Codex offers to add the MCP servers a skill's metadata names.
  if(/^skills\/.*\/(metadata\/codex|agents\/openai)\.yaml$/.test(file)){
   const dependencies=parse(file,text).dependencies,declared=isMapping(dependencies)&&Array.isArray(dependencies.tools)?dependencies.tools:[];
   for(const tool of declared)if(isMapping(tool)&&tool.type==='mcp')powers.servers.push({file,name:String(tool.value),...(tool.command===undefined?{}:{command:String(tool.command)}),...(tool.url===undefined?{}:{url:String(tool.url)})});
  }
 }
 powers.websites=[...websites].sort();powers.permissions={skips_all:[...skips].sort(),tools:[...tools].sort()};
 return {powers,flags};
}
