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

test('MCP login requires the workspace that defines the connection',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'af-login-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',cwd:root,env:{...process.env,HOME:root,USERPROFILE:root}});
 const help=run('help','mcp','login');
 assert.equal(help.status,0,help.stderr);
 assert.doesNotMatch(help.stdout,/--no-workspace/);
 assert.match(run('help','workspace','show').stdout,/--no-workspace/);
 const login=run('mcp','login','remote','--no-workspace','--config-root',root);
 assert.equal(login.status,1);
 assert.match(login.stderr,/--no-workspace.*workspace show/);
});

test('provider show reads settings with a leading UTF-8 BOM',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'af-provider-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.writeFileSync(path.join(root,'settings.json'),'\uFEFF{"provider":{"name":"example","base_url":"https://example.org","api_key_env":"EXAMPLE_KEY"}}');
 const result=spawnSync(process.execPath,[cli,'provider','show','--config-root',root],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/Provider: example/);
});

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
