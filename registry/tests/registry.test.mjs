import {after,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile,execFileSync,spawn} from 'node:child_process';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {createApp} from '../dist/registry/src/app.js';
import {checkUpload} from '../dist/registry/src/check.js';
import {github} from '../dist/registry/src/github.js';
import {googleKey,localTestKey} from '../dist/registry/src/keys.js';
import {readList} from '../dist/registry/src/pulled.js';
import {cloudStore,localStore} from '../dist/registry/src/store.js';
import {fingerprint} from '../dist/src/profile-package.js';
import {fakeGitHub} from '../dev/fake-github.mjs';

const here=file=>fileURLToPath(new URL(file,import.meta.url)),execute=promisify(execFile);
const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-registry-')));
process.env.TMPDIR=base; // So the check for leftover folders sees only this run's.
const mira=101,otto=102,stranger=103,operator=104;
let db,postgres,service,hub,hubUrl,url,env,keyFile,publicKey;

const postgresBin=()=>{
 const found=[process.env.PG_BIN,...['/usr/lib/postgresql','/opt/homebrew/opt'].flatMap(root=>fs.existsSync(root)?fs.readdirSync(root).filter(name=>/^(postgresql@)?\d+$/.test(name)).map(name=>path.join(root,name,'bin')):[])].find(folder=>folder&&fs.existsSync(path.join(folder,'initdb')));
 assert.ok(found,'These tests need Postgres; set PG_BIN to the folder that holds initdb');return found;
};
const freePort=()=>new Promise(resolve=>{const server=net.createServer().listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});
const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(`http://127.0.0.1:${server.address().port}`)));
const run=(script,args=[],more={})=>execute(process.execPath,[here(script),...args],{env:{...env,...more}});
const signer=(...args)=>run('../dist/registry/src/signer.js',args);
const makeLive=(profile,version)=>run('../dev/make-live.mjs',[profile,version]);

before(async()=>{
 const bin=postgresBin(),port=await freePort(),data=path.join(base,'postgres');
 execFileSync(path.join(bin,'initdb'),['-D',data,'-U','registry','-A','trust','--no-sync'],{stdio:'ignore'});
 execFileSync(path.join(bin,'pg_ctl'),['-D',data,'-w','-l',path.join(base,'postgres.log'),'-o',`-p ${port} -h 127.0.0.1 -c unix_socket_directories= -c fsync=off`,'start'],{stdio:'ignore'});
 postgres=()=>execFileSync(path.join(bin,'pg_ctl'),['-D',data,'-m','immediate','stop'],{stdio:'ignore'});
 execFileSync(path.join(bin,'createdb'),['-h','127.0.0.1','-p',String(port),'-U','registry','registry_dev']);
 keyFile=path.join(base,'key.pem');const pair=generateKeyPairSync('ec',{namedCurve:'P-256'});
 fs.writeFileSync(keyFile,pair.privateKey.export({type:'pkcs8',format:'pem'}));publicKey=pair.publicKey.export({type:'spki',format:'pem'});
 env={PATH:process.env.PATH,HOME:base,DATABASE_URL:`postgres://registry@127.0.0.1:${port}/registry_dev`,PULLED_STORE:path.join(base,'pulled'),SIGNING_KEY:keyFile};
 await run('../dist/registry/src/admin.js',['setup']);
 db=new pg.Pool({connectionString:env.DATABASE_URL});db.on('error',()=>{});
 hub=fakeGitHub();hubUrl=await listen(hub.server);
 service=http.createServer(createApp({db,files:localStore(path.join(base,'files')),pulled:localStore(env.PULLED_STORE),github:github('client-id',hubUrl)}));url=await listen(service);
});
after(async()=>{service?.close();hub?.server.close();await db?.end();postgres?.();fs.rmSync(base,{recursive:true,force:true});});
beforeEach(async()=>{
 await db.query('TRUNCATE people, publishers CASCADE');fs.rmSync(env.PULLED_STORE,{recursive:true,force:true});
 for(const [publisher,id,login] of [['night-owls',mira,'mira-example'],['night-owls',otto,'otto-example']])await run('../dist/registry/src/admin.js',['add-member',publisher,String(id),login]);
 await run('../dist/registry/src/admin.js',['add-admin',String(operator),'operator-example']);
 hub.state.person={id:mira,login:'mira-example',name:'Mira Example',two_factor_authentication:true};hub.state.answer=undefined;hub.state.requests.length=0;
});

