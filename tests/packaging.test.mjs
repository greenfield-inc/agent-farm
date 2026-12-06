import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));

/** `npm pack` runs this package's prepare script even under --ignore-scripts, and prepare rebuilds dist, which
 *  sibling test files are importing as the suite runs. Pack a copy of what the manifest ships, from a manifest
 *  with no scripts at all, so the real dist is only ever read. */
function packable(t) {
 const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-pack-')));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
 delete manifest.scripts;
 fs.writeFileSync(path.join(base,'package.json'),JSON.stringify(manifest,null,2)+'\n');
 for (const entry of manifest.files) {
  const source=path.join(root,entry);
  // Dereference rather than relink: recreating a symlink needs a privilege Windows withholds by default.
  if (fs.existsSync(source)) fs.cpSync(source,path.join(base,entry),{recursive:true,dereference:true});
 }
 return base;
}

test('every bundled plugin installs by name from the packed npm tarball',t=>{
 // npm drops some files (any .gitignore, for one) that a repo-directory install would still see.
 const base=packable(t),tarball=execFileSync('npm',['pack','--ignore-scripts','--silent'],{cwd:base,encoding:'utf8',shell:process.platform==='win32'}).trim().split('\n').at(-1);
 execFileSync('tar',['-xzf',tarball],{cwd:base});
 const unpacked=path.join(base,'package'),home=path.join(base,'home'),configRoot=path.join(base,'config');
 fs.symlinkSync(path.join(root,'node_modules'),path.join(unpacked,'node_modules'),'junction');
 fs.mkdirSync(home);
 const plugins=fs.readdirSync(path.join(unpacked,'plugins'));
 assert.deepEqual(plugins.sort(),fs.readdirSync(path.join(root,'plugins')).sort(),'Every repository plugin ships in the package');
 for (const name of plugins) {
  const result=spawnSync(process.execPath,[path.join(unpacked,'dist/cli.js'),'plugin','install',name,'--config-root',configRoot],{cwd:home,encoding:'utf8',env:{...process.env,HOME:home,USERPROFILE:home}});
  assert.equal(result.status,0,`plugins/${name}: ${result.stderr}`);
 }
});

test('packing never rebuilds the dist that sibling tests import',t=>{
 const before=fs.readdirSync(path.join(root,'dist')).map(name=>{
  const file=path.join(root,'dist',name);
  return `${name}:${fs.statSync(file).mtimeMs}`;
 }).join('\n');
 execFileSync('npm',['pack','--dry-run','--json','--ignore-scripts'],{cwd:packable(t),encoding:'utf8',shell:process.platform==='win32'});
 const after=fs.readdirSync(path.join(root,'dist')).map(name=>{
  const file=path.join(root,'dist',name);
  return `${name}:${fs.statSync(file).mtimeMs}`;
 }).join('\n');
 assert.equal(after,before,'npm pack rewrote the real dist; sibling test files import it while the suite runs');
});

const commitFixture=(cwd)=>{
 const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
 git('init','-q');git('add','.');git('-c','user.name=Test','-c','user.email=test@example.com','commit','-qm','fixture');
 // The stamp script imports dist/plugins.js, which needs the dependencies; linked after the commit, so untracked.
 fs.symlinkSync(path.join(root,'node_modules'),path.join(cwd,'node_modules'),'junction');
 return git;
};

