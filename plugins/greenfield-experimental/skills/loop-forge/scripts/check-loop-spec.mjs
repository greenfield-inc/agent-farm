#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';

const REQUIRED_SECTIONS=[
  {name:'Verbatim goal',pattern:/^##[ \t]+Verbatim goal:?[ \t]*(?:\n|$)/i},
  {name:'Horizon & modality',pattern:/^##[ \t]+Horizon\s*&\s*modality:?[ \t]*(?:\n|$)/i},
  {name:'Problem & 10x aspiration',pattern:/^##[ \t]+Problem\s*&\s*10x aspiration:?[ \t]*(?:\n|$)/i},
  {name:'Phase 0 study contract',pattern:/^##[ \t]+Phase 0 study contract:?[ \t]*(?:\n|$)/i},
  {name:'Read-only oracle & falsification',pattern:/^##[ \t]+Read-only oracle\s*&\s*falsification:?[ \t]*(?:\n|$)/i},
  {name:'Dream cadence & hard stop',pattern:/^##[ \t]+Dream cadence\s*&\s*hard stop:?[ \t]*(?:\n|$)/i}
];

function checkLoopSpec(raw,root){
  const errors=[];
  const warnings=[];
  const normalized=raw.replace(/\r\n?|\u2028|\u2029/g,'\n');
  const sections=normalized.split(/(?=^##[ \t]+)/m);

  const byName={};
  for(const req of REQUIRED_SECTIONS){
    const matches=sections.filter(s=>req.pattern.test(s));
    const content=matches[0]?.split('\n').slice(1).join('\n').trim();
    if(matches.length!==1 || !content){
      errors.push(`Expected one nonempty section "## ${req.name}".`);
    }else{
      byName[req.name]=content;
    }
  }

  if(normalized.includes('\u2014')){
    errors.push('Remove em dashes (U+2014) from LOOP_SPEC.md.');
  }

  if(byName['Verbatim goal']){
    const lines=byName['Verbatim goal'].split('\n').map(l=>l.trim()).filter(Boolean);
    if(!lines.length || !lines.every(l=>l.startsWith('>')) || !lines.some(l=>l.slice(1).trim())){
      errors.push('Every non-empty line in "## Verbatim goal" must be a blockquote starting with ">".');
    }
  }

  let horizon=null;
  let modality=null;
  let topology=null;
  if(byName['Horizon & modality']){
    const hm=byName['Horizon & modality'];
    const hMatch=hm.match(/\b(sprint|shift|marathon)\b/i);
    const mMatch=hm.match(/\b(video-visual|ui-browser|code-perf|systems-correctness|research-audit)\b/i);
    const tMatch=hm.match(/\b(single|tournament)\b/i);
    if(!hMatch) errors.push('Declare horizon as sprint, shift, or marathon in "## Horizon & modality".');
    else horizon=hMatch[1].toLowerCase();
    if(!mMatch) errors.push('Declare modality (video-visual, ui-browser, code-perf, systems-correctness, or research-audit) in "## Horizon & modality".');
    else modality=mMatch[1].toLowerCase();
    if(!tMatch) warnings.push('Topology (single or tournament) not explicitly stated; defaulting to single.');
    else topology=tMatch[1].toLowerCase();
  }

  if(byName['Phase 0 study contract']){
    const study=byName['Phase 0 study contract'];
    if(!/\b(?:minutes?|mins?|hours?|hrs?|h\b|m\b)/i.test(study)){
      errors.push('Specify a concrete Phase 0 study duration (minutes or hours) before coding.');
    }
    if(horizon==='marathon'){
      const hrMatch=study.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/i);
      const minMatch=study.match(/(\d+)\s*(?:minutes?|mins?)\b/i);
      const mins=hrMatch ? Number(hrMatch[1])*60 : (minMatch ? Number(minMatch[1]) : 0);
      if(mins<60){
        errors.push('Marathon (8h+) loops require at least 60 minutes (1 hour) of Phase 0 study before coding.');
      }
    }
    if(modality==='video-visual' && !/browser|video|youtube|footage|visual|astra/i.test(study)){
      warnings.push('Modality is video-visual, but Phase 0 study does not mention watching video/footage or using Astra with the browser.');
    }
    const hasPriorArt=/awesome-loops|prior[- ]art|grok|\bx\b|dork|github|google|search|osint/i.test(study);
    if(!hasPriorArt){
      if(horizon==='marathon' || horizon==='shift'){
        errors.push('Phase 0 study must include prior-art loop research (awesome-loops, X/Grok via Pane browser, or Google/GitHub dorking) before forging.');
      }else{
        warnings.push('Phase 0 study does not mention prior-art loop research (awesome-loops, X/Grok, or search dorking).');
      }
    }
  }

  let verifiedPathsChecked=0;
  if(byName['Read-only oracle & falsification']){
    const oracle=byName['Read-only oracle & falsification'];
    if(!/read-only|immutable|do not (?:edit|modify|change)|never (?:edit|modify|change)/i.test(oracle)){
      errors.push('State explicitly that the oracle/evaluator is read-only and must not be edited by the worker.');
    }
    if(!/break|falsif|deliberat|mutat|inject/i.test(oracle)){
      errors.push('Include a deliberate break-on-purpose falsification check proving the oracle fails on broken work.');
    }
    if(!/honest[- ]null|no\s+10x|negative result|valid pass|report.*no.*win/i.test(oracle)){
      errors.push('Include an honest-null clause so ambition cannot incentivize test weakening or fake wins.');
    }
    if(root){
      for(const [,ref] of oracle.matchAll(/`([^`\r\n]+)`/g)){
        const trimmed=ref.trim();
        if(!trimmed || /\s/.test(trimmed) || /^\w+:\/\//.test(trimmed) || !/[\\/]/.test(trimmed)) continue;
        const file=trimmed.replaceAll('\\','/').replace(/#.*$/,'').replace(/:\d+(?::\d+)?$/,'');
        if(file.startsWith('study-notes/') || file.startsWith('results.tsv')) continue;
        verifiedPathsChecked++;
        if(path.win32.parse(file).root || file.split('/').includes('..') || !fs.existsSync(path.join(root,file))){
          errors.push(`Oracle path does not exist in repo: ${ref}`);
        }
      }
    }
  }

  if(byName['Dream cadence & hard stop']){
    const stop=byName['Dream cadence & hard stop'];
    if(!/\b\d+\s*(?:minutes?|mins?|hours?|hrs?|commits?|rounds?|iterations?)\b/i.test(stop)){
      errors.push('Specify numeric dream cadence and hard stop caps (hours, minutes, commits, or rounds).');
    }
    if(!/approv|merge|human|stop and wait|before.*(?:merge|deploy|publish)/i.test(stop)){
      errors.push('State the human approval gate for irreversible actions (merge, deploy, publish, live-system writes).');
    }
    if(!/results\.tsv/i.test(stop)){
      warnings.push('Mention results.tsv logging in "## Dream cadence & hard stop" so dream telemetry can parse progress.');
    }
  }

  return {
    ok:errors.length===0,
    horizon,
    modality,
    topology:topology??'single',
    verifiedPathsChecked,
    errors,
    warnings
  };
}

try{
  const {positionals}=parseArgs({allowPositionals:true});
  const [specPath,repoRoot]=positionals;
  if(!specPath || positionals.length>2){
    throw new Error('Usage: node check-loop-spec.mjs <LOOP_SPEC.md> [repoRoot]');
  }
  if(repoRoot && !fs.statSync(repoRoot).isDirectory()){
    throw new Error(`Expected a repository directory: ${repoRoot}`);
  }
  const raw=fs.readFileSync(specPath,'utf8').replace(/^\uFEFF/,'');
  const report=checkLoopSpec(raw,repoRoot);
  console.log(JSON.stringify(report,null,2));
  if(!report.ok) process.exitCode=1;
}catch(error){
  console.log(JSON.stringify({ok:false,errors:[error.message]}));
  process.exitCode=2;
}
