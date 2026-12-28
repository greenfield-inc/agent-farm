import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {openInEditor} from '../dist/interactive.js';
import {openInBrowser} from '../dist/open.js';

const cli=fileURLToPath(new URL('../dist/cli.js',import.meta.url));

test('the editor gets quoted flags and a literal file name',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'af-editor-')),script=path.join(dir,'fake editor.cjs'),out=path.join(dir,'args');
 const previous=process.env.EDITOR;
 t.after(()=>{if(previous===undefined)delete process.env.EDITOR;else process.env.EDITOR=previous;fs.rmSync(dir,{recursive:true,force:true});});
 fs.writeFileSync(script,"require('fs').writeFileSync("+JSON.stringify(out)+",JSON.stringify(process.argv.slice(2)))");
 process.env.EDITOR='"'+process.execPath+'" "'+script+'" --wait "two words"';
 const file=path.join(dir,'$(echo expanded) & notes.md');
 openInEditor(file);
 assert.deepEqual(JSON.parse(fs.readFileSync(out)),['--wait','two words',file]);
});

test('browser launch refuses non-web URLs',()=>{
 for(const url of ['file:///example','mailto:test@example.org','custom:open','/relative'])assert.throws(()=>openInBrowser(url),/HTTP|Invalid URL/);
});

test('bare agent-farm starts setup on first launch',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-first-'));t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const env={...process.env,HOME:home,USERPROFILE:home};delete env.AGENT_FARM_CONFIG_ROOT;
 const result=spawnSync(process.execPath,[cli],{cwd:home,env,encoding:'utf8',input:''});
 assert.match(result.stdout,/First-time setup/);
});
