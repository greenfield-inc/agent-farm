import fs from 'node:fs';
import path from 'node:path';
import {files,hash} from './runtime.js';
import {pluginSections} from './plugins.js';

/** What agent-farm publish sends and the registry stores: plugin.yaml and the five plugin sections as one JSON
 *  document. Unlike tar or zip it can't express a link, a device or a compressed bomb. The registry service shares
 *  this file, so both sides produce the same bytes and the same fingerprint. */
export interface PackageFile{path:string;executable:boolean;content:Buffer}
export const packageLimits={files:2000,fileBytes:1024*1024,totalBytes:10*1024*1024,pathLength:200};
/** Three plain numbers without leading zeros, so one version has one spelling. */
export const versionPattern=/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
export function compareVersions(a:string,b:string):number{
 const left=a.split('.').map(Number),right=b.split('.').map(Number);
 return left[0]!-right[0]!||left[1]!-right[1]!||left[2]!-right[2]!;
}

const segment=/^[A-Za-z0-9_][A-Za-z0-9._ ()@+[\]-]*$/,reserved=/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
function pathProblem(name:string):string|undefined{
 const parts=name.split('/');
 if(name.length>packageLimits.pathLength)return 'is too long';
 if(parts.some(part=>!segment.test(part)||/[. ]$/.test(part)||reserved.test(part)))return 'has a hidden, parent or unsupported file name';
 if(name!=='plugin.yaml'&&(parts.length<2||!pluginSections.includes(parts[0]!)))return `is outside plugin.yaml and ${pluginSections.join(', ')}`;
}

/** Refuses anything that could land outside the folder, overwrite another entry, or exceed the limits. Returns the files in their one stored order. */
export function checkFiles(input:PackageFile[]):PackageFile[]{
 if(input.length>packageLimits.files)throw new Error(`Too many files: ${input.length}, at most ${packageLimits.files}`);
 let total=0;const seen=new Map<string,string>();
 for(const file of input){
  const problem=pathProblem(file.path);if(problem)throw new Error(`File ${JSON.stringify(file.path.slice(0,packageLimits.pathLength))} ${problem}`);
  if(file.content.length>packageLimits.fileBytes)throw new Error(`File ${file.path} is over ${packageLimits.fileBytes} bytes`);
  if((total+=file.content.length)>packageLimits.totalBytes)throw new Error(`The profile is over ${packageLimits.totalBytes} bytes`);
  // macOS and Windows ignore case, so two spellings of one file or folder would collide there.
  const parts=file.path.split('/');
  for(let depth=1;depth<=parts.length;depth++){
   const prefix=parts.slice(0,depth).join('/'),kind=depth===parts.length?'file:':'folder:',key=prefix.toLowerCase(),known=seen.get(key);
   if(known!==undefined&&(known!==kind+prefix||kind==='file:'))throw new Error(`File ${file.path} collides with another entry`);
   seen.set(key,kind+prefix);
  }
 }
 if(!seen.has('plugin.yaml'))throw new Error('plugin.yaml is missing');
 return [...input].sort((a,b)=>a.path<b.path?-1:1);
}

export function encodePackage(input:PackageFile[]):Buffer{
 return Buffer.from(JSON.stringify({schema:1,files:checkFiles(input).map(file=>({path:file.path,executable:file.executable,content:file.content.toString('base64')}))}));
}

export function decodePackage(value:unknown):PackageFile[]{
 const entries=(value as {files?:unknown}|null)?.files;
 if((value as {schema?:unknown}|null)?.schema!==1||!Array.isArray(entries))throw new Error('Expected a profile package with schema 1');
 if(entries.length>packageLimits.files)throw new Error(`Too many files: ${entries.length}, at most ${packageLimits.files}`);
 return checkFiles(entries.map(entry=>{
  if(!entry||typeof entry!=='object'||Object.keys(entry).sort().join()!=='content,executable,path'||typeof entry.path!=='string'||typeof entry.executable!=='boolean'||typeof entry.content!=='string')throw new Error('Each file needs exactly path, executable and content');
  const content=Buffer.from(entry.content,'base64');if(content.toString('base64')!==entry.content)throw new Error('File content must be base64');
  return {path:entry.path,executable:entry.executable,content};
 }));
}

export const fingerprint=(bytes:Buffer)=>'sha256:'+hash(bytes);

const systemFiles=new Set(['.DS_Store','Thumbs.db','desktop.ini']);
export function readPluginFolder(root:string):PackageFile[]{
 const sources=[path.join(root,'plugin.yaml'),...pluginSections.map(section=>path.join(root,section)).filter(folder=>fs.existsSync(folder)).flatMap(folder=>files(folder))].filter(file=>!systemFiles.has(path.basename(file)));
 return checkFiles(sources.map(source=>{
  const status=fs.lstatSync(source);if(!status.isFile())throw new Error(`Not a regular file: ${source}`);
  return {path:path.relative(root,source).split(path.sep).join('/'),executable:(status.mode&0o111)!==0,content:fs.readFileSync(source)};
 }));
}

/** Writes checked files into an empty folder. */
export function writePackage(input:PackageFile[],root:string){
 for(const file of checkFiles(input)){const target=path.join(root,file.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,file.content,{flag:'wx',mode:file.executable?0o755:0o644});}
}
