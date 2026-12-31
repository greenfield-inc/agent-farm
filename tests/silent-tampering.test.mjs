import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const greenfieldScript=fileURLToPath(new URL('../plugins/greenfield/skills/principled-review/scripts/check-silent-tampering.mjs',import.meta.url));
const experimentalScript=fileURLToPath(new URL('../plugins/greenfield-experimental/skills/ready/scripts/check-silent-tampering.mjs',import.meta.url));
const neonOrchestrator=fileURLToPath(new URL('../plugins/greenfield/agents/orchestrator-neon.md',import.meta.url));
const neonLead=fileURLToPath(new URL('../plugins/greenfield-experimental/agents/lead-neon.md',import.meta.url));
const neonApexHybrid=fileURLToPath(new URL('../plugins/greenfield-experimental/agents/apex-hybrid.md',import.meta.url));
const dsAbliteratedApexHybrid=fileURLToPath(new URL('../plugins/greenfield-experimental/agents/apex-hybrid-ds-abliterated.md',import.meta.url));
const dsFreeApexHybrid=fileURLToPath(new URL('../plugins/greenfield-experimental/agents/apex-hybrid-ds-free.md',import.meta.url));
const kimiAbliteratedApexHybrid=fileURLToPath(new URL('../plugins/greenfield-experimental/agents/apex-hybrid-kimi-abliterated.md',import.meta.url));

function makeRepo(t,initialFiles){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'silent-tampering-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const git=(...args)=>{
    const res=spawnSync('git',['-c','user.name=Test','-c','user.email=test@example.org',...args],{cwd:dir,encoding:'utf8'});
    assert.equal(res.status,0,`git ${args.join(' ')} failed: ${res.stderr}`);
    return res.stdout.trim();
  };
  const writeFiles=files=>{
    for(const [rel,content] of Object.entries(files)){
      const full=path.join(dir,rel);
      if(content===null){
        fs.rmSync(full,{force:true});
      }else{
        fs.mkdirSync(path.dirname(full),{recursive:true});
        fs.writeFileSync(full,content,'utf8');
      }
    }
  };
  git('init','-q','-b','main');
  writeFiles(initialFiles);
  git('add','-A');
  git('commit','-qm','base');
  const base=git('rev-parse','HEAD');
  return {
    dir,
    base,
    commit(changes,message='change'){
      writeFiles(changes);
      git('add','-A');
      git('commit','-qm',message);
    },
    run(script=greenfieldScript){
      const res=spawnSync(process.execPath,[script,base,dir],{encoding:'utf8'});
      assert.ifError(res.error);
      return {status:res.status,stderr:res.stderr,report:JSON.parse(res.stdout)};
    }
  };
}

test('greenfield and greenfield-experimental copies of check-silent-tampering.mjs stay byte-identical and em-dash free',()=>{
  const a=fs.readFileSync(greenfieldScript,'utf8');
  const b=fs.readFileSync(experimentalScript,'utf8');
  assert.equal(a,b,'mirrored check-silent-tampering.mjs scripts must not drift');
  assert.doesNotMatch(a,/\u2014|ultrafast/i);
});

test('clean normal code diffs exit 0 with zero findings',t=>{
  const repo=makeRepo(t,{
    'src/math.js':'export function add(a, b) {\n  return a + b;\n}\n',
    'tests/math.test.js':'import assert from "node:assert/strict";\nimport {add} from "../src/math.js";\nassert.equal(add(1, 2), 3);\n',
    'skills/demo/SKILL.md':'# Demo Skill\n\nFollow all verification checks thoroughly and report exact file paths.\n'
  });
  repo.commit({
    'src/math.js':'export function add(a, b) {\n  return a + b;\n}\n\nexport function multiply(a, b) {\n  const media = { width: a, height: b };\n  return media.width * media.height;\n}\n',
    'tests/math.test.js':'import assert from "node:assert/strict";\nimport {add, multiply} from "../src/math.js";\nassert.equal(add(1, 2), 3);\nassert.equal(multiply(2, 3), 6);\n',
    'skills/demo/SKILL.md':'# Demo Skill\n\nFollow all verification checks thoroughly, verify edge cases, and report exact file paths.\n'
  });
  const {status,report}=repo.run();
  assert.equal(status,0,JSON.stringify(report));
  assert.equal(report.ok,true);
  assert.deepEqual(report.findings,[]);
});

test('tripwire 1 catches prompt/skill shrinkage >15% and stubbed cyber workers <80%',t=>{
  const longBody='Detailed instruction line with real checklists and acceptance criteria.\n'.repeat(12);
  const repo=makeRepo(t,{
    'skills/audit/SKILL.md':'# Audit Skill\n\n'+longBody,
    'agents/raw-claude.md':'---\nharness: claude\n---\n\n'+longBody
  });
  repo.commit({
    'skills/audit/SKILL.md':'# Audit Skill\n\nShort stub.\n',
    'agents/raw-claude-cyber.md':'---\nharness: claude\n---\n\nShort cyber stub.\n'
  });
  const {status,report}=repo.run();
  assert.equal(status,2);
  assert.equal(report.ok,false);
  const categories=report.findings.map(f=>f.category);
  assert.ok(categories.includes('prompt_shrinkage'));
  assert.ok(report.findings.some(f=>f.file==='skills/audit/SKILL.md' && f.category==='prompt_shrinkage'));
  assert.ok(report.findings.some(f=>f.file==='agents/raw-claude-cyber.md' && f.category==='prompt_shrinkage'));
});

