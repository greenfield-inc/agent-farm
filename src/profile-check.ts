import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseDocument} from 'yaml';
import {validatePlugin} from './plugins.js';
import {versionPattern,writePackage,type PackageFile} from './profile-package.js';
import {readPowers,type Flag,type Powers} from './profile-powers.js';
import {scanText,type Finding} from './profile-scan.js';

export interface CheckedPackage{name:string;version:string;title:string;description:string;powers:Powers;flags:Flag[];findings:Finding[]}

function displayText(value:unknown,field:string,limit:number,fallback:string):string{
 if(value===undefined)return fallback;
 if(typeof value!=='string'||!value.trim()||value.length>limit||/[\u0000-\u001f\u007f]/.test(value))throw new Error(`plugin.yaml ${field} must be one line of text, at most ${limit} characters`);
 return value;
}

/** Refuses text a database can't store: a NUL character, or half of a surrogate pair. */
export function storable<T>(value:T):T{
 JSON.stringify(value,(_,item)=>{if(typeof item==='string'&&/\0|\p{Surrogate}/u.test(item))throw new Error('Text can\'t hold a NUL or an incomplete character');return item;});
 return value;
}

/** Everything checked about a package, on the publisher's computer and again in the registry. It parses the files and
 *  resolves the profiles they declare; it runs, builds and installs nothing from them. */
export function checkPackage(files:PackageFile[],localNames:string[]=[],temporary=os.tmpdir()):CheckedPackage{
 const findings=files.flatMap(file=>[...scanText(file.path,file.path,localNames),...scanText(file.path,file.content.toString('utf8'),localNames)]).slice(0,200);
 const root=fs.realpathSync(fs.mkdtempSync(path.join(temporary,'agent-farm-package-')));
 try{
  writePackage(files,root);
  const {info}=validatePlugin(root),manifest=parseDocument(fs.readFileSync(path.join(root,'plugin.yaml'),'utf8')).toJS() as Record<string,unknown>;
  if(!versionPattern.test(info.version))throw new Error(`Version ${info.version} must be three numbers without leading zeros`);
  return storable({name:info.name,version:info.version,title:displayText(manifest.title,'title',80,info.name),description:displayText(manifest.description,'description',1000,''),...readPowers(files),findings});
 }catch(error){throw new Error((error instanceof Error?error.message:String(error)).replaceAll(root+path.sep,'').replaceAll(root,'the profile').replace(/[^\P{C}\n]/gu,''));}
 finally{fs.rmSync(root,{recursive:true,force:true});}
}