async function call(method,route,{token,body,at=url}={}){
 const answer=await fetch(`${at}/v1/${route}`,{method,headers:token?{authorization:'Bearer '+token}:{},body:body===undefined?undefined:typeof body==='string'?body:JSON.stringify(body)});
 const bytes=Buffer.from(await answer.arrayBuffer());return {status:answer.status,bytes,value:JSON.parse(bytes)};
}
async function signIn(id,login,two_factor_authentication=true){
 hub.state.person={id,login,name:null,two_factor_authentication};
 return call('POST','sign-in/token',{body:{device_code:'device-1'}});
}
const token=async(id=mira,login='mira-example')=>(await signIn(id,login)).value.token;
const contents=({version='1.0.0',skill='Work quietly.',extra={}}={})=>({
 'plugin.yaml':`name: night-shift\nversion: ${version}\ncli_major: 0\ntitle: Night shift\ndescription: Works through bugs overnight.\n`,
 'profiles/lead.yaml':'agent: lead\n',
 'agents/lead.md':'---\nharness: claude\nmodel: claude-opus-5-6\nskills: [triage]\n---\nTriage the backlog.\n',
 'skills/triage/SKILL.md':`---\nname: triage\ndescription: Sort bugs\n---\n${skill}\n`,...extra,
});
const upload=(options)=>({notes:'A release',package:{schema:1,files:Object.entries(contents(options)).map(([name,text])=>({path:name,executable:false,content:Buffer.from(text).toString('base64')}))}});
const publish=(auth,options)=>call('POST','profiles/@night-owls/night-shift/versions',{token:auth,body:upload(options)});
const versionRoute=number=>`profiles/@night-owls/night-shift/versions/${number}`;

test('only an approved publisher with two-factor on can sign in, and tokens are stored hashed',async()=>{
 assert.equal((await signIn(stranger,'stranger-example')).status,403);
 const off=await signIn(mira,'mira-example',false);assert.equal(off.status,403);assert.match(off.value.error,/two-factor/);
 hub.state.person={id:mira,login:'mira-example'};assert.equal((await call('POST','sign-in/token',{body:{device_code:'device-1'}})).status,403,'GitHub not saying is not a yes');
 hub.state.answer={error:'authorization_pending'};assert.equal((await call('POST','sign-in/token',{body:{device_code:'device-1'}})).status,202);
 hub.state.answer={error:'access_denied'};assert.match((await call('POST','sign-in/token',{body:{device_code:'device-1'}})).value.error,/cancelled/);
 hub.state.answer=undefined;const {value}=await signIn(mira,'mira-example');
 const {rows}=await db.query('SELECT * FROM sign_ins');assert.ok(!JSON.stringify(rows).includes(value.token)&&!JSON.stringify(value).includes('stand-in'));
 await call('POST','sign-in');assert.equal(hub.state.requests.at(-1).body.scope,'read:user');
});

test('a sign-in stops working when it expires, and a removed member is refused at once',async()=>{
 const auth=await token();assert.equal((await call('GET','me',{token:auth})).status,200);
 await db.query('DELETE FROM members WHERE person = $1',[mira]);assert.equal((await publish(auth)).status,403);
 await db.query(`UPDATE sign_ins SET expires_at = now() - interval '1 second'`);
 const late=await publish(auth);assert.equal(late.status,401);assert.match(late.value.error,/expired/);
 assert.equal((await publish()).status,401);assert.equal((await db.query('SELECT 1 FROM versions')).rowCount,0);
});

test('someone else\'s publisher and a wrong name are refused',async()=>{
 await run('../dist/registry/src/admin.js',['add-member','day-crew',String(stranger),'stranger-example']);
 assert.equal((await publish(await token(stranger,'stranger-example'))).status,403);
 assert.equal((await publish(await token(operator,'operator-example'))).status,403,'an admin can pull, not publish');
 await run('../dist/registry/src/admin.js',['remove-admin',String(operator)]);assert.equal((await signIn(operator,'operator-example')).status,403);
 assert.match((await call('POST','profiles/@night-owls/other/versions',{token:await token(),body:upload()})).value.error,/named night-shift/);
});

