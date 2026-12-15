import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Greenfield ships to everyone, so its skills must not tell agents to go to a named person
// ("Ask Parsa for approval"). Whole words only: CSSStyleRule must not match.
const NAMES=/\b(parsa|tyler)\b/i;
const BYPASS='AGENT_FARM_ALLOW_PERSONAL_NAMES';
const repo=fileURLToPath(new URL('../',import.meta.url)),plugins=path.join(repo,'plugins');

function findNames(dir,base=repo){
 const hits=[];
 const walk=current=>{for(const entry of fs.readdirSync(current,{withFileTypes:true})){
  const file=path.join(current,entry.name);
  if(entry.isDirectory()){walk(file);continue;}
  const bytes=fs.readFileSync(file);if(bytes.includes(0))continue; // binary
  bytes.toString('utf8').split(/\r?\n/).forEach((line,index)=>{if(NAMES.test(line))hits.push(`${path.relative(base,file).split(path.sep).join('/')}:${index+1}: ${line.trim()}`);});
 }};
 walk(dir);return hits;
}

test('the personal-name check reports the file and line of a planted name and ignores CSSStyleRule',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'names-check-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.writeFileSync(path.join(dir,'SKILL.md'),'# Skill\n\nAsk Parsa for approval.\nconst rule=CSSStyleRule;\n');
 assert.deepEqual(findNames(dir,dir),['SKILL.md:3: Ask Parsa for approval.']);
});

test('no Greenfield plugin names Parsa or Tyler',t=>{
 if(process.env[BYPASS]){t.skip(`${BYPASS} is set`);return;}
 const hits=fs.readdirSync(plugins).filter(name=>name.startsWith('greenfield')).flatMap(name=>findNames(path.join(plugins,name)));
 assert.deepEqual(hits,[],`Greenfield skills must not name Parsa or Tyler:\n${hits.join('\n')}\n`+
  `If the name belongs there, add the allow-personal-names label to the pull request (locally: ${BYPASS}=1 pnpm test).`);
});
