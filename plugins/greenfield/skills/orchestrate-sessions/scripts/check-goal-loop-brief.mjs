#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';

function check(raw,root,maxWords){
  const errors=[];
  const sections=raw.replace(/\r\n?|\u2028|\u2029/g,'\n').split(/(?=^##[ \t]+)/m);
  function required(name,suffix=''){
    const heading=new RegExp('^##[ \\t]+'+name+suffix+':?[ \\t]*(?:\\n|$)','i');
    const matches=sections.filter(section=>heading.test(section));
    const content=matches[0]?.split('\n').slice(1).join('\n').trim();
    if(!content || matches.length!==1)errors.push('Expected one nonempty section "## '+name+'".');
    return matches[0];
  }
  const request=required('Verbatim request');
  required('Single crux');
  const references=required('Verified references')??'';
  required('Stop condition','(?: & negative controls)?');

  const quote=request?.split('\n').slice(1).map(line=>line.trim()).filter(Boolean);
  if(quote && (!quote.every(line=>line.startsWith('>')) || !quote.some(line=>line.slice(1).trim())))
    errors.push('Use a nonempty blockquote for every line of the verbatim request.');
  const body=sections.filter(section=>section!==request).join('\n');
  const words=body.match(/\S+/g)?.length??0;
  if(words>maxWords)errors.push(`Brief body is ${words} words (max ${maxWords}).`);
  if(/```|^ *~~~/m.test(body))errors.push('Remove fenced code from the brief body.');
  if(/\b[A-Z]{4,}(?:\s+[A-Z]{4,}){2}\b/.test(body))errors.push('Rephrase the ALL-CAPS sequence.');
  if(body.includes('\u2014'))errors.push('Remove the em dash from the brief body.');

  let verifiedPathsChecked=0;
  for(const [,ref] of references.matchAll(/`([^`\r\n]+)`/g)){
    const file=ref.replaceAll('\\','/').replace(/#.*$/,'').replace(/:\d+(?::\d+)?$/,'');
    if(/^\w+:\/\//.test(file))continue;
    verifiedPathsChecked++;
    if(!file || path.win32.parse(file).root || file.split('/').includes('..') || !fs.existsSync(path.join(root,file))){
      errors.push('Expected an existing repository path: '+ref);
    }
  }
  return {ok:!errors.length,words,maxWords,verifiedPathsChecked,errors};
}

try{
  const {positionals,values}=parseArgs({allowPositionals:true,options:{'max-words':{type:'string',default:'350'}}});
  const [brief,root=process.cwd()]=positionals;
  const maxWords=Number(values['max-words']);
  if(!brief || positionals.length>2 || !Number.isSafeInteger(maxWords) || maxWords<1)
    throw new Error('Usage: node check-goal-loop-brief.mjs <brief.md> [repoRoot] [--max-words 350]');
  if(!fs.statSync(root).isDirectory())throw new Error('Expected a repository directory: '+root);
  const report=check(fs.readFileSync(brief,'utf8').replace(/^\uFEFF/,''),root,maxWords);
  console.log(JSON.stringify(report,null,2));
  if(!report.ok)process.exitCode=1;
}catch(error){
  console.log(JSON.stringify({ok:false,errors:[error.message]}));
  process.exitCode=2;
}