test('the service checks uploads itself and stores nothing it refuses',async()=>{
 const auth=await token(),key='gh'+'p_'+'a1'.repeat(18),files=(...more)=>({notes:'x',package:{schema:1,files:[...upload().package.files,...more]}});
 const secret=await publish(auth,{skill:key});assert.equal(secret.status,422);assert.deepEqual(secret.value.findings.map(item=>[item.file,item.kind]),[['skills/triage/SKILL.md','secret']]);assert.ok(!secret.bytes.includes(key));
 for(const body of [files({path:'../../escape',executable:false,content:'eA=='}),files({path:'skills/x',executable:false,content:'eA==',link:'/etc/passwd'}),{notes:'x',package:null},{package:upload().package},'not json','null',{...upload(),notes:'ask mira@shop-example.dev'}])
  assert.equal((await call('POST','profiles/@night-owls/night-shift/versions',{token:auth,body})).status,422);
 for(const options of [{extra:{'profiles/lead.yaml':'agent: missing\n'}},{version:'01.0.0'},{extra:{'agents/lead.md':'---\nharness: claude\nmodel: m\ninstructions_file: ../../../../../../etc/hosts.md\n---\n'}}]){const refused=await publish(auth,options);assert.equal(refused.status,422);assert.ok(!refused.value.error.includes(os.tmpdir()),refused.value.error);}
 const huge=await fetch(`${url}/v1/profiles/@night-owls/night-shift/versions`,{method:'POST',headers:{authorization:'Bearer '+auth},body:Buffer.alloc(16*1024*1024)}).then(answer=>answer.status,()=>413);assert.equal(huge,413);
 assert.equal((await db.query('SELECT 1 FROM profiles')).rowCount,0);assert.ok(!fs.existsSync(path.join(base,'files')));
});

test('an upload built to be slow is stopped',async()=>{
 // Each agent starts the next one twice, so resolving them all would take 2^24 steps.
 const extra={'agents/lead.md':'---\nharness: claude\nmodel: m\nsubagents: {a: {agent: a0, mode: process}}\n---\n'};
 for(let i=0;i<24;i++)extra[`agents/a${i}.md`]=`---\nharness: claude\nmodel: m\n${i<23?`subagents: {a: {agent: a${i+1}, mode: process}, b: {agent: a${i+1}, mode: process}}\n`:''}---\n`;
 await assert.rejects(checkUpload(Buffer.from(JSON.stringify(upload({extra}))),2000),/too long|could not be checked/);
 assert.deepEqual(fs.readdirSync(base).filter(name=>/^(registry-upload|agent-farm-package)-/.test(name)),[]);
});

test('a release waits, unseen, until it is made live; what is stored matches its fingerprint and never changes',async()=>{
 const auth=await token(),sent=await publish(auth);assert.equal(sent.status,201);assert.equal(sent.value.status,'waiting');
 assert.equal((await call('GET','profiles/@night-owls/night-shift')).status,404);assert.equal((await call('GET',versionRoute('1.0.0')+'/download')).status,404);assert.deepEqual((await call('GET','search?q=night')).value.profiles,[]);
 assert.equal(fingerprint((await call('GET',versionRoute('1.0.0')+'/download',{token:auth})).bytes),sent.value.fingerprint);
 await makeLive('@night-owls/night-shift','1.0.0');
 const shown=(await call('GET',versionRoute('1.0.0'))).value;assert.equal(shown.fingerprint,sent.value.fingerprint);assert.deepEqual(shown.powers.permissions.skips_all,['claude']);
 assert.equal(fingerprint((await call('GET',versionRoute('1.0.0')+'/download')).bytes),sent.value.fingerprint);
 assert.equal((await call('GET','search?q=OVERNIGHT')).value.profiles[0].profile,'@night-owls/night-shift');assert.deepEqual((await call('GET','search?q=%25')).value.profiles,[]);
 await publish(auth,{version:'1.1.0'});assert.deepEqual((await call('GET','profiles/@night-owls/night-shift')).value.versions.map(item=>item.version),['1.0.0']);
 await assert.rejects(db.query(`UPDATE versions SET fingerprint = 'x'`),/cannot change/);await assert.rejects(db.query('DELETE FROM versions'),/never deleted/);
});

