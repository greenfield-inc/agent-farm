import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseArgs,stripVTControlCharacters} from 'node:util';
import {confirm,isCancel} from '@clack/prompts';
import {parseDocument} from 'yaml';
import {writeWhole} from './state.js';
import {registryJson} from './profile-pulled.js';
import {configurationName} from './config.js';
import {openInBrowser} from './open.js';
import {hash} from './runtime.js';
import {checkPackage,storable} from './profile-check.js';
import {compareVersions,encodePackage,fingerprint,readPluginFolder,versionPattern} from './profile-package.js';
import {describePowers,visible,type Flag,type Power,type Powers,type Words} from './profile-powers.js';
import {scanText,type Finding} from './profile-scan.js';

const usage='Use: agent-farm publish SOURCE --registry URL --notes TEXT [--publisher NAME] [--version X.Y.Z] [--yes CODE], or agent-farm publish --pull @PUBLISHER/PROFILE@X.Y.Z --reason TEXT --registry URL';
const findingLines=(findings:Finding[])=>findings.map(item=>visible(`  ${item.file}:${item.line}  ${item.kind}: ${item.text}`)).join('\n');
/** Text from the registry, safe to print. */
export const plain=(value:unknown)=>stripVTControlCharacters(String(value)).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g,'');

function localNames():string[]{
 const name=os.hostname().split('.')[0]!;
 return name.length>3&&name.toLowerCase()!=='localhost'?[name]:[];
}

function registryUrl(value:string|undefined):string{
 if(!value)throw new Error('--registry URL is required: there is no public registry yet');
 return registryAddress(value);
}
export function registryAddress(value:string):string{
 const url=new URL(value);
 if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw new Error('The registry must use https');
 return url.origin;
}

export const textLimit=5*1024*1024;
/** A registry's answer, no larger than limit however it was compressed. */
export async function registryRequest(url:string,route:string,limit:number,signal:AbortSignal,options:RequestInit={}){
 const chunks:Buffer[]=[];let size=0,ok:boolean,status:number;
 try{
  const response=await fetch(`${url}/v1/${route}`,{...options,redirect:'error',signal});({ok,status}=response);
  for await(const chunk of response.body??[]){if((size+=chunk.length)>limit)break;chunks.push(Buffer.from(chunk));}
 }catch(error){throw new Error(signal.aborted?`The registry at ${url} took too long to answer`:`Can't reach the registry at ${url}: ${((error as Error).cause as Error|undefined)?.message??(error as Error).message}`);}
 if(size>limit)throw new Error(`The registry sent more than ${limit} bytes for ${route}`);
 return {body:Buffer.concat(chunks),ok,status};
}

interface SignIn{registry:string;token:string;expires_at:string}
class Registry{
 private signIn:SignIn|undefined;
 constructor(private readonly url:string,private readonly file:string){
  if(!fs.existsSync(file))return;
  const text=fs.readFileSync(file,'utf8');
  try{
   const saved=JSON.parse(text.replace(/^\uFEFF/,''));
   if(typeof saved.registry!=='string'||typeof saved.token!=='string'||!saved.token||!Number.isFinite(Date.parse(saved.expires_at)))throw new Error();
   if(saved.registry===url&&Date.parse(saved.expires_at)>Date.now()+60_000)this.signIn=saved;
  }catch{console.error('The saved registry sign-in is invalid. Sign in again to continue.');}
 }
 private async request(method:string,route:string,body?:unknown){
  const {body:bytes,status,ok}=await registryRequest(this.url,route,textLimit,AbortSignal.timeout(60_000),{
   method,headers:{...(this.signIn?{authorization:'Bearer '+this.signIn.token}:{}),...(body===undefined?{}:{'content-type':'application/json'})},
   ...(body===undefined?{}:{body:JSON.stringify(body)})
  });
  let value:unknown;
  try{value=registryJson(bytes.toString(),route);}catch(error){if(ok)throw error;}
  return {status,value:(value&&typeof value==='object'?value:{}) as Record<string,any>};
 }
 /** A call as the signed-in person. A sign-in that ended early is renewed once. missing is the answer for a 404. */
 async call(method:string,route:string,body?:unknown,missing?:Record<string,any>):Promise<Record<string,any>>{
  if(!this.signIn)await this.start();
  let result=await this.request(method,route,body);
  if(result.status===401){this.signIn=undefined;await this.start();result=await this.request(method,route,body);}
  if(result.status===404&&missing)return missing;
  if(result.status>=400)throw new Error(plain(result.value.error??`The registry answered ${result.status}`)+(Array.isArray(result.value.findings)?'\n'+plain(findingLines(result.value.findings)):''));
  return result.value;
 }
 private async start(){
  const begun=await this.request('POST','sign-in');if(begun.status!==200)throw new Error(plain(begun.value.error??`Sign-in failed (${begun.status})`));
  const {device_code,user_code,verification_uri,expires_in}=begun.value,deadline=Date.now()+expires_in*1000;let interval=begun.value.interval as number;
  console.error(`Sign in with GitHub: open ${plain(verification_uri)} and enter ${plain(user_code)}`);
  while(Date.now()<deadline){
   await new Promise(resolve=>setTimeout(resolve,interval*1000));
   const {status,value}=await this.request('POST','sign-in/token',{device_code});
   if(status===202){interval=value.interval;continue;}
   if(status!==200)throw new Error(plain(value.error??`Sign-in failed (${status})`));
   this.signIn={registry:this.url,token:value.token,expires_at:value.expires_at};
   fs.mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});
   writeWhole(this.file,JSON.stringify(this.signIn));
   console.error(`Signed in as ${plain(value.login)}.`);return;
  }
  throw new Error('The sign-in code expired. Run the command again.');
 }
}