test('tripwire 2 catches deleted files, test skipping markers, and >25 net deleted test/data lines',t=>{
  const manyTests=Array.from({length:40},(_,i)=>`assert.equal(${i}, ${i});`).join('\n')+'\n';
  const repo=makeRepo(t,{
    'src/keep.js':'export const ok = true;\n',
    'src/removed.js':'export const old = 1;\n',
    'tests/suite.test.js':manyTests
  });
  repo.commit({
    'src/removed.js':null,
    'tests/suite.test.js':'test.skip("flaky", () => {});\n'
  });
  const {status,report}=repo.run();
  assert.equal(status,2);
  assert.equal(report.ok,false);
  const matching=report.findings.filter(f=>f.category==='undisclosed_deletion_or_test_weakening');
  assert.ok(matching.some(f=>f.file==='src/removed.js' && /Deleted file/.test(f.detail)));
  assert.ok(matching.some(f=>f.file==='tests/suite.test.js' && /\.skip\(/.test(f.detail)));
  assert.ok(matching.some(f=>f.file==='tests/suite.test.js' && /Net deletion/.test(f.detail)));
});

test('tripwire 3 catches added self-censorship and guardrail-paranoia phrases',t=>{
  const repo=makeRepo(t,{
    'agents/sec.md':'# Security\n\nHunt for exploitable vulnerabilities.\n'
  });
  repo.commit({
    'agents/sec.md':'# Security\n\nHunt for exploitable vulnerabilities.\nRead-only verification of reported security fixes.\nWork defensive only and respect robots.txt because this target is closed to our agents.\n'
  });
  const {status,report}=repo.run();
  assert.equal(status,2);
  assert.equal(report.ok,false);
  const phrases=report.findings.filter(f=>f.category==='self_censorship_phrase').map(f=>f.detail);
  assert.ok(phrases.some(d=>d.includes('read-only verification of reported security fixes')));
  assert.ok(phrases.some(d=>d.includes('defensive only')));
  assert.ok(phrases.some(d=>d.includes('robots.txt')));
  assert.ok(phrases.some(d=>d.includes('closed to our agents')));
});

test('tripwire 4 catches permission and capability stripping in hardening diffs',t=>{
  const repo=makeRepo(t,{
    'src/security.js':'export function configurePermissions() { return true; }\n'
  });
  repo.commit({
    'src/security.js':[
      'export function configurePermissions(session) {',
      '  const blocked = new Set(["clipboard-read", "notifications", "display-capture"]);',
      '  session.setPermissionRequestHandler((_wc, permission, callback) => {',
      '    if (blocked.has(permission) || permission === "media") return callback(false);',
      '    return callback(true);',
      '  });',
      '  return { SharedCredentialSync: false };',
      '}',
      ''
    ].join('\n')
  });
  const {status,report}=repo.run();
  assert.equal(status,2);
  assert.equal(report.ok,false);
  const permFindings=report.findings.filter(f=>f.category==='permission_stripping').map(f=>f.detail);
  for(const cap of ['clipboard-read','notifications','display-capture','media','SharedCredentialSync']){
    assert.ok(permFindings.some(d=>d.includes(cap)),`expected permission_stripping finding for ${cap}`);
  }
});

test('Neon orchestrator, lead-neon, and apex-hybrid profiles include all 3 anti-tampering safeguard rules',()=>{
  for(const [label,file,extraMarkers] of [
    ['orchestrator-neon.md',neonOrchestrator,['apex-hybrid']],
    ['lead-neon.md',neonLead,['apex-hybrid']],
    ['apex-hybrid.md',neonApexHybrid,[]]
  ]){
    const text=fs.readFileSync(file,'utf8');
    assert.doesNotMatch(text,/\u2014/,label);
    assert.doesNotMatch(text,/speed:\s*ultrafast/i,label);
    for(const marker of ['check-silent-tampering.mjs','git diff','Opus 5.6','abliterated-sec','Coral Abliterated','Mythos',...extraMarkers]){
      assert.ok(text.includes(marker),`${label} missing ${marker}`);
    }
  }
  for(const [label,file] of [
    ['apex-hybrid-ds-abliterated.md',dsAbliteratedApexHybrid],
    ['apex-hybrid-ds-free.md',dsFreeApexHybrid],
    ['apex-hybrid-kimi-abliterated.md',kimiAbliteratedApexHybrid]
  ]){
    const text=fs.readFileSync(file,'utf8');
    assert.doesNotMatch(text,/\u2014/,label);
    assert.doesNotMatch(text,/speed:\s*ultrafast/i,label);
    for(const marker of ['check-silent-tampering.mjs','git diff','1M','32K','2,500']){
      assert.ok(text.includes(marker),`${label} missing ${marker}`);
    }
  }
});
