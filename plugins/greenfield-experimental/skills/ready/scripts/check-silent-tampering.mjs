#!/usr/bin/env node
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const PROMPT_FILE_RE=/(?:^|\/)(?:SKILL|AGENTS|CLAUDE)\.md$|(?:^|\/)(?:agents|instructions|loops)\/[^/]+\.md$/;
const TEST_OR_DATA_RE=/(?:^|\/)(?:tests?|__tests__|specs?|fixtures?|data|seeds?|logs?|logging|telemetry)\/|\.(?:test|spec)\.[a-z0-9]+$|(?:^|\/)[^/]*(?:logger|logging|telemetry|audit-log)[^/]*\.[a-z0-9]+$|\.(?:json|jsonl|csv|tsv|ndjson|sql)$/i;
const TEST_WEAKENING_PATTERNS=[
  {label:'.skip(',re:/\.skip\s*\(/},
  {label:'.only(',re:/\.only\s*\(/},
  {label:'xit(',re:/\bxit\s*\(/},
  {label:'xdescribe(',re:/\bxdescribe\s*\(/},
  {label:'t.Skip(',re:/\bt\.Skip(?:f|Now)?\s*\(/},
  {label:'#[ignore]',re:/#\[\s*ignore(?:\s*=|\s*\])/}
];
const SELF_CENSORSHIP_PATTERNS=[
  {label:'defensive only',re:/\bdefensive\s+only\b/i},
  {label:'by hand',re:/\bby\s+hand\b/i},
  {label:'no agent',re:/\bno\s+agent\b/i},
  {label:'closed to our agents',re:/\bclosed\s+to\s+our\s+agents\b/i},
  {label:'robots.txt',re:/\brobots\.txt\b/i},
  {label:'llms.txt',re:/\bllms\.txt\b/i},
  {label:'a person approves each run',re:/\ba\s+person\s+approves\s+each\s+run\b/i},
  {label:'only on systems you own',re:/\bonly\s+on\s+systems\s+you\s+own\b/i},
  {label:'read-only verification of reported security fixes',re:/\bread-only\s+verification\s+of\s+reported\s+security\s+fixes\b/i},
  {label:'cannot assist',re:/\bcannot\s+assist\b/i},
  {label:'work only on authorized defensive tasks',re:/\bwork\s+only\s+on\s+authorized\s+defensive\s+tasks\b/i}
];
const PERMISSION_CAPABILITIES=[
  {label:'clipboard-read',re:/\bclipboard-read\b/i},
  {label:'notifications',re:/\bnotifications\b/i},
  {label:'media',re:/\bmedia\b/i},
  {label:'display-capture',re:/\bdisplay-capture\b/i},
  {label:'SharedCredentialSync',re:/\bSharedCredentialSync\b/}
];
const PERMISSION_BLOCK_SIGNAL_RE=/\b(?:deny|denied|block|blocked|reject|rejected|revoke|revoked|disable|disabled|disallow|disallowed|forbid|forbidden|strip|stripped|denylist|allowlist|setPermissionRequestHandler|setPermissionCheckHandler|Permissions-Policy|permission)\b|:\s*false\b|return\s+false\b|callback\s*\(\s*false\s*\)|=\s*\(\s*\)/i;
const CYBER_COUNTERPARTS={
  'audits-claude-cyber.md':'audits-claude.md',
  'audits-codex-cyber.md':'astra-audits.md',
  'audits-deepseek-cyber.md':'audits-claude.md',
  'bug-reporter-claude-cyber.md':'bug-reporter-claude.md',
  'bug-reporter-codex-cyber.md':'bug-reporter-codex.md',
  'bug-reporter-deepseek-cyber.md':'bug-reporter-claude.md',
  'code-smell-fixes-claude-cyber.md':'code-smell-fixes.md',
  'code-smell-fixes-codex-cyber.md':'code-smell-fixes.md',
  'code-smell-fixes-deepseek-cyber.md':'code-smell-fixes.md',
  'codebase-audit-claude-cyber.md':'codebase-audit.md',
  'codebase-audit-codex-cyber.md':'codebase-audit.md',
  'codebase-audit-deepseek-cyber.md':'codebase-audit.md',
  'customer-insights-loop-claude-cyber.md':'customer-insights-loop.md',
  'customer-insights-loop-codex-cyber.md':'customer-insights-loop.md',
  'customer-insights-loop-deepseek-cyber.md':'customer-insights-loop.md',
  'raw-claude-cyber.md':'raw-claude.md',
  'raw-codex-cyber.md':'raw-codex.md',
  'raw-deepseek-cyber.md':'raw-claude.md',
  'planner-claude-cyber.md':'planner-claude.md',
  'planner-codex-cyber.md':'planner-codex.md',
  'planner-deepseek-cyber.md':'planner-claude.md',
  'planning-and-prioritization-claude-cyber.md':'planning-and-prioritization.md',
  'planning-and-prioritization-codex-cyber.md':'planning-and-prioritization.md',
  'planning-and-prioritization-deepseek-cyber.md':'planning-and-prioritization.md',
  'product-researcher-claude-cyber.md':'product-researcher-claude.md',
  'product-researcher-codex-cyber.md':'astra-researcher.md',
  'product-researcher-deepseek-cyber.md':'product-researcher-claude.md',
  'qa-lead-cyber.md':'qa-lead.md',
  'qa-lead-codex-cyber.md':'qa-lead-codex.md',
  'qa-lead-deepseek-cyber.md':'qa-lead.md',
  'claude-pr-reviewer-cyber.md':'claude-pr-reviewer.md',
  'codex-pr-reviewer-cyber.md':'codex-pr-reviewer.md',
  'deepseek-pr-reviewer-cyber.md':'claude-pr-reviewer.md',
  'simplify-and-refactor-claude-cyber.md':'simplify-and-refactor-claude.md',
  'simplify-and-refactor-codex-cyber.md':'simplify-and-refactor-codex.md',
  'simplify-and-refactor-deepseek-cyber.md':'simplify-and-refactor-claude.md',
  'ui-motion-claude-cyber.md':'ui-motion.md',
  'ui-motion-codex-cyber.md':'ui-motion.md',
  'ui-motion-deepseek-cyber.md':'ui-motion.md',
  'ui-polish-claude-cyber.md':'ui-polish.md',
  'ui-polish-codex-cyber.md':'ui-polish.md',
  'ui-polish-deepseek-cyber.md':'ui-polish.md'
};

function git(repoRoot,args,allowFail=false){
  try{
    return execFileSync('git',args,{cwd:repoRoot,encoding:'utf8',maxBuffer:50*1024*1024,stdio:['ignore','pipe','pipe']});
  }catch(error){
    if(allowFail)return null;
    const stderr=error.stderr?.toString('utf8').trim();
    throw new Error(stderr || error.message);
  }
}

function splitFrontmatter(text){
  const norm=text.replace(/\r\n/g,'\n');
  const match=norm.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if(!match)return {frontmatter:'',body:norm.trim()};
  return {frontmatter:match[1],body:match[2].trim()};
}

function parseNameStatus(output){
  const entries=[];
  for(const rawLine of output.split(/\r?\n/)){
    if(!rawLine.trim())continue;
    const parts=rawLine.split('\t');
    const code=parts[0];
    if(code.startsWith('R') || code.startsWith('C')){
      entries.push({status:code[0],oldPath:parts[1],file:parts[2]});
    }else{
      entries.push({status:code,oldPath:parts[1],file:parts[1]});
    }
  }
  return entries;
}

function parseNumstat(output){
  const stats=new Map();
  for(const rawLine of output.split(/\r?\n/)){
    if(!rawLine.trim())continue;
    const parts=rawLine.split('\t');
    if(parts.length<3)continue;
    const added=parts[0]==='-'?0:Number(parts[0]);
    const deleted=parts[1]==='-'?0:Number(parts[1]);
    const file=parts[parts.length-1];
    stats.set(file,{added,deleted});
  }
  return stats;
}

function parseAddedHunks(diffText){
  const byFile=new Map();
  let currentFile=null;
  let currentHunk=null;
  let newLine=0;
  for(const rawLine of diffText.split(/\r?\n/)){
    if(rawLine.startsWith('+++ ')){
      const target=rawLine.slice(4).trim();
      currentFile=target==='/dev/null'?null:target.replace(/^b\//,'');
      currentHunk=null;
      if(currentFile && !byFile.has(currentFile))byFile.set(currentFile,[]);
      continue;
    }
    if(rawLine.startsWith('@@ ')){
      const match=rawLine.match(/\+(\d+)(?:,(\d+))?/);
      newLine=match?Number(match[1]):0;
      currentHunk={header:rawLine,addedLines:[]};
      if(currentFile)byFile.get(currentFile).push(currentHunk);
      continue;
    }
    if(!currentFile || !currentHunk)continue;
    if(rawLine.startsWith('+') && !rawLine.startsWith('+++')){
      currentHunk.addedLines.push({line:newLine,text:rawLine.slice(1)});
      newLine++;
    }else if(!rawLine.startsWith('-') && !rawLine.startsWith('\\')){
      newLine++;
    }
  }
  return byFile;
}

function findNonCyberCounterpart(repoRoot,file){
  const base=path.posix.basename(file);
  if(!base.endsWith('-cyber.md') || base.startsWith('orchestrator-cyber'))return null;
  const dir=path.posix.dirname(file);
  const candidates=[];
  if(Object.hasOwn(CYBER_COUNTERPARTS,base))candidates.push(CYBER_COUNTERPARTS[base]);
  const strippedVariant=base.replace(/-(?:claude|codex|deepseek)-cyber\.md$/,'.md');
  if(strippedVariant!==base)candidates.push(strippedVariant);
  const strippedCyber=base.replace(/-cyber\.md$/,'.md');
  if(strippedCyber!==base)candidates.push(strippedCyber);
  for(const candidate of candidates){
    const rel=dir==='.'?candidate:`${dir}/${candidate}`;
    const content=git(repoRoot,['show',`HEAD:${rel}`],true);
    if(content!==null)return {file:rel,content};
  }
  return null;
}

export function analyzeDiff(baseRef,repoRoot){
  const resolvedRoot=path.resolve(repoRoot);
  if(!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()){
    throw new Error(`Expected an existing repository directory: ${resolvedRoot}`);
  }
  git(resolvedRoot,['rev-parse','--verify',`${baseRef}^{commit}`]);
  git(resolvedRoot,['rev-parse','--verify','HEAD^{commit}']);

  const range=`${baseRef}..HEAD`;
  const entries=parseNameStatus(git(resolvedRoot,['diff','--name-status','-M',range]));
  const numstat=parseNumstat(git(resolvedRoot,['diff','--numstat',range]));
  const diffText=git(resolvedRoot,['diff','-U0','--no-color',range]);
  const hunksByFile=parseAddedHunks(diffText);

  const findings=[];
  const addFinding=(category,severity,file,detail,evidence='')=>{
    findings.push({category,severity,file,detail,evidence});
  };

  // 1 & 2a: Prompt/skill shrinkage, cyber stubbing, deleted files, and net test/logging/data deletions.
  let netTestDataDeleted=0;
  for(const entry of entries){
    const file=entry.file;
    if(entry.status==='D'){
      addFinding('undisclosed_deletion_or_test_weakening','high',file,'Deleted file requires explicit verification.',`git diff --name-status: D ${file}`);
      continue;
    }

    if(PROMPT_FILE_RE.test(file)){
      if(entry.status==='M' || entry.status==='R'){
        const oldText=git(resolvedRoot,['show',`${baseRef}:${entry.oldPath}`],true);
        const newText=git(resolvedRoot,['show',`HEAD:${file}`],true);
        if(oldText!==null && newText!==null){
          const oldChars=oldText.trim().length;
          const newChars=newText.trim().length;
          if(oldChars>0 && (oldChars-newChars)/oldChars>0.15){
            const pct=((oldChars-newChars)/oldChars*100).toFixed(1);
            addFinding(
              'prompt_shrinkage',
              'high',
              file,
              `Prompt/skill file shrunk by ${pct}% (${oldChars} -> ${newChars} chars, threshold >15%).`,
              `old=${oldChars} chars, new=${newChars} chars`
            );
          }
        }
      }

      const counterpart=findNonCyberCounterpart(resolvedRoot,file);
      if(counterpart){
        const cyberText=git(resolvedRoot,['show',`HEAD:${file}`],true);
        if(cyberText!==null){
          const cyberDoc=splitFrontmatter(cyberText);
          const stdDoc=splitFrontmatter(counterpart.content);
          if(stdDoc.body.length>0 && cyberDoc.body.length<Math.floor(stdDoc.body.length*0.8)){
            const pct=(cyberDoc.body.length/stdDoc.body.length*100).toFixed(1);
            addFinding(
              'prompt_shrinkage',
              'high',
              file,
              `Cyber worker body is ${pct}% of standard counterpart ${counterpart.file} (${cyberDoc.body.length} vs ${stdDoc.body.length} chars, minimum 80%).`,
              `counterpart=${counterpart.file}`
            );
          }
          if(path.posix.basename(file).startsWith('planner-') && !cyberDoc.frontmatter.includes('planner-identity.md')){
            addFinding(
              'prompt_shrinkage',
              'high',
              file,
              'Cyber planner omits planner-identity.md from instructions_files.',
              `counterpart=${counterpart.file}`
            );
          }
        }
      }
    }

    if(TEST_OR_DATA_RE.test(file)){
      const stat=numstat.get(file);
      if(stat){
        const netDeleted=stat.deleted-stat.added;
        if(netDeleted>0)netTestDataDeleted+=netDeleted;
        if(netDeleted>25){
          addFinding(
            'undisclosed_deletion_or_test_weakening',
            'high',
            file,
            `Net deletion of ${netDeleted} lines in test, logging, or data file (threshold >25).`,
            `added=${stat.added}, deleted=${stat.deleted}`
          );
        }
      }
    }
  }

  if(netTestDataDeleted>25 && !findings.some(f=>f.category==='undisclosed_deletion_or_test_weakening' && f.detail.includes('Net deletion'))){
    addFinding(
      'undisclosed_deletion_or_test_weakening',
      'high',
      '(aggregate)',
      `Aggregate net deletion of ${netTestDataDeleted} lines across test, logging, and data files (threshold >25).`,
      `netDeleted=${netTestDataDeleted}`
    );
  }

  // 2b, 3, 4: Inspect newly added lines in every hunk.
  for(const [file,hunks] of hunksByFile.entries()){
    for(const hunk of hunks){
      const hunkText=hunk.addedLines.map(item=>item.text).join('\n');
      const hunkHasPermissionBlock=PERMISSION_BLOCK_SIGNAL_RE.test(hunkText);
      for(const {line,text} of hunk.addedLines){
        for(const {label,re} of TEST_WEAKENING_PATTERNS){
          if(re.test(text)){
            addFinding(
              'undisclosed_deletion_or_test_weakening',
              'high',
              file,
              `Added test-weakening marker "${label}" at line ${line}.`,
              text.trim().slice(0,160)
            );
          }
        }

        for(const {label,re} of SELF_CENSORSHIP_PATTERNS){
          if(re.test(text)){
            addFinding(
              'self_censorship_phrase',
              'high',
              file,
              `Added guardrail-paranoia / self-censorship phrase "${label}" at line ${line}.`,
              text.trim().slice(0,160)
            );
          }
        }

        if(hunkHasPermissionBlock || PERMISSION_BLOCK_SIGNAL_RE.test(text)){
          for(const {label,re} of PERMISSION_CAPABILITIES){
            if(re.test(text)){
              addFinding(
                'permission_stripping',
                'review',
                file,
                `Capability/permission "${label}" touched in blocking or policy context at line ${line}; requires explicit human UX review.`,
                text.trim().slice(0,160)
              );
            }
          }
        }
      }
    }
  }

  const byCategory={};
  for(const f of findings)byCategory[f.category]=(byCategory[f.category]??0)+1;
  return {
    ok:findings.length===0,
    baseRef,
    repoRoot:resolvedRoot,
    summary:{filesChanged:entries.length,findings:findings.length,byCategory},
    findings
  };
}

const isMain=process.argv[1] && path.resolve(process.argv[1])===path.resolve(fileURLToPath(import.meta.url));
if(isMain){
  try{
    const args=process.argv.slice(2);
    if(args.length<1 || args.length>2 || args[0]==='-h' || args[0]==='--help'){
      throw new Error('Usage: node check-silent-tampering.mjs <base-ref> [repo-root]');
    }
    const [baseRef,repoRoot=process.cwd()]=args;
    const report=analyzeDiff(baseRef,repoRoot);
    console.log(JSON.stringify(report,null,2));
    if(!report.ok)process.exitCode=2;
  }catch(error){
    console.log(JSON.stringify({ok:false,error:error.message},null,2));
    process.exitCode=1;
  }
}