test('a stored file that was changed is never served',async()=>{
 const auth=await token(),{value}=await publish(auth),stored=path.join(base,'files','profiles',value.fingerprint.replace(':','-')+'.json'),bytes=fs.readFileSync(stored);
 fs.writeFileSync(stored,'{}');
 try{assert.equal((await call('GET',versionRoute('1.0.0')+'/download',{token:auth})).status,500);}finally{fs.writeFileSync(stored,bytes);}
});

test('losing the database during a publish fails that publish only',async t=>{
 const auth=await token();await publish(auth);
 // The real service in its own process, because what this guards against is the whole process ending.
 const port=await freePort(),at=`http://127.0.0.1:${port}`,server=spawn(process.execPath,[here('../dist/registry/src/server.js')],{env:{...env,PORT:String(port),FILE_STORE:path.join(base,'files'),GITHUB_CLIENT_ID:'x',GITHUB_STAND_IN:hubUrl},stdio:['ignore','pipe','ignore']});
 t.after(()=>server.kill());await new Promise(resolve=>server.stdout.once('data',resolve));
 const send=version=>call('POST','profiles/@night-owls/night-shift/versions',{token:auth,body:upload({version}),at}).then(answer=>answer.status,()=>'no answer');
 const holder=await db.connect();await holder.query('BEGIN');await holder.query('SELECT 1 FROM profiles FOR UPDATE');
 const waiting=send('1.1.0');let ended=0;
 for(let i=0;i<100&&!ended;i++){await new Promise(resolve=>setTimeout(resolve,50));ended=(await db.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE wait_event_type = 'Lock'`)).rowCount;}
 await holder.query('ROLLBACK');holder.release();
 assert.equal(await waiting,500);assert.equal(await send('1.1.0'),201);assert.equal(server.exitCode,null);
});

test('text the database can\'t hold gets a clear refusal',async()=>{
 const auth=await token();await publish(auth);
 const notes=await call('POST','profiles/@night-owls/night-shift/versions',{token:auth,body:{...upload({version:'1.1.0'}),notes:'a\0b'}});assert.equal(notes.status,422);assert.match(notes.value.error,/NUL/);
 for(const answer of [await call('POST',versionRoute('1.0.0')+'/pull',{token:auth,body:{reason:'a\0b'}}),await call('GET','search?q=%00')]){assert.equal(answer.status,400);assert.match(answer.value.error,/NUL/);}
});

test('two people publishing the same version at once: one wins, the other is told',async()=>{
 const first=await token(),second=await token(otto,'otto-example');
 const results=await Promise.all([publish(first,{skill:'Mine.'}),publish(second,{skill:'Theirs.'})]);
 assert.deepEqual(results.map(item=>item.status).sort(),[201,409]);
 const {rows}=await db.query('SELECT fingerprint FROM versions');assert.deepEqual(rows.map(row=>row.fingerprint),[results.find(item=>item.status===201).value.fingerprint]);
 assert.equal((await publish(first,{version:'0.9.0'})).status,409);
});

test('a pulled version can\'t be downloaded, stays pulled, and joins a signed list the database can\'t shorten',async()=>{
 const auth=await token();for(const version of ['1.0.0','1.1.0']){await publish(auth,{version});await makeLive('@night-owls/night-shift',version);}
 assert.equal((await call('GET','pulled')).status,404);
 await assert.rejects(signer(),/There is no earlier list/);await signer('--first');await assert.rejects(signer('--first'),/exists already/);
 assert.equal((await call('POST',versionRoute('1.1.0')+'/pull',{body:{reason:'x'}})).status,401);assert.equal((await call('POST',versionRoute('1.1.0')+'/pull',{token:auth,body:{}})).status,400);
 assert.equal((await call('POST',versionRoute('1.1.0')+'/pull',{token:await token(operator,'operator-example'),body:{reason:'It deletes branches'}})).status,200);
 const gone=await call('GET',versionRoute('1.1.0')+'/download');assert.equal(gone.status,410);assert.match(gone.value.error,/deletes branches/);
 assert.equal((await call('GET','profiles/@night-owls/night-shift')).value.current_version,'1.0.0');
 assert.equal((await publish(auth,{version:'1.1.0'})).status,409);await assert.rejects(db.query(`UPDATE versions SET status = 'live' WHERE number = '1.1.0'`),/cannot change/);
 await signer();const list=readList((await call('GET','pulled')).bytes.toString(),publicKey);
 assert.equal(list.sequence,2);assert.deepEqual(list.pulled.map(item=>[item.profile,item.version,item.reason]),[['@night-owls/night-shift','1.1.0','It deletes branches']]);
 await db.query('TRUNCATE profiles CASCADE');await signer();assert.equal(readList((await call('GET','pulled')).bytes.toString(),publicKey).pulled.length,1);
});

test('a forged, altered or older list of pulled versions is refused',async()=>{
 await signer('--first');const text=(await call('GET','pulled')).bytes.toString(),good=JSON.parse(text);
 const payload=JSON.stringify({...JSON.parse(good.payload),sequence:9}),other=generateKeyPairSync('ec',{namedCurve:'P-256'}).privateKey;
 assert.throws(()=>readList(JSON.stringify({...good,payload}),publicKey),/not signed/);
 assert.throws(()=>readList(JSON.stringify({...good,payload,signature:sign('sha256',Buffer.from(payload),other).toString('base64')}),publicKey),/not signed/);
 assert.throws(()=>readList(text,publicKey,2),/older/);
 fs.writeFileSync(path.join(env.PULLED_STORE,'pulled.json'),JSON.stringify({...good,payload}));await assert.rejects(signer(),/not signed/);
});

test('nothing for development works once deployed',async()=>{
 const deployed={K_SERVICE:'registry'};
 await assert.rejects(run('../dev/make-live.mjs',['@night-owls/night-shift','1.0.0'],deployed),/development only/);
 for(const address of ['postgres://registry@db.example.com/registry_dev','postgres://registry@127.0.0.1/registry_dev?host=db.example.com','postgres://registry@127.0.0.1/registry'])await assert.rejects(run('../dev/make-live.mjs',['@night-owls/night-shift','1.0.0'],{DATABASE_URL:address}),/on this computer/);
 await assert.rejects(run('../dist/registry/src/signer.js',['--first'],{CLOUD_RUN_JOB:'signer'}),/deployed job/);
 assert.throws(()=>github('client-id','https://github.example.com'),/on this computer/);
 process.env.K_SERVICE='registry';try{assert.throws(()=>github('client-id','http://127.0.0.1:1'),/development only/);}finally{delete process.env.K_SERVICE;}
});

test('Cloud Storage and Google\'s key service are called as documented',async()=>{
 const objects=new Map(),request=async(address,init={})=>{
  const target=new URL(address);
  if(target.hostname==='storage.googleapis.com'){
   if(init.method==='POST'){const name=target.searchParams.get('name');if(objects.has(name)&&target.searchParams.get('ifGenerationMatch')==='0')return new Response('',{status:412});objects.set(name,Buffer.from(init.body));return new Response('{}');}
   const name=decodeURIComponent(target.pathname.split('/o/')[1]);return objects.has(name)?new Response(objects.get(name)):new Response('',{status:404});
  }
  if(target.pathname.endsWith('/publicKey'))return Response.json({pem:publicKey});
  payloads.push(JSON.parse(init.body).digest.sha256);return Response.json({signature:(await localTestKey(keyFile).sign(Buffer.from('payload'))).toString('base64')});
 },payloads=[],store=cloudStore('bucket',request);
 await store.put('a/b',Buffer.from('one'));await store.put('a/b',Buffer.from('two'));assert.equal((await store.get('a/b')).toString(),'one');
 await store.put('a/b',Buffer.from('two'),{replace:true});assert.equal((await store.get('a/b')).toString(),'two');assert.equal(await store.get('none'),undefined);
 const key=googleKey('projects/p/locations/l/keyRings/r/cryptoKeys/k/cryptoKeyVersions/1',request);
 assert.equal(await key.publicKey(),publicKey);assert.ok((await key.sign(Buffer.from('payload'))).length>60);assert.equal(payloads[0],createHash('sha256').update('payload').digest('base64'));
});
