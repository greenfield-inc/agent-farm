import {envFile} from './history-secrets.js';

export interface Message{role:'user'|'assistant'|'tool';at:string;text:string}
type Data=Record<string,any>;
const object=(value:unknown):value is Data=>!!value&&typeof value==='object'&&!Array.isArray(value);
const words=(value:unknown)=>typeof value==='string'?value:JSON.stringify(value)??'';
/** The text of a content list; what isn't text, such as a picture, is named. */
const textOf=(content:unknown):string=>typeof content==='string'?content:Array.isArray(content)?content.filter(object).map(part=>typeof part.text==='string'?part.text:`[${part.type}]`).join('\n'):content===undefined||content===null?'':words(content);

/** What one line of Claude Code's or Codex's own transcript says. A message's number is its place, so this must give the same
 *  messages for the same line every time. Reasoning, instructions and bookkeeping aren't messages; the raw lines keep them. */
export function messagesOf(line:string):{agent:'claude'|'codex';at:string;model?:string;env?:string;messages:Message[]}|undefined{
 let row:unknown;try{row=JSON.parse(line);}catch{return undefined;}
 if(!object(row)||typeof row.timestamp!=='string'||!/^\d{4}-\d\d-\d\dT/.test(row.timestamp)||Number.isNaN(Date.parse(row.timestamp)))return undefined;
 const at=row.timestamp,messages:Message[]=[],add=(role:Message['role'],text:string)=>{if(text.trim())messages.push({role,at,text});};
 if(object(row.payload)){
  const p=row.payload,type=String(p.type);
  if(row.type==='response_item'){
   if(type==='message'&&p.role==='assistant')add('assistant',textOf(p.content));
   // Codex sends AGENTS.md and its surroundings as the person's messages too.
   else if(type==='message'&&p.role==='user'){const text=textOf(p.content);if(!/^(<[a-z_]+[\s>]|# AGENTS\.md)/i.test(text))add('user',text);}
   else if(type.endsWith('_call'))add('tool',`${p.name??type}: ${words(p.arguments??p.input??p.action??'')}`);
   else if(type.endsWith('_call_output'))add('tool',textOf(object(p.output)&&p.output.content!==undefined?p.output.content:p.output));
  }
  return {agent:'codex',at,...(row.type==='turn_context'&&typeof p.model==='string'?{model:p.model}:{}),messages};
 }
 if(!object(row.message)||row.isMeta||row.isSidechain||(row.type!=='user'&&row.type!=='assistant'))return undefined;
 const {content,model}=row.message;let env='';
 if(typeof content==='string')add(row.type,content);
 else for(const part of Array.isArray(content)?content.filter(object):[]){
  if(part.type==='text')add(row.type,words(part.text));
  else if(part.type==='tool_use'){
   add('tool',`${part.name}: ${words(part.input)}`);
   // Claude writes this line before the file is there.
   if(envFile.test(String(part.input?.file_path).split(/[\\/]/).pop()!))env+=`${part.input.content??part.input.new_string??''}\n`;
  }
  else if(part.type==='tool_result')add('tool',textOf(part.content));
 }
 return {agent:'claude',at,...(typeof model==='string'&&model!=='<synthetic>'?{model}:{}),...(env?{env}:{}),messages};
}
