import {resolveWorkspace,noWorkspace,generatedHint,type ResolvedWorkspace} from './workspaces.js';
import {assertWorkspaceTrust} from './runtime.js';
import {connections} from './connections.js';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {parseDocument} from 'yaml';
import {skillFiles} from './skill-layout.js';
import {configurationName,loadHostSettings,namespaces,qualifiedName,type Namespace} from './config.js';
import {canonical,childPrompt,codexChildToml,command,execute,type LaunchLink,agyPrompt,claudeConnection,codexConnection,connectionName,harnessNames,opencodeConfig,toml,files,fileMap,hash,verify,referencesNote,validateModel,type Agent,type ArgumentDefinition,type Connection,type Manifest,type ModelSource} from './runtime.js';
export {command,execute};

function mapping(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Expected a YAML mapping');return value as Record<string,unknown>;}
function fields(data:Record<string,unknown>,allowed:string[]){const extra=Object.keys(data).filter(k=>!allowed.includes(k));if(extra.length)throw new Error('Unsupported prototype fields: '+extra.join(', '));}
function argumentDefinitions(value:unknown):Record<string,ArgumentDefinition>{const result:Record<string,ArgumentDefinition>=Object.create(null);for(const [key,input] of Object.entries(mapping(value))){configurationName(key);const item=mapping(input);fields(item,['values','type','default','description']);if(item.description!==undefined&&typeof item.description!=='string')throw new Error(`Argument ${key} description must be text`);if(item.default!==undefined&&typeof item.default!=='string')throw new Error(`Argument ${key} default must be text`);if(item.values!==undefined){if(item.type!==undefined)throw new Error(`Argument ${key} must use either values or type, not both`);if(!Array.isArray(item.values)||!item.values.length||item.values.some(v=>typeof v!=='string')||new Set(item.values).size!==item.values.length)throw new Error(`Argument ${key} values must be a nonempty unique list of strings`);if(item.default!==undefined&&!item.values.includes(item.default))throw new Error(`Argument ${key} default ${JSON.stringify(item.default)} is not accepted; accepted: ${item.values.join(', ')}`);result[key]={values:item.values as string[],...(item.default===undefined?{}:{default:item.default as string}),...(item.description===undefined?{}:{description:item.description as string})};}else{if(item.type!=='string'&&item.type!=='path')throw new Error(`Argument ${key} requires values or type: string|path`);result[key]={type:item.type,...(item.default===undefined?{}:{default:item.default as string}),...(item.description===undefined?{}:{description:item.description as string})};}}return result;}
function acceptedArguments(definitions:Record<string,ArgumentDefinition>){const entries=Object.entries(definitions).map(([key,item])=>item.values?`${key} (${item.values.join('|')})`:`${key} (${item.type})`);return entries.length?entries.join(', '):'none';}
function resolvedArguments(agent:string,definitions:Record<string,ArgumentDefinition>,input:unknown):Record<string,string>{const result=Object.fromEntries(Object.entries(definitions).flatMap(([key,item])=>item.default===undefined?[]:[[key,item.default]]));for(const [key,value] of Object.entries(mapping(input))){const item=definitions[key];if(!item)throw new Error(`Agent ${agent} does not declare argument ${key}; accepted arguments: ${acceptedArguments(definitions)}`);if(typeof value!=='string')throw new Error(`Agent ${agent} argument ${key} must be text; accepted arguments: ${acceptedArguments(definitions)}`);if(item.values&&!item.values.includes(value))throw new Error(`Agent ${agent} argument ${key} value ${JSON.stringify(value)} is invalid; accepted: ${item.values.join(', ')}. Accepted arguments: ${acceptedArguments(definitions)}`);result[key]=value;}return Object.fromEntries(Object.keys(definitions).flatMap(key=>Object.hasOwn(result,key)?[[key,result[key]!]]:[]));}
function yamlMapping(text:string,file:string){const doc=parseDocument(text,{uniqueKeys:true});if(doc.errors.length)throw new Error(`${file}: ${doc.errors.map(e=>e.message).join('; ')}`);return mapping(doc.toJS({maxAliasCount:100}));}
function read(file:string){return yamlMapping(fs.readFileSync(file,'utf8'),file);}
/** An agent file's settings and Markdown body, or undefined for Markdown without a header. A launch and the powers
 *  list of a published profile both read agents through this, so what is listed is what runs. */
export function agentSettings(text:string,file:string):{data:Record<string,unknown>;body?:string}|undefined{if(!/\.md$/i.test(file))return {data:yamlMapping(text,file)};const match=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(text.replace(/^\uFEFF/,''));return match?{data:yamlMapping(match[1]!,file),body:match[2]!.trim()}:undefined;}
function agentFile(root:string,agent:string):string{const candidates=[path.join(root,'agents',agent+'.md'),path.join(root,'agents',agent,'agent.yaml'),path.join(root,'agents',agent+'.yaml')],existing=candidates.filter(file=>fs.existsSync(file));if(existing.length>1)throw new Error(`Ambiguous agent definition ${agent}: ${existing.join(', ')}`);return existing[0]??candidates[0]!;}

function profileFile(context:Namespace,profile:string){return path.join(context.root,'profiles',profile+'.yaml');}
function label(context:Namespace,name:string){return context.plugin?`${context.plugin}/${name}`:`local profile ${name} (${profileFile(context,name)})`;}

function definition(context:Namespace,file:string):Record<string,unknown>{
 const settings=agentSettings(fs.readFileSync(file,'utf8'),file);if(!settings)throw new Error(`Agent Markdown requires YAML frontmatter: ${file}`);const {data,body}=settings;if(body!==undefined&&data.instructions!==undefined)throw new Error('Put agent instructions in the Markdown body, not frontmatter');
 const sources=['instructions','instructions_file','instructions_files'].filter(key=>data[key]!==undefined);if(sources.length>1)throw new Error('Choose one instructions source: inline, instructions_file, or instructions_files');const input=data.instructions_file!==undefined?[data.instructions_file]:data.instructions_files;
 if(input!==undefined){if(!Array.isArray(input)||!input.length||input.some(v=>typeof v!=='string'||!v.endsWith('.md')))throw new Error('Instruction files must be a nonempty list of Markdown paths');const boundary=fs.realpathSync(context.root);data.instructions=input.map(value=>{const source=fs.realpathSync(path.resolve(path.dirname(file),value as string)),relative=path.relative(boundary,source);if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw new Error(`Instruction files for plugin ${context.plugin??'local'} must stay inside the configuration root ${boundary}: ${source}`);return fs.readFileSync(source,'utf8');}).join('\n\n');}
 if(body!==undefined)data.instructions=[data.instructions,body].filter(Boolean).join('\n\n');delete data.instructions_file;delete data.instructions_files;return data;
}


/** Agent variant sets use harness names. Profiles also accept named harness aliases. */
export const variantNames=harnessNames;
const profileVariantHarnesses:Record<string,typeof harnessNames[number]>={neon:'agy','ds-abliterated':'opencode','ds-free':'opencode','kimi-abliterated':'opencode'};
const profileVariantNames=[...variantNames,...Object.keys(profileVariantHarnesses)];
/** The YAML file of an agent variant set (an agent YAML that holds variants), or undefined for a single agent. */
export function variantSetFile(context:Namespace,agent:string):string|undefined{
 return variantsIn(agentFile(context.root,agent),read);
}
function variantsIn(file:string,load:typeof read){
 return file.endsWith('.yaml')&&fs.existsSync(file)&&load(file).variants!==undefined?file:undefined;
}
/** Reads a variants table (a profile's or a variant set's) and picks the requested variant or the default. */
function selectVariant(definition:Record<string,unknown>,shown:string,requested?:string,isProfile=false){
 fields(definition,['variants','default']);const table=mapping(definition.variants),variants=Object.keys(table);if(!variants.length)throw new Error(`${shown} declares no variants`);
 const allowed:readonly string[]=isProfile?profileVariantNames:variantNames;
 for(const name of variants)if(!allowed.includes(name))throw new Error(`${shown} has a variant named ${name}; variant names are ${allowed.join(', ')}`);
 if(typeof definition.default!=='string'||!variants.includes(definition.default))throw new Error(`${shown} default must name one of its variants: ${variants.join(', ')}`);
 const variant=requested??definition.default;if(!variants.includes(variant))throw new Error(`${shown} has no variant ${variant}; choose ${variants.join(' or ')}`);
 const entry=mapping(table[variant]);if(typeof entry.agent!=='string')throw new Error(`${shown} variant ${variant} requires an agent`);return {variants,default:definition.default,variant,entry};
}

export interface ProfileDisplay{title?:string;description?:string;photo?:string}
/** A profile's display fields: an optional one-line title, a description, and the path of an SVG photo next to
 *  the profile file. Returns undefined when none is set. */
export function profileDisplay(input:{title?:unknown;description?:unknown;photo?:unknown},file:string,shown:string):ProfileDisplay|undefined{
 const result:ProfileDisplay={};
 if(input.title!==undefined){if(typeof input.title!=='string'||!input.title.trim()||input.title.length>80||/[\r\n]/.test(input.title))throw new Error(`${shown} title must be one line of text, at most 80 characters`);result.title=input.title;}
 if(input.description!==undefined){if(typeof input.description!=='string'||!input.description.trim()||input.description.length>1000)throw new Error(`${shown} description must be text, at most 1000 characters`);result.description=input.description;}
 // Only the name is checked here: resolving runs on every launch, so the photo itself is read and checked by
 // plugin validate, profiles list --json, profiles set and the UI (svg.ts readPhoto), never by a launch.
 if(input.photo!==undefined){if(typeof input.photo!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\.svg$/.test(input.photo))throw new Error(`${shown} photo must name an .svg file next to the profile, such as ${path.basename(file,'.yaml')}.svg (photos are SVG only)`);result.photo=path.join(path.dirname(file),input.photo);}
 return Object.keys(result).length?result:undefined;
}
export interface Resolution{nodes:Record<string,Agent>;profile:string;profile_name:string;
 /** profile: the name is a profile file; agent: an agent or an agent variant set. */
 entry_kind:'profile'|'agent';set_file?:string;
 /** A profile's title, description and photo (an absolute path), as its file states them. */
 display?:ProfileDisplay;variant?:string;variants?:string[];default_variant?:string;profile_file?:string;plugin?:string;plugin_version?:string;namespace_root:string;cross_plugin_dependencies:Array<{plugin:string;version?:string;references:string[]}>;}
export interface ResolveOptions{hostRoot?:string;namespace?:Namespace;profileDocument?:Record<string,unknown>;
 /** Look the name up as an agent only, as a launch link's target is. */
 agentOnly?:boolean;
 /** Flags needed when compiling opt-in child bindings before the entry launches. */
 modelFlags?:{name?:string;reasoning?:string};
 /** A launch link's model, applied over the entry's preset (a flag still wins). */
 linkModel?:{name?:string;reasoning?:string;speed?:string};
 /** A launch link's description, which replaces the entry agent's. */
 linkDescription?:string}

/** Splits `name:variant` (also `plugin/name:variant`); the variant is validated when the profile loads. */
export function splitVariant(requested:string):{name:string;variant?:string}{const index=requested.indexOf(':');if(index<0)return {name:requested};const variant=requested.slice(index+1);configurationName(variant,'variant name');return {name:requested.slice(0,index),variant};}

function cached<T>(entries:Map<string,T>,file:string,load:()=>T):T{
 if(!entries.has(file))entries.set(file,load());
 return entries.get(file)!;
}

// One synchronous walk can resolve many entries. Share the inputs, keeping overrides and nodes per entry.
function profileInputs(root:string,hostRoot?:string){
 const catalog=namespaces(root,hostRoot);
 const documents=new Map<string,Record<string,unknown>>(),agents=new Map<string,Record<string,unknown>>(),counts=new Map<string,number>();
 const paths=new Map<string,string>();
 const locate=(root:string,name:string)=>cached(paths,path.join(root,'agents',name),()=>agentFile(root,name));
 const document=(file:string)=>cached(documents,file,()=>read(file));
 return {
  catalog,hostRoot:path.resolve(hostRoot??catalog[0]!.root),read:document,agentFile:locate,
  variantSetFile:(context:Namespace,name:string)=>variantsIn(locate(context.root,name),document),
  definition:(context:Namespace,file:string)=>cached(agents,file,()=>definition(context,file)),
  fileCount:(folder:string)=>cached(counts,folder,()=>files(folder).length)
 };
}

/** Read-only view for one plugin validation or profile listing. Start a fresh view after any edit. */
export function profileCatalog(root:string,hostRoot?:string){
 const inputs=profileInputs(root,hostRoot);
 return {namespaces:inputs.catalog,variantSetFile:inputs.variantSetFile,
  resolve:(requested:string,options:Pick<ResolveOptions,'namespace'|'agentOnly'>={})=>resolveEntry(inputs,requested,options)};
}

export function resolveProfile(root:string,requested:string,workspace?:ResolvedWorkspace,options:ResolveOptions={}):Resolution{
 assertWorkspaceTrust(workspace?.metadata);
 return resolveEntry(profileInputs(root,options.hostRoot),requested,options,workspace);
}

function resolveEntry(inputs:ReturnType<typeof profileInputs>,requested:string,options:ResolveOptions,workspace?:ResolvedWorkspace):Resolution{
 const {catalog,hostRoot,read,agentFile,variantSetFile,definition,fileCount}=inputs;
 const hasAgent=(context:Namespace,agent:string)=>fs.existsSync(agentFile(context.root,agent));
 const {name,variant:variantRequest}=splitVariant(requested),parsed=qualifiedName(name);
 const contextFor=(plugin:string,reference:string)=>{const found=catalog.find(item=>item.plugin===plugin);if(!found)throw new Error(`Missing plugin ${plugin} required by ${reference}`);return found;};
 const candidates=(kind:'profile'|'agent',item:string)=>catalog.filter(context=>kind==='profile'?!options.agentOnly&&fs.existsSync(profileFile(context,item)):hasAgent(context,item));
 let selected:Namespace,selectedProfileFile:string|undefined;const entryName=parsed.name;
 if(options.namespace){selected=options.namespace;const candidate=profileFile(selected,entryName);if(fs.existsSync(candidate)||options.profileDocument)selectedProfileFile=candidate;else if(!hasAgent(selected,entryName))throw new Error(`${selected.plugin?'Plugin '+selected.plugin:'Local configuration'} has no profile or agent named ${entryName}`);}
 else if(parsed.plugin){selected=contextFor(parsed.plugin,requested);const candidate=profileFile(selected,entryName);if(!options.agentOnly&&fs.existsSync(candidate))selectedProfileFile=candidate;else if(!hasAgent(selected,entryName))throw new Error(`Plugin ${parsed.plugin} has no profile or agent named ${entryName}`);}
 else{let matches=candidates('profile',entryName);const preferred=loadHostSettings(hostRoot).default_plugin;if(preferred&&matches.some(item=>item.plugin===preferred))matches=matches.filter(item=>item.plugin===preferred);if(matches.length>1)throw new Error(`Ambiguous profile ${entryName}; use one of: ${matches.map(item=>label(item,entryName)).join(', ')}`);if(matches.length===1){selected=matches[0]!;selectedProfileFile=profileFile(selected,entryName);}else{matches=candidates('agent',entryName);if(preferred&&matches.some(item=>item.plugin===preferred))matches=matches.filter(item=>item.plugin===preferred);if(matches.length>1)throw new Error(`Ambiguous agent ${entryName}; use one of: ${matches.map(item=>item.plugin?`${item.plugin}/${entryName}`:`local agent ${entryName}`).join(', ')}`);selected=matches[0]??catalog[0]!;}}
 let profileDefinition:Record<string,unknown>|undefined,profileModel:Record<string,unknown>|undefined,profileArguments:unknown,preset:string|undefined,variant:string|undefined,variants:string[]|undefined,defaultVariant:string|undefined;
 const shown=selected.plugin?`${selected.plugin}/${entryName}`:entryName,setFile=selectedProfileFile?undefined:variantSetFile(selected,entryName);
 if(variantRequest!==undefined&&!selectedProfileFile&&!setFile)throw new Error(`${shown} is a single agent with no variants; run it without :${variantRequest}`);
 let display:ProfileDisplay|undefined;
 if(selectedProfileFile||setFile){profileDefinition=selectedProfileFile?(options.profileDocument??read(selectedProfileFile)):read(setFile!);
  if(selectedProfileFile){const {title,description,photo,...rest}=profileDefinition;display=profileDisplay({title,description,photo},selectedProfileFile,`Profile ${shown}`);profileDefinition=rest;}
  if(profileDefinition.variants!==undefined){const chosen=selectVariant(profileDefinition,selectedProfileFile?`Profile ${shown}`:`Agent ${shown}`,variantRequest,!!selectedProfileFile);variants=chosen.variants;defaultVariant=chosen.default;variant=chosen.variant;profileDefinition=chosen.entry;}
  else if(variantRequest!==undefined)throw new Error(`Profile ${shown} has no variants`);
  fields(profileDefinition,['agent','model','args']);if(profileDefinition.model!==undefined){profileModel=mapping(profileDefinition.model);fields(profileModel,['name','reasoning','speed']);}if(profileDefinition.args!==undefined)profileArguments=profileDefinition.args;if(profileDefinition.model!==undefined||profileDefinition.args!==undefined)preset=variant?`${entryName}:${variant}`:entryName;}
 const workspaceModel=workspace?.models?.[variant?`${shown}:${variant}`:shown];
 if(workspaceModel||Object.keys(options.linkModel??{}).length){
  profileModel={...profileModel,...options.linkModel,...workspaceModel};
  preset??=variant?`${entryName}:${variant}`:entryName;
 }
 const ws=workspace??noWorkspace(),defaults=ws.connections,workspaceInstructions=ws.instructions,nodes:Record<string,Agent>=Object.create(null),dependencyMap=new Map<string,{version?:string;references:Set<string>}>(),entryPlugin=selected.plugin;
 const dependency=(context:Namespace,reference:string)=>{if(context.plugin&&context.plugin!==entryPlugin){const current=dependencyMap.get(context.plugin)??{version:context.version,references:new Set<string>()};current.references.add(reference);dependencyMap.set(context.plugin,current);}};
 const referenceContext=(value:unknown,current:Namespace,kind:string)=>{const ref=qualifiedName(value),context=ref.plugin?contextFor(ref.plugin,`${kind} ${String(value)}`):current;dependency(context,`${kind}:${String(value)}`);return {context,name:ref.name};};
  /** A launch link is checked here (the target exists, a pinned variant is one of its set's) but not compiled:
   *  the target builds as its own entry when it starts, so links may form cycles. */
  function launchLink(alias:string,binding:Record<string,unknown>,context:Namespace,identity:string):LaunchLink{
   fields(binding,['agent','description','model','mode','variant','any']);
   if(binding.description!==undefined&&typeof binding.description!=='string')throw new Error(`Launch link ${alias} description must be text`);
   let model:LaunchLink['model'];if(binding.model!==undefined){const value=typeof binding.model==='string'?{name:binding.model}:mapping(binding.model);fields(value,['name','reasoning','speed']);for(const key of Object.keys(value))if(typeof value[key]!=='string')throw new Error(`Launch link ${alias} model.${key} must be text`);model=value as LaunchLink['model'];}
   const shared={...(binding.description!==undefined?{description:binding.description as string}:{}),...(model?{model}:{})};
   if(binding.any!==undefined){if(binding.any!==true)throw new Error(`Launch link ${alias} any must be true`);if(binding.agent!==undefined||binding.variant!==undefined||model)throw new Error(`Launch link ${alias} with any: true names no agent, variant or model`);if(!context.plugin)throw new Error(`Launch link ${alias} any: true needs a plugin; local agents name each link`);return {any:true,plugin:context.plugin,...shared};}
   if(typeof binding.agent!=='string')throw new Error(`Launch link ${alias} requires an agent name, or any: true`);
   const target=referenceContext(binding.agent,context,'agent'),qualified=target.context.plugin?`${target.context.plugin}/${target.name}`:target.name;
   if(!fs.existsSync(agentFile(target.context.root,target.name)))throw new Error(`Launch link ${alias} of ${identity} names missing agent ${qualified}`);
   const set=variantSetFile(target.context,target.name);let variant:string|undefined;
   if(binding.variant!==undefined){if(typeof binding.variant!=='string')throw new Error(`Launch link ${alias} variant must be text`);if(!set)throw new Error(`Launch link ${alias} pins variant ${binding.variant}, but ${qualified} is a single agent with no variants`);variant=selectVariant(read(set),`Agent ${qualified}`,binding.variant).variant;}
   let choices:{variants:string[];default_variant:string}|undefined;if(!variant&&set){const chosen=selectVariant(read(set),`Agent ${qualified}`);choices={variants:chosen.variants,default_variant:chosen.default};}
   return {agent:qualified,...(variant?{variant}:{}),...(choices??{}),...shared};
  }
 function visit(agentReference:unknown,current:Namespace,trail:string[],route:string,overrides:Record<string,unknown>={},inherited=defaults,mode:'native'|'process'='process',childPreset?:Record<string,unknown>,childVariant?:string,childArgs?:unknown){
  const resolvedRef=referenceContext(agentReference,current,'agent'),agentName=resolvedRef.name,context=resolvedRef.context,identity=`${context.plugin??'local'}/${agentName}`;if(trail.includes(identity))throw new Error('Child-agent cycle: '+[...trail,identity].join(' -> '));const agentPath=agentFile(context.root,agentName);if(!fs.existsSync(agentPath))throw new Error(`ENOENT: missing agent ${identity}: ${agentPath}`);
  // A child that names a variant set runs one member: the binding's pinned variant, else the set's default.
  const set=variantSetFile(context,agentName);if(set&&(route==='main'||childPreset!==undefined))throw new Error(`${identity} is an agent variant set; a variant must name a single agent`);
  if(set){const chosen=selectVariant(read(set),`Agent ${identity}`,childVariant);fields(chosen.entry,['agent','model','args']);const memberModel=chosen.entry.model===undefined?{}:mapping(chosen.entry.model);fields(memberModel,['name','reasoning','speed']);const linkModel=overrides.model===undefined?{}:typeof overrides.model==='string'?{name:overrides.model}:mapping(overrides.model);fields(linkModel,['name','reasoning','speed']);const {model:unusedModel,...rest}=overrides;visit(chosen.entry.agent,context,[...trail,identity],route,rest,inherited,mode,{...memberModel,...linkModel},undefined,chosen.entry.args);const member=nodes[route]!;if(member.harness!==chosen.variant)throw new Error(`Agent ${identity} variant ${chosen.variant} names ${member.harness} agent ${member.qualified_name}; a ${chosen.variant} variant must name a ${chosen.variant} agent`);member.variant_set={agent:context.plugin?`${context.plugin}/${agentName}`:agentName,variant:chosen.variant};return;}
  if(childVariant!==undefined)throw new Error(`${identity} is a single agent with no variants; remove variant: ${childVariant}`);
  const data={...definition(context,agentPath),...overrides};if(route==='main'&&options.linkDescription)data.description=options.linkDescription;fields(data,['harness','model','reasoning_effort','instructions','description','skills','references','connections','subagents','args']);if(data.harness!=='claude'&&data.harness!=='codex'&&data.harness!=='agy'&&data.harness!=='opencode')throw new Error('harness must be claude, codex, agy, or opencode');const configuredModel=typeof data.model==='string'?{name:data.model,reasoning:data.reasoning_effort}:mapping(data.model);fields(configuredModel,['name','reasoning','speed']);if(typeof data.model!=='string'&&data.reasoning_effort!==undefined)throw new Error('Use model.reasoning with structured models');const agentModel=validateModel(data.harness,configuredModel,agentName),entryPreset=route==='main'?profileModel:childPreset&&Object.keys(childPreset).length?childPreset:undefined,selectedModel=entryPreset?validateModel(data.harness,{...agentModel,...entryPreset},agentName):agentModel,modelSources={name:(entryPreset?.name!==undefined?'preset':'agent') as ModelSource,reasoning:(selectedModel.reasoning===undefined?null:(entryPreset?.reasoning!==undefined?'preset':'agent')) as ModelSource|null,speed:(selectedModel.speed===undefined?null:(entryPreset?.speed!==undefined?'preset':'agent')) as ModelSource|null},definitions=argumentDefinitions(data.args??{}),launchArguments=resolvedArguments(agentName,definitions,(route==='main'?profileArguments:childArgs)??{});for(const key of ['instructions','description','reasoning_effort'])if(data[key]!==undefined&&typeof data[key]!=='string')throw new Error(`${key} must be text`);
  const declared=data.skills??[];if(!Array.isArray(declared)||declared.some(s=>typeof s!=='string')||new Set(declared).size!==declared.length)throw new Error('skills must be a unique list of local or qualified names');const skills:string[]=[],skill_sources:Record<string,string>=Object.create(null),skill_plugins:Record<string,{plugin?:string;version?:string}>=Object.create(null);for(const value of declared){const skill=referenceContext(value,context,'skill'),folder=path.join(skill.context.root,'skills',skill.name);if(!fs.existsSync(path.join(folder,'SKILL.md')))throw new Error(`Missing skill ${skill.context.plugin?skill.context.plugin+'/':''}${skill.name} required by ${identity}: ${folder}`);fileCount(folder);if(skills.includes(skill.name))throw new Error(`Agent ${identity} selects multiple skills named ${skill.name}`);skills.push(skill.name);skill_sources[skill.name]=folder;skill_plugins[skill.name]={plugin:skill.context.plugin,version:skill.context.version};}
  let references:Agent['references'];if(data.references!==undefined){if(typeof data.references!=='string')throw new Error('references must be one local or qualified reference folder name');const ref=referenceContext(data.references,context,'reference'),folder=path.join(ref.context.root,'references',ref.name);if(!fs.existsSync(folder)||!fs.statSync(folder).isDirectory())throw new Error(`Missing references ${ref.context.plugin?ref.context.plugin+'/':''}${ref.name} required by ${identity}: ${folder}`);if(!fileCount(folder))throw new Error(`Empty references ${ref.name} required by ${identity}: ${folder}`);references={name:ref.name,plugin:ref.context.plugin,version:ref.context.version,source:folder};}
  const merged={...inherited};for(const [key,value] of Object.entries(connections(data.connections??{}))){if(merged[key]&&canonical(merged[key])!==canonical(value))throw new Error(`Conflicting connection ${key}`);merged[key]=value;}const descriptions=Object.entries(merged).filter(([,v])=>v.description).map(([key,v])=>`### ${key} (${connectionName(key)})\n${v.description}`),toolInstructions=descriptions.length?'# Workspace tools\n\n'+descriptions.join('\n\n'):'';
  const node:Agent={source_file:agentPath,name:agentName,qualified_name:context.plugin?`${context.plugin}/${agentName}`:agentName,plugin:context.plugin,plugin_version:context.version,mode,description:data.description as string|undefined,harness:data.harness,model:selectedModel.name!,speed:selectedModel.speed,instructions:[workspaceInstructions,toolInstructions,data.instructions].filter(Boolean).join('\n\n'),reasoning_effort:selectedModel.reasoning,skills,skill_sources,skill_plugins,...(references?{references}:{}),connections:merged,children:Object.create(null),argument_definitions:definitions,launch:{model:{name:selectedModel.name!,reasoning:selectedModel.reasoning,speed:selectedModel.speed,sources:modelSources},arguments:launchArguments,...(route==='main'&&preset?{preset}:{}),...(route==='main'&&profileModel?{override:'preset' as const}:{}),headless:false}};nodes[route]=node;
  for(const [alias,child] of Object.entries(mapping(data.subagents??{}))){configurationName(alias);if(typeof child==='string')throw new Error(`Child ${alias} requires an explicit agent and mode: native, process or launch`);const binding=mapping(child);const childMode=binding.mode;if(childMode!=='native'&&childMode!=='process'&&childMode!=='launch')throw new Error(`Child ${alias} mode must be native, process or launch`);
   if(childMode==='launch'){node.links??=Object.create(null);node.links![alias]=launchLink(alias,binding,context,identity);continue;}
   fields(binding,['agent','description','harness','model','mode','variant','inherit_overrides']);if(typeof binding.agent!=='string')throw new Error(`Child ${alias} requires an agent name`);if(binding.variant!==undefined&&typeof binding.variant!=='string')throw new Error(`Child ${alias} variant must be text`);const {agent:unused,mode:unusedMode,variant:pinned,inherit_overrides,...childOverrides}=binding;
   if(inherit_overrides!==undefined && typeof inherit_overrides!=='boolean')throw new Error(`Child ${alias} inherit_overrides must be a boolean`);
   if(childOverrides.model!==undefined)childOverrides.reasoning_effort=undefined;
   const childRoute=route+'/children/'+alias;
   node.children[alias]=childRoute;
   visit(binding.agent,context,[...trail,identity],childRoute,childOverrides,merged,childMode,undefined,pinned as string|undefined);
   const childNode=nodes[childRoute]!;
   if(inherit_overrides && route==='main'){
    childNode.inherit_overrides=true;
    const name=options.modelFlags?.name??profileModel?.name,reasoning=options.modelFlags?.reasoning??profileModel?.reasoning;
    const model=childNode.launch!.model;
    if(name!==undefined)childNode.harness=node.harness;
    const selected=validateModel(childNode.harness,{...model,name:name??model.name,reasoning:reasoning??model.reasoning},childNode.name);
    if(name!==undefined){
     childNode.model=model.name=selected.name!;
     model.sources.name=options.modelFlags?.name!==undefined?'flag':'preset';
    }
    if(reasoning!==undefined){
     childNode.reasoning_effort=model.reasoning=selected.reasoning;
     model.sources.reasoning=options.modelFlags?.reasoning!==undefined?'flag':'preset';
    }
   }
   if(childMode==='native'&&childNode.harness!==node.harness)throw new Error('Native children must use the parent harness; use mode: process for cross-harness children');if(childMode==='native'&&Object.keys(childNode.children).length)throw new Error('Nested native child definitions are not supported yet; use process mode');}
 }
 if(profileDefinition)visit(profileDefinition.agent,selected,[],'main');else visit(entryName,selected,[],'main');
 const expectedHarness=variant?(profileVariantHarnesses[variant]??variant):undefined;
 if(variant&&nodes.main!.harness!==expectedHarness)throw new Error(`${selectedProfileFile?'Profile':'Agent'} ${shown} variant ${variant} names ${nodes.main!.harness} agent ${nodes.main!.qualified_name}; a ${variant} variant must name ${expectedHarness==='agy'||expectedHarness==='opencode'?'an':'a'} ${expectedHarness} agent`);
 const profile=selected.plugin?`${selected.plugin}/${entryName}`:entryName,cross_plugin_dependencies=[...dependencyMap].sort(([a],[b])=>a.localeCompare(b)).map(([plugin,value])=>({plugin,version:value.version,references:[...value.references].sort()}));return {nodes,profile,profile_name:entryName,...(display?{display}:{}),entry_kind:selectedProfileFile?'profile':'agent',...(setFile?{set_file:setFile}:{}),...(variant?{variant,variants,default_variant:defaultVariant}:{}),profile_file:selectedProfileFile,plugin:selected.plugin,plugin_version:selected.version,namespace_root:selected.root,cross_plugin_dependencies};
}

/** Variant names with the default first, the order every picker and listing uses. */
export function orderedVariants(variants:string[],defaultVariant?:string):string[]{return defaultVariant?[defaultVariant,...variants.filter(v=>v!==defaultVariant)]:variants;}
/** `agent-farm run NAME:VARIANT` for each variant but `except`, default first; empty for a profile without variants. */
export function variantCommands(name:string,resolution:{variants?:string[];default_variant?:string},except?:string):string[]{return orderedVariants(resolution.variants??[],resolution.default_variant).filter(v=>v!==except).map(v=>`agent-farm run ${splitVariant(name).name}:${v}`);}
/** `gpt-6.3-astra medium fast`: a model with its reasoning and non-standard speed tier, as listings show it. */
export function modelSummary(model:{name:string;reasoning?:string;speed?:string}):string{return [model.name,model.reasoning,model.speed==='fast'||model.speed==='ultrafast'?model.speed:undefined].filter(Boolean).join(' ');}
/** List the default first and include each model that resolved. */
export function variantLabel(profile:{variants?:string[];default_variant?:string;variant_models?:Record<string,{name:string;reasoning?:string;speed?:string}>}):string{
 if(!profile.variants)return '';
 const labels=orderedVariants(profile.variants,profile.default_variant).map(v=>{
  const name=v===profile.default_variant ? `${v} [default]` : v, model=profile.variant_models?.[v];
  return model ? `${name}: ${modelSummary(model)}` : name;
 });
 return ` (${labels.join(' · ')})`;
}

/** Claude Code SessionStart hook (startup, resume, clear, compact) telling the host which conversation its terminal is on.
 *  A host sets AGENT_FARM_SESSION_HOOK to an executable; the hook runs it as `<exe> session-start` with Claude's hook input
 *  on stdin. Older Pane builds set only PANE_PANEL_ID and PANE_RUNPANE_BIN; then `"$PANE_RUNPANE_BIN" panels conversation --hook`
 *  runs instead. Headless launches (AGENT_FARM_HEADLESS, set by runtime.ts for --exec, --print-launch and native --print/-p)
 *  and launches with neither exit at once. Nothing is printed (SessionStart stdout becomes Claude's context), and the
 *  command is stopped after 3 s so the hook never blocks or fails Claude. */
const sessionHookScript='hooks/session-start';
const sessionHooks=JSON.stringify({hooks:{SessionStart:[{hooks:[{type:'command',command:'"${CLAUDE_PLUGIN_ROOT}/'+sessionHookScript+'"',timeout:5}]}]}},null,2);
const sessionHook=`#!/bin/sh
# Tells the host which conversation this Claude is on. Silent, bounded, always exits 0.
[ -z "$AGENT_FARM_HEADLESS" ] || exit 0
if [ -n "$AGENT_FARM_SESSION_HOOK" ] && [ -x "$AGENT_FARM_SESSION_HOOK" ]; then set -- "$AGENT_FARM_SESSION_HOOK" session-start
elif [ -n "$PANE_PANEL_ID" ] && [ -n "$PANE_RUNPANE_BIN" ] && [ -x "$PANE_RUNPANE_BIN" ]; then set -- "$PANE_RUNPANE_BIN" panels conversation --hook
else exit 0; fi
exec 3<&0 >/dev/null 2>&1 </dev/null
"$@" <&3 3<&- &
report=$!
exec 3<&-
( trap 'kill "$nap"; exit 0' TERM; sleep 3 & nap=$!; wait "$nap" && kill "$report" ) &
watchdog=$!
wait "$report"
kill "$watchdog"
exit 0
`;
/** `plugin/profile[:variant]@version`, the identity telemetry and inspection report. */
export function traceIdentity(resolution:Resolution):string{return `${resolution.plugin??'local'}/${resolution.profile_name}${resolution.variant?':'+resolution.variant:''}@${resolution.plugin_version??'local'}`;}

export function resolve(root:string,agent:string,workspace?:ResolvedWorkspace):Record<string,Agent>{return resolveProfile(root,agent,workspace).nodes;}

/** `options.snapshot` names the snapshot `root` is (see snapshot.ts); it is recorded in the manifest, so the bundle's launches pass it on. */
export function build(root:string,agent:string,target:string,workspace?:ResolvedWorkspace,options:ResolveOptions&{outputRoot?:string;readOnlyPermissions?:boolean;snapshot?:{path:string;digest:string}}={}):string{
 root=fs.realpathSync(root);target=fs.realpathSync(target);if(!fs.statSync(target).isDirectory())throw new Error('Target must be a directory');workspace??=resolveWorkspace(root,{directory:target});assertWorkspaceTrust(workspace.metadata);const resolution=resolveProfile(root,agent,workspace,options),nodes=resolution.nodes,trace_identity=traceIdentity(resolution),manifest:Manifest={profile:resolution.profile,entry_kind:resolution.entry_kind,...(resolution.variant?{variant:resolution.variant}:{}),plugin:resolution.plugin,plugin_version:resolution.plugin_version,trace_identity,nodes,directory:target,workspace_source:workspace.metadata,workspace_telemetry:workspace.telemetry,cross_plugin_dependencies:resolution.cross_plugin_dependencies,...(options.snapshot?{snapshot:{path:options.snapshot.path,digest:options.snapshot.digest}}:{})};
 if(options.readOnlyPermissions){
  if(nodes.main!.harness!=='opencode')throw new Error('--read-only-permissions requires OpenCode');
  nodes.main!.read_only_permissions=true;
 }
 const sources=new Map<string,{content:Buffer;mode:number}>();for(const [route,node] of Object.entries(nodes))for(const skill of node.skills)for(const input of skillFiles(node.skill_sources![skill]!,node.harness))sources.set(path.join(route,'skills',skill,input.relative),{content:fs.readFileSync(input.source),mode:fs.statSync(input.source).mode&0o111});
 for(const [route,node] of Object.entries(nodes))if(node.references)for(const source of files(node.references.source))sources.set(path.join(route,'references',path.relative(node.references.source,source)),{content:fs.readFileSync(source),mode:fs.statSync(source).mode&0o111});
 for(const name of ['telemetry','telemetry-query','telemetry-mcp','telemetry-conversation','telemetry-hierarchy','telemetry-export']){const content=fs.readFileSync(fileURLToPath(new URL('./'+name+'.js',import.meta.url)),'utf8').replaceAll('./telemetry-query.js','./telemetry-query.mjs').replaceAll('./telemetry-conversation.js','./telemetry-conversation.mjs').replaceAll('./telemetry-hierarchy.js','./telemetry-hierarchy.mjs').replaceAll('./telemetry-export.js','./telemetry-export.mjs').replaceAll('./runtime.js','./runtime.mjs');sources.set(name+'.mjs',{content:Buffer.from(content),mode:0});}
 // Executable: codex-acp starts it in place of Codex (see codex-otel.ts).
 sources.set('codex-otel.mjs',{content:Buffer.from(fs.readFileSync(fileURLToPath(new URL('./codex-otel.js',import.meta.url)),'utf8').replaceAll('./runtime.js','./runtime.mjs')),mode:0o111});
 const runtime=fs.readFileSync(fileURLToPath(new URL('./runtime.js',import.meta.url))),digest=hash(canonical({manifest,compiler:hash(fs.readFileSync(fileURLToPath(import.meta.url))),runtime:hash(runtime),skills:[...sources].sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>[key,hash(v.content),v.mode])})),bundleName=(resolution.plugin?resolution.plugin+'--':'')+resolution.profile_name+(resolution.variant?'--'+resolution.variant:'')+'-'+(workspace.name??'none')+'-'+digest.slice(0,20),bundle=path.join(options.outputRoot??target,'.agent-farm/generated',bundleName);if(fs.existsSync(bundle)){verify(bundle);return bundle;}if(!options.outputRoot)generatedHint(target);fs.mkdirSync(path.dirname(bundle),{recursive:true});const staging=fs.mkdtempSync(path.join(path.dirname(bundle),'.building-'));const write=(relative:string,data:string|Buffer,mode=0o644)=>{const p=path.join(staging,relative);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,data,{mode});};
 try{write('runtime.mjs',runtime);for(const [key,value] of sources)write(key,value.content,value.mode?0o755:0o644);for(const [route,node] of Object.entries(nodes)){write(path.join(route,'agent.json'),JSON.stringify(node,null,2));write(path.join(route,'instructions.md'),node.instructions??'');if(node.harness==='claude'){write(path.join(route,'.claude-plugin/plugin.json'),JSON.stringify({name:'agent-farm-'+(node.plugin?node.plugin+'-':'')+node.name,version:node.plugin_version??'0.1.0'}));write(path.join(route,'mcp.json'),JSON.stringify({mcpServers:Object.fromEntries(Object.entries(node.connections).map(([k,v])=>[connectionName(k),claudeConnection(v)]))},null,2));write(path.join(route,'hooks/hooks.json'),sessionHooks);write(path.join(route,sessionHookScript),sessionHook,0o755);}if(node.harness==='agy')write(path.join(route,'prompt.md'),agyPrompt(node,path.join(bundle,route)));if(node.harness==='opencode')write(path.join(route,'opencode.json'),JSON.stringify(opencodeConfig(node,path.join(bundle,route)),null,2));for(const [alias,childRoute] of Object.entries(node.children)){const child=nodes[childRoute]!,prompt=childPrompt(bundle,childRoute,child);if(child.mode==='native'){if(node.harness!=='claude'&&node.harness!=='codex')throw new Error(`Native children are not supported for ${node.harness}; use mode: process instead`);if(node.harness==='codex'){write(path.join(route,'native-agents',alias+'.toml'),codexChildToml(alias,child,prompt));}else{if(canonical(child.connections)!==canonical(node.connections))throw new Error('Native Claude children currently inherit parent connections; use process mode for different connections');write(path.join(route,'native-agents',alias+'.json'),JSON.stringify({description:child.description??child.name,prompt,model:child.model,effort:child.reasoning_effort},null,2));}continue;}write(path.join(route,'dispatch',alias),'#!/usr/bin/env node\nimport('+JSON.stringify(pathToFileURL(path.join(bundle,'runtime.mjs')).href)+').then(m=>m.run('+JSON.stringify(bundle)+','+JSON.stringify(childRoute)+',["--exec",...process.argv.slice(2)],undefined,undefined,true)).catch(e=>{console.error("error:",e.message);process.exitCode=1;});\n',0o755);}}
  write('manifest.json',JSON.stringify(manifest,null,2));write('checksums.json',JSON.stringify(fileMap(staging),null,2));try{fs.renameSync(staging,bundle);}catch(e){if(!fs.existsSync(bundle))throw e;verify(bundle);if(canonical(fileMap(bundle))!==canonical(fileMap(staging)))throw e;}
 }finally{fs.rmSync(staging,{recursive:true,force:true});}return bundle;
}
