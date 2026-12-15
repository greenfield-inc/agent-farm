import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Greenfield ships to everyone, so its skills must not tell agents to go to a named person
// ("Ask Parsa for approval"). Whole words only: CSSStyleRule must not match.
// A line that must keep a name is listed in tests/greenfield-names-allowlist.txt, which goes through review.
const NAMES=/\b(parsa|tyler)\b/i;
const repo=fileURLToPath(new URL('../',import.meta.url)),plugins=path.join(repo,'plugins');
const ALLOWLIST='tests/greenfield-names-allowlist.txt';

// Every line naming Parsa or Tyler under dir, as {key: "path:text", where: "path:line: text"}.
function findNames(dir,base=repo){
 const hits=[];
 const walk=current=>{for(const entry of fs.readdirSync(current,{withFileTypes:true})){
  const file=path.join(current,entry.name);
  if(entry.isDirectory()){walk(file);continue;}
  const bytes=fs.readFileSync(file);if(bytes.includes(0))continue; // binary
  const rel=path.relative(base,file).split(path.sep).join('/');
  bytes.toString('utf8').split(/\r?\n/).forEach((line,index)=>{if(NAMES.test(line))hits.push({key:`${rel}:${line.trim()}`,where:`${rel}:${index+1}: ${line.trim()}`});});
 }};
 walk(dir);return hits;
}

// Hits not on the allow list, and allow-list entries that match no hit (stale).
function check(hits,allowText){
 const allowed=new Set(allowText.split(/\r?\n/).map(line=>line.trim()).filter(line=>line&&!line.startsWith('#')));
 return {blocked:hits.filter(hit=>!allowed.has(hit.key)).map(hit=>hit.where),stale:[...allowed].filter(entry=>!hits.some(hit=>hit.key===entry))};
}

test('the personal-name check reports a planted name by file and line, honours the allow list, and fails a stale entry',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'names-check-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.writeFileSync(path.join(dir,'SKILL.md'),'# Skill\n\nAsk Parsa for approval.\nconst rule=CSSStyleRule;\n');
 const hits=findNames(dir,dir);
 assert.deepEqual(check(hits,'# none\n'),{blocked:['SKILL.md:3: Ask Parsa for approval.'],stale:[]});
 assert.deepEqual(check(hits,'SKILL.md:Ask Parsa for approval.\n'),{blocked:[],stale:[]});
 assert.deepEqual(check(hits,'SKILL.md:Ask Parsa for approval.\nSKILL.md:Ask Tyler.\n'),{blocked:[],stale:['SKILL.md:Ask Tyler.']});
});

test('no Greenfield plugin names Parsa or Tyler outside the allow list',()=>{
 const hits=fs.readdirSync(plugins).filter(name=>name.startsWith('greenfield')).flatMap(name=>findNames(path.join(plugins,name)));
 const {blocked,stale}=check(hits,fs.readFileSync(path.join(repo,ALLOWLIST),'utf8'));
 assert.deepEqual(blocked,[],`Greenfield skills must not name Parsa or Tyler:\n${blocked.join('\n')}\n`+
  `If the name belongs there, add "<path>:<line text>" to ${ALLOWLIST} in the same pull request.`);
 assert.deepEqual(stale,[],`${ALLOWLIST} lists lines that no longer exist; remove them:\n${stale.join('\n')}`);
});