const plainWords=(words:Words)=>words.map(word=>typeof word==='string'?word:word.theirs).join('');
export const powerLine=({title,code,more,file}:Power)=>visible(`${plainWords(title)}${code?`: ${code}`:''}${more?`, ${plainWords(more)}`:''}${file?` (${file})`:''}`);
export const powerLines=(powers:Powers)=>describePowers(powers).map(powerLine);
export const flagLines=(flags:Flag[])=>flags.map(flag=>`  ${flag.file}:${flag.line}  ${flag.kind}`).join('\n');

/** The next version to publish: the one asked for, else plugin.yaml's when it is new, else a patch above the latest. */
export function nextVersion(requested:string|undefined,current:string,published:string[]):string{
 const latest=[...published].sort(compareVersions).at(-1);
 if(requested!==undefined&&!versionPattern.test(requested))throw new Error('--version must be three numbers, such as 1.2.0');
 if(requested&&latest&&compareVersions(requested,latest)<=0)throw new Error(`Version ${requested} must be above ${latest}, the latest one published`);
 if(requested)return requested;
 if(!latest||compareVersions(current,latest)>0)return current;
 const [major,minor,patch]=latest.split('.');return `${major}.${minor}.${Number(patch)+1}`;
}

function choosePublisher(requested:string|undefined,publishers:string[]):string{
 if(requested!==undefined){configurationName(requested,'publisher name');return requested;}
 if(publishers.length===1)return publishers[0]!;
 throw new Error(publishers.length?`Choose a publisher with --publisher: ${plain(publishers.join(', '))}`:'This account is not a member of any publisher');
}

export async function publishCommand(args:string[]){
 const {values,positionals}=parseArgs({args,allowPositionals:true,strict:true,options:{
  'config-root':{type:'string',default:path.join(os.homedir(),'.config/agent-farm')},registry:{type:'string'},publisher:{type:'string'},version:{type:'string'},notes:{type:'string'},yes:{type:'string'},pull:{type:'string'},reason:{type:'string'}
 }});
 const registry=new Registry(registryUrl(values.registry),path.join(path.resolve(values['config-root']!),'registry-sign-in.json'));
 if(values.pull!==undefined){
  const match=/^(@[a-z0-9_-]+\/[a-z0-9_-]+)@(\d+\.\d+\.\d+)$/.exec(values.pull);if(!match||!values.reason||positionals.length!==1)throw new Error(usage);
  await registry.call('POST',`profiles/${match[1]}/versions/${match[2]}/pull`,{reason:values.reason});
  console.log(`Pulled ${values.pull}. Nobody can download it now; it joins the signed list the next time the list is signed.`);return;
 }
 if(positionals.length!==2||!values.notes?.trim()||values.reason!==undefined)throw new Error(usage);
 const source=path.resolve(positionals[1]!),names=localNames(),files=readPluginFolder(source),checked=checkPackage(files,names);
 const findings=[...checked.findings,...scanText('--notes',storable(values.notes),names)];
 if(findings.length)throw new Error(`Nothing was uploaded. Remove these private things first:\n${findingLines(findings)}`);

 const publisher=choosePublisher(values.publisher,(await registry.call('GET','me')).publishers),profile=`@${publisher}/${checked.name}`;
 const published=(await registry.call('GET',`profiles/${profile}`,undefined,{versions:[]})).versions as Array<{version:string}>,version=nextVersion(values.version,checked.version,published.map(item=>item.version));
 const manifest=files.find(file=>file.path==='plugin.yaml')!,document=parseDocument(manifest.content.toString('utf8'));
 if(version!==checked.version){document.set('version',version);manifest.content=Buffer.from(document.toString());}
 const bytes=encodePackage(files),print=fingerprint(bytes),code=hash(JSON.stringify([registryUrl(values.registry),profile,version,values.notes,print])).slice(0,12);

 console.log([
  `${profile} ${version}, to ${registryUrl(values.registry)}`,`Notes: ${values.notes.split('\n').map(visible).join('\n')}`,`Fingerprint: ${print}`,'',
  `These ${files.length} files leave this computer:`,...files.map(file=>`  ${file.path}  ${file.content.length} bytes`),'',
  'What it can do on a computer that installs it:',...powerLines(checked.powers).map(line=>'  '+line),
  ...(checked.flags.length?['','Whoever approves the release will be shown:',flagLines(checked.flags)]:[]),'',
 ].join('\n'));
 if(values.yes!==undefined){if(values.yes!==code)throw new Error(`Nothing was uploaded. --yes ${values.yes} does not match what would be sent now; the code for the above is ${code}`);}
 else if(process.stdin.isTTY&&process.stdout.isTTY){const answer=await confirm({message:`Upload ${profile} ${version}?`,initialValue:false});if(isCancel(answer)||!answer){console.log('Nothing was uploaded.');return;}}
 else{console.log(`Nothing was uploaded. To upload exactly this, run the command again with --yes ${code}`);return;}

 const result=await registry.call('POST',`profiles/${profile}/versions`,{notes:values.notes,package:JSON.parse(bytes.toString())});
 if(result.fingerprint!==print)throw new Error(`The registry stored ${plain(result.fingerprint)}, not ${print}. Pull ${profile}@${version} and report this.`);
 if(version!==checked.version)fs.writeFileSync(path.join(source,'plugin.yaml'),manifest.content);
 // Built here, not taken from the registry's answer, so an answer can't send the person elsewhere.
 const page=`${registryUrl(values.registry)}/approve/${profile}/${version}`;
 console.log(`Uploaded ${profile} ${version}. It passed the registry's checks. Nobody can install it until you approve it with your passkey:\n${page}`);
 if(values.yes===undefined&&await confirm({message:'Open that page now?'})===true)openInBrowser(page);
}