test('the published package carries each bundled plugin packed with its repository, commit and folder',t=>{
 const base=packable(t);
 fs.cpSync(path.join(root,'scripts/pack-bundled-plugins.mjs'),path.join(base,'scripts/pack-bundled-plugins.mjs'));
 const git=commitFixture(base),commit=git('rev-parse','HEAD'),committed=fs.readFileSync(path.join(base,'plugins/greenfield/plugin.yaml'),'utf8');
 const script=path.join(base,'scripts/pack-bundled-plugins.mjs'),node=(...args)=>execFileSync(process.execPath,[script,...args],{cwd:base,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 node('stamp');
 const tarball=execFileSync('npm',['pack','--ignore-scripts','--silent'],{cwd:base,encoding:'utf8',shell:process.platform==='win32'}).trim().split('\n').at(-1);
 node('restore');
 assert.equal(git('status','--porcelain','--','plugins'),'','restore puts back the committed manifests');
 assert.equal(fs.readFileSync(path.join(base,'plugins/greenfield/plugin.yaml'),'utf8'),committed);
 execFileSync('tar',['-xzf',tarball],{cwd:base});
 const unpacked=path.join(base,'package'),home=path.join(base,'home'),configRoot=path.join(base,'config'),repository='https://github.com/greenfield-inc/agent-farm.git';
 fs.symlinkSync(path.join(root,'node_modules'),path.join(unpacked,'node_modules'),'junction');
 fs.mkdirSync(home);
 for (const name of fs.readdirSync(path.join(unpacked,'plugins'))) {
  const result=spawnSync(process.execPath,[path.join(unpacked,'dist/cli.js'),'plugin','install',name,'--config-root',configRoot],{cwd:home,encoding:'utf8',env:{...process.env,HOME:home,USERPROFILE:home}});
  assert.equal(result.status,0,`plugins/${name}: ${result.stderr}`);
  const receipt=JSON.parse(fs.readFileSync(path.join(configRoot,'.plugins',`${name}.json`),'utf8'));
  assert.deepEqual(receipt.source,{repository,commit,path:`plugins/${name}`},name);
 }
 assert.match(commit,/^[0-9a-f]{40}$/);
});

test('packing refuses to stamp bundled plugins that differ from the commit, unless told the package is local',t=>{
 const base=packable(t);
 fs.cpSync(path.join(root,'scripts/pack-bundled-plugins.mjs'),path.join(base,'scripts/pack-bundled-plugins.mjs'));
 commitFixture(base);
 fs.appendFileSync(path.join(base,'plugins/greenfield/README.md'),'\nlocal edit\n');
 const script=path.join(base,'scripts/pack-bundled-plugins.mjs'),before=fs.readFileSync(path.join(base,'plugins/greenfield/plugin.yaml'),'utf8');
 const refused=spawnSync(process.execPath,[script,'stamp'],{cwd:base,encoding:'utf8',env:{...process.env,AGENT_FARM_PACK_UNSTAMPED:''}});
 assert.notEqual(refused.status,0);
 assert.match(refused.stderr,/plugins\/ differs from HEAD/);
 const allowed=spawnSync(process.execPath,[script,'stamp'],{cwd:base,encoding:'utf8',env:{...process.env,AGENT_FARM_PACK_UNSTAMPED:'1'}});
 assert.equal(allowed.status,0,allowed.stderr);
 assert.equal(fs.readFileSync(path.join(base,'plugins/greenfield/plugin.yaml'),'utf8'),before);
});

test('restore never overwrites a manifest edited after an interrupted pack',t=>{
 const base=packable(t);
 fs.cpSync(path.join(root,'scripts/pack-bundled-plugins.mjs'),path.join(base,'scripts/pack-bundled-plugins.mjs'));
 const git=commitFixture(base),manifest=path.join(base,'plugins/greenfield/plugin.yaml'),committed=fs.readFileSync(manifest,'utf8');
 const script=path.join(base,'scripts/pack-bundled-plugins.mjs'),run=command=>spawnSync(process.execPath,[script,command],{cwd:base,encoding:'utf8',env:{...process.env,AGENT_FARM_PACK_UNSTAMPED:''}});
 // A pack stopped after prepack: manifests stamped, saved copy left. The person resets plugins/ with git, then edits.
 assert.equal(run('stamp').status,0);
 git('checkout','--','plugins');
 const edited=committed.replace(/^version: .*$/m,'version: 9.9.9');
 fs.writeFileSync(manifest,edited);
 for (const command of ['stamp','restore']) {
  const result=run(command);
  assert.notEqual(result.status,0,command);
  assert.match(result.stderr,/plugins\/greenfield\/plugin\.yaml changed since an earlier pack stamped it/);
  assert.equal(fs.readFileSync(manifest,'utf8'),edited,`${command} kept the edit`);
 }
 // Back to the committed text (with CRLF, as git on Windows checks it out), the saved copy is stale but harmless:
 // restore leaves the files and clears it.
 git('checkout','--','plugins');
 const crlf=committed.replace(/\r?\n/g,'\r\n');
 fs.writeFileSync(manifest,crlf);
 const restored=run('restore');
 assert.equal(restored.status,0,restored.stderr);
 assert.equal(fs.readFileSync(manifest,'utf8'),crlf,'a line-ending difference is not an edit, and is left alone');
 git('checkout','--','plugins');
 assert.equal(git('status','--porcelain','--','plugins'),'');
 assert.equal(fs.existsSync(path.join(base,'.agent-farm/generated/bundled-plugin-manifests.json')),false);
});
