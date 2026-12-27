import {after,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import pg from 'pg';
import {createApp} from '../dist/history/src/app.js';
import {github} from '../dist/registry/src/github.js';
import {localStore} from '../dist/registry/src/store.js';
import {fakeGitHub} from '../../registry/dev/fake-github.mjs';
import {database} from '../dist/registry/src/database.js';
import {startPostgres} from '../../registry/tests/postgres.mjs';

const here=file=>fileURLToPath(new URL(file,import.meta.url)),execute=promisify(execFile);
const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'agent-farm-history-'))),stored=path.join(base,'files');
// Acme: Maya (member), Omar (member), Ada (admin). Globex: Gus (admin). Nobody is in both.
const maya=[101,'maya-example'],omar=[102,'omar-example'],ada=[103,'ada-example'],gus=[104,'gus-example'];
let db,sendingDb,searchDb,postgres,service,hub,hubUrl,url,env;
const admin=(...args)=>execute(process.execPath,[here('../dist/history/src/admin.js'),...args.map(String)],{env});
const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(`http://127.0.0.1:${server.address().port}`)));
const storedFiles=()=>fs.existsSync(stored)?fs.readdirSync(stored,{recursive:true,withFileTypes:true}).filter(item=>item.isFile()).length:0;
const close=()=>{service?.close();service?.closeAllConnections();};
async function serve(more={}){close();service=http.createServer(createApp({db,sendingDb,searchDb,files:localStore(stored),github:github('client-id','',hubUrl),...more}));url=await listen(service);}

before(async()=>{
 const {address,stop}=await startPostgres(base,'history');postgres=stop;env={PATH:process.env.PATH,HOME:base,DATABASE_URL:address};
 await admin('setup');process.env.DATABASE_URL=address;[db,sendingDb,searchDb]=[8,8,3].map(max=>database(max));hub=fakeGitHub();hubUrl=await listen(hub.server);
});
after(async()=>{close();hub?.server.close();await db?.end();await sendingDb?.end();await searchDb?.end();postgres?.();fs.rmSync(base,{recursive:true,force:true});});
beforeEach(async()=>{
 await db.query('TRUNCATE people, organizations CASCADE');await db.query(`INSERT INTO organizations (key, name) VALUES ('acme', 'Acme Shop'), ('globex', 'Globex')`);fs.rmSync(stored,{recursive:true,force:true});hub.state.answer=undefined;
 for(const args of [['add-member','acme',...maya],['add-member','acme',...omar],['add-admin','acme',...ada],['add-admin','globex',...gus]])await admin(...args);
 await serve();
});

async function call(method,route,{token,body,headers={}}={}){
 const answer=await fetch(`${url}/v1/${route}`,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...headers},body:body===undefined||Buffer.isBuffer(body)?body:JSON.stringify(body)});
 const bytes=Buffer.from(await answer.arrayBuffer());return {status:answer.status,headers:answer.headers,bytes,value:answer.headers.get('content-type')==='application/json'?JSON.parse(bytes):undefined};
}
async function signIn([id,login],two_factor_authentication=true){hub.state.person={id,login,name:null,two_factor_authentication};return call('POST','sign-in/token',{body:{device_code:'device-1'}});}
const as=async who=>{const {token}=(await signIn(who)).value;assert.ok(token);return (method,route,body,headers)=>call(method,route,{token,body,headers});};
/** A request whose body arrives in two parts, the second when `finish` is called. */
async function slowly(who,method,route,body,headers={}){
 const {token}=who?(await signIn(who)).value:{},bytes=Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));
 const request=http.request(`${url}/v1/${route}`,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),'content-length':bytes.length,...headers}});
 const done=new Promise(resolve=>{request.on('error',()=>resolve({status:0}));request.on('response',async response=>{let text='';try{for await(const part of response)text+=part;}catch{/* closed early */}resolve({status:response.statusCode,text});});});
 request.write(bytes.subarray(0,1));await new Promise(resolve=>setTimeout(resolve,100));
 return {done,finish(){request.end(bytes.subarray(1));return done;}};
}
const within=(promise,milliseconds)=>Promise.race([promise,new Promise(resolve=>setTimeout(()=>resolve({status:'no answer'}),milliseconds))]);
const at='2026-11-12T10:00:00.000Z',facts=(more={})=>({name:'Pay button charges twice',computer:'maya-laptop',agent:'claude',model:'example-model',started_at:at,ended_at:null,...more});
const say=(...texts)=>texts.map((text,index)=>({role:index%2?'assistant':'user',at,text}));
const S='organizations/acme/sessions/pay';
/** A made-up Session with an orchestrator, a worker, a file and telemetry. */
async function send(ask,session=S,word='charged twice'){
 const steps=[
  await ask('PUT',session,facts()),
  await ask('PUT',`${session}/conversations/lead`,{kind:'orchestrator',name:'Lead',agent:'claude',started_at:at}),
  await ask('PUT',`${session}/conversations/fixer`,{kind:'worker',name:'Fixer',agent:'codex',started_at:at}),
  await ask('POST',`${session}/conversations/lead/messages`,{from:0,messages:say('Checkout sometimes takes the money two times.',`Found it. That is how someone gets ${word}. See checkout/pay.test.ts.`)}),
  await ask('POST',`${session}/conversations/fixer/messages`,{from:0,messages:say('Add a key for each cart.')}),
  await ask('POST',`${session}/records/telemetry.run-1.logs.jsonl?offset=0`,Buffer.from('{"a":1}\n')),
  await ask('PUT',`${session}/files`,Buffer.from('# Why\nPeople double-clicked Pay.\n'),{'file-name':'notes/what-happened.md'}),
 ];
 for(const step of steps)assert.equal(step.status,200,JSON.stringify(step.value));
}
const search=async(ask,q,more={},organization='acme')=>(await ask('POST',`organizations/${organization}/search`,{q,...more})).value;

test('one Session from sending it to finding, reading and deleting it',async()=>{
 const mine=await as(maya),his=await as(omar);await send(mine);
 const {results:[result],next}=await search(his,'charge twice');assert.equal(next,null);
 assert.equal(result.session.id,'pay');assert.equal(result.session.owner.login,'maya-example');
 const match=result.matches.find(item=>item.kind==='message');assert.deepEqual([match.conversation,match.number,match.role,match.at],['lead',1,'assistant',at]);
 assert.deepEqual(match.marks.map(([start,end])=>match.snippet.slice(start,end)),['charged','twice']);
 const read=await his('GET',`${S}/conversations/lead/messages?from=${match.number}&limit=1`);assert.match(read.value.messages[0].text,/^Found it\. .*checkout\/pay\.test\.ts\.$/);
 const {value}=await his('GET',S);
 assert.deepEqual(value.conversations.map(item=>[item.id,item.kind,item.first,item.next]),[['fixer','worker',0,1],['lead','orchestrator',0,2]]);
 assert.deepEqual(value.records,[{stream:'telemetry.run-1.logs.jsonl',first:0,next:8}]);assert.equal(value.files[0].path,'notes/what-happened.md');
 assert.equal((await his('GET',`${S}/files/${value.files[0].id}`)).bytes.toString(),'# Why\nPeople double-clicked Pay.\n');
 assert.equal((await his('GET','organizations/acme/sessions')).value.sessions.length,1);
 assert.ok(storedFiles()>0);
 assert.equal((await his('DELETE',S)).status,403);assert.equal((await mine('DELETE',S)).status,200);
 assert.equal(storedFiles(),0);assert.deepEqual((await search(his,'charge twice')).results,[]);assert.equal((await his('GET',S)).status,404);
 for(const table of ['sessions','conversations','messages','files','records'])assert.equal((await db.query(`SELECT 1 FROM ${table}`)).rowCount,0,table);
 // The computer is still sending: nothing comes back until the person asks for it.
 assert.equal((await mine('PUT',S,facts())).status,410);assert.equal((await mine('POST',`${S}/conversations/lead/messages`,{from:2,messages:[]})).status,410);
 await his('PUT',S,facts());assert.equal((await db.query('SELECT 1 FROM sessions')).rowCount,0);
 assert.equal((await mine('PUT',S,facts({again:true}))).status,200);assert.equal((await mine('PUT',S,facts())).status,200);
 assert.equal((await (await as(ada))('DELETE',S)).status,200,'an admin of the organization can delete it');
});

test('another organization can not see, find, count, change or guess a Session',async()=>{
 const mine=await as(maya),other=await as(gus);await send(mine);
 const file=(await mine('GET',S)).value.files[0].id;
 const requests=[
  ['GET','sessions'],['POST','search',{q:'charged twice'}],['GET','sessions/pay'],['PUT','sessions/pay',facts()],['DELETE','sessions/pay'],
  ['PUT','sessions/pay/conversations/lead',{kind:'worker',name:'x',agent:'x',started_at:at}],['POST','sessions/pay/conversations/lead/messages',{from:2,messages:say('x')}],['GET','sessions/pay/conversations/lead/messages'],
  ['POST','sessions/pay/records/telemetry.run-1.logs.jsonl?offset=8',Buffer.from('x')],['GET','sessions/pay/records/telemetry.run-1.logs.jsonl'],
  ['PUT','sessions/pay/files',Buffer.from('x'),{'file-name':'x'}],['GET',`sessions/pay/files/${file}`],
 ];
 for(const [method,route,...rest] of requests){
  const real=await other(method,`organizations/acme/${route}`,...rest),none=await other(method,`organizations/nowhere/${route}`,...rest);
  assert.equal(real.status,404,`${method} ${route}`);assert.equal(real.value.error.replace('acme','nowhere'),none.value.error,`${method} ${route}`);
  assert.equal((await call(method,`organizations/acme/${route}`,{body:rest[0],headers:rest[1]})).status,401,`${method} ${route} without signing in`);
 }
 // A message, a file and a Session name.
 for(const words of ['found','double-clicked','button'])assert.deepEqual([(await search(mine,words)).results.length,(await search(other,words,{},'globex')).results.length],[1,0],words);
 assert.deepEqual((await search(other,'charged twice',{session:'pay'},'globex')).results,[]);
 assert.deepEqual((await other('GET','organizations/globex/sessions')).value,{sessions:[],next:null});
 assert.equal((await other('GET',`organizations/globex/sessions/pay/files/${file}`)).status,404);
 // The same ids and the same words, in the other organization: each sees only its own, and deleting one leaves the other.
 const theirs='organizations/globex/sessions/pay';await send(other,theirs,'charged thrice');
 assert.equal((await other('GET',`${theirs}/files/${file}`)).status,404,'a file id from another organization opens nothing');
 assert.deepEqual((await search(other,'twice',{},'globex')).results.flatMap(item=>item.matches).map(item=>item.kind),['name']);
 assert.deepEqual((await search(mine,'thrice')).results,[]);assert.equal((await search(mine,'double')).results.length,1);
 await other('DELETE',theirs);assert.equal((await search(mine,'charged twice')).results.length,1);assert.equal((await mine('GET',`${S}/files/${file}`)).status,200);
});

test('only members with two-factor on sign in; removing a member and ending sign-ins work at once',async()=>{
 assert.equal((await signIn([999,'stranger-example'])).status,403);assert.equal((await signIn(maya,false)).status,403);
 hub.state.answer={error:'authorization_pending'};assert.equal((await signIn(maya)).status,202);hub.state.answer=undefined;
 const mine=await as(maya),his=await as(omar),phone=await as(omar);await send(his);
 assert.deepEqual((await mine('GET','me')).value.organizations,[{key:'acme',name:'Acme Shop',admin:false}]);
 assert.ok(!JSON.stringify((await db.query('SELECT * FROM sign_ins')).rows).includes('afh_'));
 assert.equal((await mine('PUT',S,facts())).status,403,'a member reads, but adds nothing to someone else\'s Session');
 assert.equal((await mine('POST',`${S}/conversations/lead/messages`,{from:2,messages:say('x')})).status,403);
 await admin('end-sign-ins',omar[0]);
 for(const device of [his,phone])assert.equal((await device('GET',S)).status,401);assert.equal((await mine('GET',S)).status,200);
 const back=await as(omar);assert.equal((await back('GET',S)).status,200);
 await admin('remove-member','acme',omar[0]);
 for(const [method,route] of [['GET',S],['DELETE',S],['GET','organizations/acme/sessions'],['PUT',S]])assert.equal((await back(method,route,method==='PUT'?facts():undefined)).status,404);
 assert.equal((await signIn(omar)).status,403);assert.equal((await mine('GET',S)).status,200,'the organization keeps the Session');
 // A sign-in is extended by use, ends without it, and ends on signing out.
 const days=async()=>Math.round(((await db.query('SELECT s.expires_at FROM sign_ins s JOIN accounts a ON a.person = s.person WHERE a.id = $1',[maya[0]])).rows[0].expires_at-Date.now())/86_400_000);
 await db.query(`UPDATE sign_ins SET expires_at = now() + interval '2 days'`);await mine('GET','me');assert.equal(await days(),30);
 await db.query(`UPDATE sign_ins SET expires_at = now() - interval '1 second'`);assert.equal((await mine('GET','me')).status,401);
 // However much it is used, it ends 90 days after it began.
 await db.query(`UPDATE sign_ins SET expires_at = now() + interval '1 day', started_at = now() - interval '75 days'`);await mine('GET','me');assert.equal(await days(),15);await mine('GET','me');assert.equal(await days(),15);
 const again=await as(maya);await again('POST','sign-out');assert.equal((await again('GET','me')).status,401);
});

test('a person and an organization keep their ids whatever they are called',async()=>{
 const run=async(...args)=>(await admin(...args)).stdout.trim(),key=await run('add-organization','Lighthouse & Co'),keeper=[105,'keeper-example'];assert.match(key,/^[a-z][a-z0-9-]{0,63}$/);
 await run('add-member',key,...keeper);await run('add-admin','acme',...keeper);const mine=await as(keeper),session=`organizations/${key}/sessions/pay`;await send(mine,session);
 const {id,...me}=(await mine('GET','me')).value;assert.match(id,/^[0-9a-f-]{36}$/);
 assert.deepEqual(me,{login:'keeper-example',name:null,organizations:[{key:'acme',name:'Acme Shop',admin:true},{key,name:'Lighthouse & Co',admin:false}]});
 // A new display name, and a login renamed at GitHub.
 await run('rename-organization',key,'Harbour');const renamed=await as([105,'renamed-example']);
 assert.deepEqual((await renamed('GET','me')).value,{id,login:'renamed-example',name:null,organizations:[{key:'acme',name:'Acme Shop',admin:true},{key,name:'Harbour',admin:false}]});
 const owner={id,login:'renamed-example',name:null};
 for(const shown of [(await renamed('GET',session)).value,(await renamed('GET',`organizations/${key}/sessions`)).value.sessions[0],(await search(renamed,'charged twice',{},key)).results[0].session])assert.deepEqual(shown.owner,owner);
 assert.equal((await renamed('PUT',session,facts())).status,200,'still theirs');
 // Someone else who takes the old login is someone else.
 assert.equal((await signIn([106,'keeper-example'])).status,403);
 const {organizations,people}=JSON.parse(await run('list'));assert.deepEqual(organizations.map(item=>item.name),['Acme Shop','Globex','Harbour']);
 assert.deepEqual(people.find(item=>item.id===id),{...owner,github_id:'105',organizations:[{key:'acme',admin:true},{key,admin:false}].sort((a,b)=>a.key<b.key?-1:1)});
 for(const args of [['add-member','nowhere',...keeper],['rename-organization','nowhere','X'],['rename-organization',key,' '],['add-organization',''],['remove-member','globex',105]])await assert.rejects(admin(...args),args.join(' '));
});

test('when memberships can not be read the answer is 503, never a no, and sending goes on afterwards',async()=>{
 const mine=await as(maya);await send(mine);const lead=`${S}/conversations/lead/messages`,late={from:2,messages:say('Late.')},slow=await slowly(maya,'POST',lead,late),log=console.error;console.error=()=>{};
 await db.query('ALTER TABLE members RENAME TO away');
 try{
  const refused=[await signIn(maya),await signIn([999,'stranger-example'])];assert.equal(refused.pop().status,403,'nobody the service knows');
  for(const [method,route,body] of [['GET','me'],['GET',S],['PUT',S,facts()],['POST',lead,late],['DELETE',S],['POST','organizations/acme/search',{q:'x'}],['GET','organizations/nowhere/sessions']])refused.push(await mine(method,route,body));
  for(const answer of refused){assert.equal(answer.status,503);assert.ok(Number(answer.headers.get('retry-after'))>0);}
  assert.equal((await slow.finish()).status,503,'also when only the check after the body fails');
 }finally{await db.query('ALTER TABLE away RENAME TO members');console.error=log;}
 assert.equal((await mine('GET',lead)).value.next,2);assert.deepEqual((await mine('POST',lead,late)).value,{next:3});
});

test('sign-ins, refusals, deletions and member changes are logged, by ids only',async()=>{
 const lines=[],log=console.log;console.log=line=>lines.push(line);
 try{await signIn([999,'stranger-example']);await signIn(maya,false);hub.state.answer={error:'access_denied'};await signIn(maya);hub.state.answer=undefined;const mine=await as(maya);await send(mine);await (await as(ada))('DELETE',S);}finally{console.log=log;}
 const ids=Object.fromEntries((await db.query('SELECT login, id FROM people')).rows.map(({login,id})=>[login.split('-')[0],id]));
 assert.deepEqual(lines.map(line=>JSON.parse(line)),[{event:'sign-in refused',reason:'not a member',github_id:'999'},{event:'sign-in refused',reason:'two-factor is off',person:ids.maya},{event:'sign-in refused',reason:'by GitHub'},{event:'signed in',person:ids.maya},{event:'signed in',person:ids.ada},{event:'Session deleted',organization:'acme',session:'pay',owner:ids.maya,person:ids.ada}]);
 const changes=[];for(const args of [['add-admin','acme',...omar],['remove-member','acme',omar[0]],['end-sign-ins',ada[0]]])changes.push(JSON.parse((await admin(...args)).stderr));
 assert.deepEqual(changes,[{event:'member set',organization:'acme',person:ids.omar,admin:true},{event:'member removed',organization:'acme',person:ids.omar},{event:'sign-ins ended',person:ids.ada}]);
});

test('sending again, after a break or from two places makes no duplicates and no gaps',async()=>{
 const mine=await as(maya);await send(mine);await send(mine);
 const lead=`${S}/conversations/lead/messages`,records=`${S}/records/telemetry.run-1.logs.jsonl`;
 assert.equal((await mine('GET',lead)).value.messages.length,2);
 const gap=await mine('POST',lead,{from:5,messages:say('x')});assert.deepEqual([gap.status,gap.value.next],[409,2]);
 assert.deepEqual((await mine('POST',lead,{from:1,messages:say('changed','Third.')})).value,{next:3});
 const {value}=await mine('GET',lead);assert.match(value.messages[1].text,/^Found it/);assert.equal(value.messages[2].text,'Third.');
 // What is new: nothing, then something.
 assert.deepEqual((await mine('GET',`${lead}?from=3`)).value,{messages:[],first:0,next:3});
 await Promise.all(Array.from({length:8},()=>mine('POST',lead,{from:3,messages:say('Fourth.','Fifth.')})));
 assert.deepEqual((await mine('GET',`${lead}?from=3`)).value.messages.map(item=>[item.number,item.text]),[[3,'Fourth.'],[4,'Fifth.']]);
 assert.equal((await mine('POST',`${records}?offset=20`,Buffer.from('x'))).value.next,8);
 assert.equal((await mine('POST',`${records}?offset=4`,gzipSync(':1}\n{"b":2}\n'),{'content-encoding':'gzip'})).status,200);
 let offset=0,all='';for(;;){const piece=await mine('GET',`${records}?offset=${offset}`);if(!piece.bytes.length)break;all+=piece.bytes;offset=Number(piece.headers.get('next-offset'));}
 assert.equal(all,'{"a":1}\n{"b":2}\n');assert.equal((await mine('GET',`${records}?offset=2`)).bytes.toString(),'a":1}\n','a reader can start inside a piece');
 // A file replaces its older copy, in search too.
 const send2=text=>mine('PUT',`${S}/files`,Buffer.from(text),{'file-name':encodeURIComponent('notes/what-happened.md')});
 const first=(await send2('An umbrella.')).value.id;assert.equal((await send2('A parasol.')).value.id,first);
 assert.equal((await mine('GET',S)).value.files.length,1);assert.equal((await search(mine,'umbrella')).results.length,0);assert.equal((await search(mine,'parasol')).results[0].matches[0].path,'notes/what-happened.md');
 // Saving began partway through.
 await mine('PUT',`${S}/conversations/late`,{kind:'worker',name:'Late',agent:'claude',started_at:at});
 await mine('POST',`${S}/conversations/late/messages`,{from:40,messages:say('Later.')});
 assert.deepEqual((await mine('GET',`${S}/conversations/late/messages`)).value,{messages:[{number:40,role:'user',at,text:'Later.'}],first:40,next:41});
});

test('search finds words, phrases, file names and Session names, page by page',async()=>{
 const mine=await as(maya);await send(mine);
 const kinds=async q=>(await search(mine,q)).results.flatMap(item=>item.matches.map(match=>match.kind));
 assert.deepEqual(await kinds('pay.test.ts'),['message']);assert.deepEqual(await kinds('what-happened.md'),['file']);assert.deepEqual(await kinds('"twice charged"'),[]);
 assert.deepEqual(await kinds('"pay button"'),['name']);assert.deepEqual(await kinds('cart -key'),[]);assert.deepEqual(await kinds('cart'),['message']);
 for(const odd of ['"','-','\'','&|!()','the','\0','<b>'])assert.equal((await mine('POST','organizations/acme/search',{q:odd})).status,200,odd);
 // The snippet is the original text, though it was matched as plain words.
 await mine('POST',`${S}/conversations/lead/messages`,{from:2,messages:say(`${'Before it. '.repeat(200)}Run <b>walrus-cli</b> --all & wait 🦭 in src/walrus_cli.ts.${' After it.'.repeat(200)}`)});
 const [match]=(await search(mine,'walrus_cli')).results[0].matches;assert.match(match.snippet,/walrus-cli<\/b> --all & wait 🦭 in src\/walrus_cli\.ts\./);assert.ok(match.snippet.length<400);
 assert.ok(match.marks.length>=2&&match.marks.every(([start,end])=>/^(walrus|cli)$/.test(match.snippet.slice(start,end))));
 for(let day=1;day<=5;day++)await mine('PUT',`organizations/acme/sessions/day-${day}`,facts({name:'Lighthouse',started_at:`2026-10-0${day<4?day:3}T10:00:00Z`}));
 for(const page of [async before=>{const {results,next}=await search(mine,'lighthouse',{limit:2,before});return [results.map(item=>item.session.id),next];},async before=>{const {value}=await mine('GET',`organizations/acme/sessions?limit=2${before?`&before=${encodeURIComponent(before)}`:''}`);return [value.sessions.map(item=>item.id),value.next];}]){
  const seen=[];let before=null;do{const [ids,next]=await page(before);seen.push(...ids);before=next;}while(before);
  assert.deepEqual(seen.filter(id=>id!=='pay'),['day-5','day-4','day-3','day-2','day-1']);
 }
});

test('a match anywhere in a long text is shown, and searches wait only for each other',async()=>{
 const mine=await as(maya),lead=`${S}/conversations/lead/messages`,filler=Array.from({length:9000},(_,index)=>index.toString(36).padStart(4,'z')).join(' ');await send(mine);
 // The word at the end, words far apart, a longer word many times before the one asked for, a word whose letters change, and two matching bytes to a letter.
 const texts=[`${filler} Then the lighthouse failed.`,`${filler} pelican ${filler} heron`,`${'walruses concatenate '.repeat(2000)} one cat sat`,`${filler} the fire was dying`,`${'é漢 '.repeat(20_000)} umbrella`,`${'payment not failed '.repeat(120)} then payment failed`];
 assert.equal((await mine('POST',lead,{from:2,messages:say(...texts)})).status,200);
 for(const [q,number,shown] of [['"lighthouse failed"',2,/^(lighthouse|failed)$/],['pelican heron',3,/^(pelican|heron)$/],['pelican or heron',3,/^(pelican|heron)$/],['cat',4,/^cat$/],['dying',5,/^dying$/],['umbrella',6,/^umbrella$/],['"payment failed"',7,/^(payment|failed)$/]]){
  const [match]=(await search(mine,q)).results[0].matches;assert.equal(match.number,number,q);assert.ok(match.marks.length>0&&match.snippet.length<400,q);for(const [start,end] of match.marks)assert.match(match.snippet.slice(start,end),shown,q);
  assert.ok(texts[number-2].includes(match.snippet.trim()),'the original text');
 }
 // Every search connection is taken.
 const taken=await Promise.all([1,2,3].map(()=>searchDb.connect())),waiting=Array.from({length:12},()=>search(mine,'cat'));
 try{for(const [method,route,body] of [['GET','me'],['GET','organizations/acme/sessions'],['PUT',S,facts()]])assert.equal((await within(mine(method,route,body),2000)).status,200,route);}
 finally{for(const client of taken)client.release();}
 assert.ok((await Promise.all(waiting)).every(({results})=>results.length===1));
});

test('sizes and rates are limited, and bad input is refused',async()=>{
 const mine=await as(maya),his=await as(omar);await send(mine);
 const status=async(...args)=>(await mine(...args)).status,lead=`${S}/conversations/lead/messages`;
 assert.equal(await status('POST',lead,{from:2,messages:say('x'.repeat(100_001))}),400);assert.equal(await status('POST',lead,{from:2,messages:Array(501).fill(say('x')[0])}),400);
 // The most distinct words a message can hold still fit the search index, and odd characters are replaced.
 const dense=Array.from({length:40_000},(_,index)=>index.toString(36)).join(' ').slice(0,100_000);
 assert.equal(await status('POST',lead,{from:2,messages:say(dense,'漢字'.repeat(50_000),'nul \0 and half \ud83d.')}),200);
 assert.equal((await mine('GET',`${lead}?from=4`)).value.messages[0].text,'nul \uFFFD and half \uFFFD.');
 assert.equal(await status('POST',lead,{from:5,messages:say(...Array(12).fill('y'.repeat(100_000)))}),200);
 assert.equal((await mine('GET',`${lead}?from=5&limit=200`)).value.messages.length,10,'an answer stops at about a million characters');
 assert.equal(await status('POST',lead,{from:17,messages:say(...Array(90).fill('y'.repeat(100_000)))}),413);
 for(const name of ['','../x','/x','a//b','a\\b','a\nb','x'.repeat(501)])assert.equal(await status('PUT',`${S}/files`,Buffer.from('x'),{'file-name':encodeURIComponent(name)}),400,name);
 assert.equal(await status('PUT',`${S}/files`,randomBytes(1000),{'file-name':'picture.png'}),200);
 const piece=`${S}/records/big?offset=0`;
 assert.equal(await status('POST',piece,gzipSync(Buffer.alloc(9*1024*1024)),{'content-encoding':'gzip'}),413,'a small upload that unpacks to a large one');
 assert.equal(await status('POST',piece,Buffer.from('not gzip'),{'content-encoding':'gzip'}),400);
 for(const body of [{},facts({name:''}),facts({started_at:'yesterday'}),facts({computer:7}),[]])assert.equal(await status('PUT','organizations/acme/sessions/bad',body),400);
 for(const route of ['organizations/acme/sessions/..%2f..','organizations/ACME/sessions','nothing',`${S}/files/1`])assert.equal(await status('GET',route),404,route);
 const zeros=gzipSync(Buffer.alloc(25*1024*1024));let last;for(let index=0;index<11;index++)last=await mine('PUT',`${S}/files`,zeros,{'content-encoding':'gzip','file-name':'zeros'});
 assert.equal(last.status,429);assert.ok(Number(last.headers.get('retry-after'))>0);
 const answers=[];for(let index=0;index<601;index++)answers.push((await his('GET','me')).status);assert.deepEqual([answers[0],answers.at(-1)],[200,429]);
 assert.equal((await (await as(ada))('GET','me')).status,200,'one person\'s limit is not another\'s');
});

test('a failure tells the log nothing private and leaves nothing half done',async()=>{
 const mine=await as(maya);await send(mine);const lines=[],log=console.error;console.error=(...parts)=>lines.push(parts.join(' '));
 try{
  await db.query(`ALTER TABLE messages ADD CONSTRAINT no_walrus CHECK (text NOT LIKE '%walrus%')`);
  assert.equal((await mine('POST',`${S}/conversations/lead/messages`,{from:2,messages:say('a private walrus')})).status,500);
  await db.query('ALTER TABLE messages DROP CONSTRAINT no_walrus');
  assert.equal((await mine('GET',`${S}/conversations/lead/messages`)).value.next,2);
  fs.chmodSync(stored,0o500);const [folder]=fs.readdirSync(stored);fs.chmodSync(path.join(stored,folder),0o500);
  assert.equal((await mine('DELETE',S)).status,500);assert.equal((await mine('GET',S)).status,200,'a Session whose files are still there is still listed');
  fs.chmodSync(stored,0o700);fs.chmodSync(path.join(stored,folder),0o700);assert.equal((await mine('DELETE',S)).status,200);assert.equal(storedFiles(),0);
 }finally{console.error=log;}
 assert.equal(lines.length,2);assert.match(lines[0],/23514[\s\S]*at /);assert.doesNotMatch(lines.join('\n'),/walrus|afh_|happened|charged/);
});

test('access is checked when the body has arrived',async()=>{
 const mine=await as(maya);await send(mine);const lead=`${S}/conversations/lead/messages`;
 for(const [end,status] of [[()=>admin('remove-member','acme',omar[0]),404],[()=>admin('end-sign-ins',omar[0]),401]]){
  await admin('add-member','acme',...omar);const asked=await slowly(omar,'POST','organizations/acme/search',{q:'charged twice'});await end();
  const answer=await asked.finish();assert.equal(answer.status,status);assert.doesNotMatch(answer.text,/charged/);
 }
 const opened=await Promise.all([[lead,'POST',{from:2,messages:say('Late.')}],[`${S}/records/telemetry.run-1.logs.jsonl?offset=8`,'POST',Buffer.from('late')],[`${S}/files`,'PUT',Buffer.from('late'),{'file-name':'late'}],['organizations/acme/sessions/late','PUT',facts()]].map(([route,method,...rest])=>slowly(maya,method,route,...rest)));
 await admin('remove-member','acme',maya[0]);for(const item of opened)assert.equal((await item.finish()).status,404);
 const {value}=await (await as(ada))('GET',S);assert.equal(value.conversations.find(item=>item.id==='lead').next,2);assert.equal(value.records[0].next,8);assert.equal(value.files.length,1);
 assert.equal((await db.query('SELECT 1 FROM sessions')).rowCount,1);
});

test('setup makes a role that can do what the service does, and no more',async()=>{
 await db.query('CREATE DATABASE smaller_dev');const at=name=>{const url=new URL(env.DATABASE_URL);url.pathname='/smaller_dev';if(name)url.username=name;return url.href;},run=(...args)=>execute(process.execPath,[here('../dist/history/src/admin.js'),...args],{env:{...env,DATABASE_URL:at()}});
 const name='shop-history@example';await run('setup',name);const key=(await run('add-organization','Acme Shop')).stdout.trim();await run('add-admin',key,...maya.map(String));
 const small=new pg.Pool({connectionString:at(encodeURIComponent(name)),max:4});
 try{
  await serve({db:small,sendingDb:small,searchDb:small});const mine=await as(maya),session=`organizations/${key}/sessions/pay`;await send(mine,session);await send(mine,session);
  assert.equal((await search(mine,'charged twice',{},key)).results.length,1);
  for(const [method,route,body] of [['GET','me'],['GET',session],['GET',`organizations/${key}/sessions`],['GET',`${session}/conversations/lead/messages`],['PUT',`${session}/files`,Buffer.from('new')],['DELETE',session],['PUT',session,facts({again:true})],['POST','sign-out']])assert.equal((await mine(method,route,body,method==='PUT'&&route.endsWith('files')?{'file-name':'a'}:undefined)).status,200,`${method} ${route}`);
  for(const text of ['INSERT INTO members SELECT key, id, true FROM organizations, people',`INSERT INTO organizations (name) VALUES ('x')`,'UPDATE accounts SET person = person','UPDATE people SET id = id','DELETE FROM people','DROP TABLE messages','CREATE ROLE other'])await assert.rejects(small.query(text),/permission denied|must be owner/,text);
 }finally{await small.end();await serve();}
 // Nothing is left of a setup that fails.
 await assert.rejects(run('setup'),/already exists/);
});

test('a database that is slow or silent gets an answer of 503, and what waited gives its place back',async()=>{
 const mine=await as(maya);await send(mine);const log=console.error;console.error=()=>{};
 // A database that takes connections and says nothing.
 const silent=net.createServer(socket=>socket.on('error',()=>{})),port=await new Promise(resolve=>silent.listen(0,'127.0.0.1',()=>resolve(silent.address().port))),address=process.env.DATABASE_URL;
 process.env.DATABASE_URL=`postgres://history@127.0.0.1:${port}/x`;const dead=database(1);process.env.DATABASE_URL=address;assert.deepEqual([dead.options.connectionTimeoutMillis,dead.options.statement_timeout,dead.options.query_timeout,dead.options.keepAlive],[10_000,15_000,20_000,true]);
 const quick=new pg.Pool({connectionString:address,max:1,connectionTimeoutMillis:200,statement_timeout:300}),holder=await db.connect();
 try{
  dead.options.connectionTimeoutMillis=200;const none=http.createServer(createApp({db:dead,sendingDb:dead,searchDb:dead,files:localStore(stored),github:github('client-id','',hubUrl)})),at=await listen(none);
  const answer=await fetch(`${at}/v1/me`,{headers:{authorization:'Bearer x'}});assert.equal(answer.status,503);assert.ok(Number(answer.headers.get('retry-after'))>0);none.close();none.closeAllConnections();
  await holder.query('BEGIN');await holder.query('SELECT 1 FROM sessions FOR UPDATE');await serve({sendingDb:quick});
  assert.deepEqual((await Promise.all([mine('PUT',S,facts()),mine('PUT',S,facts())])).map(item=>item.status),[503,503]);
  await holder.query('ROLLBACK');assert.equal((await mine('PUT',S,facts())).status,200);
 }finally{console.error=log;holder.release();silent.close();await quick.end();}
});

test('a body has a time limit, signed in or not',async()=>{
 await serve({limits:{bodyTime:300}});
 for(const [who,route] of [[maya,'organizations/acme/search'],[undefined,'sign-in/token']]){const asked=await slowly(who,'POST',route,{q:'x'});assert.equal((await within(asked.done,3000)).status,408,route);}
 assert.equal((await search(await as(maya),'x')).results.length,0);
});

test('only the owner of a deleted Session can save it again',async()=>{
 const mine=await as(maya),his=await as(omar),admins=await as(ada);await send(mine);await admins('DELETE',S);
 for(const ask of [his,admins])assert.equal((await ask('PUT',S,facts({again:true}))).status,410);
 assert.equal((await mine('PUT',S,facts())).status,410);assert.equal((await mine('PUT',S,facts({again:true}))).status,200);
 assert.equal((await his('GET',S)).value.owner.login,'maya-example');assert.equal((await mine('DELETE',S)).status,200);
});

test('one copy of the service holds a limited amount of body data',async()=>{
 await serve({limits:{held:10*1024*1024}});const mine=await as(maya),big=Buffer.alloc(8*1024*1024),records=`${S}/records/big?offset=0`;await send(mine);
 const first=await slowly(maya,'POST',records,big);
 const refused=await slowly(omar,'POST','organizations/acme/sessions/pay/records/other?offset=0',big);
 assert.equal((await within(refused.done,3000)).status,503,'refused before its body arrives');
 const zipped=await mine('PUT',`${S}/files`,gzipSync('small'),{'content-encoding':'gzip','file-name':'small'});assert.equal(zipped.status,503,'a gzipped body counts as the most it may unpack to');assert.ok(Number(zipped.headers.get('retry-after'))>0);
 assert.equal((await search(mine,'charged twice')).results.length,1);
 assert.equal((await first.finish()).status,200);
 for(let index=0;index<3;index++)assert.equal((await mine('POST',records,big)).status,200,'the room is given back');
});

test('while the file store hangs, everything that does not need it answers',async()=>{
 const mine=await as(maya);await send(mine);const local=localStore(stored);let release;const stalled=new Promise(resolve=>{release=resolve;});
 await serve({files:{...local,put:async(...args)=>{await stalled;return local.put(...args);}}});
 const uploads=Array.from({length:15},(_,index)=>mine('PUT',`${S}/files`,Buffer.from('x'),{'file-name':`file-${index}`}));await new Promise(resolve=>setTimeout(resolve,300));
 try{assert.equal((await within(as(gus).then(other=>other('GET','me')),2000)).status,200);}
 finally{release();await Promise.all(uploads);}
 assert.equal((await mine('GET',S)).value.files.length,16);
});

test('a file is stored again after its replacement failed halfway',async()=>{
 const mine=await as(maya);await send(mine);const local=localStore(stored),original='# Why\nPeople double-clicked Pay.\n',name={'file-name':'notes/what-happened.md'},log=console.error;
 await serve({files:{...local,put:async(...args)=>{await local.put(...args);throw new Error('Lost');}}});console.error=()=>{};
 try{assert.equal((await mine('PUT',`${S}/files`,Buffer.from('A replacement.'),name)).status,500);}finally{console.error=log;}
 await serve();const {id}=(await mine('PUT',`${S}/files`,Buffer.from(original),name)).value;
 assert.equal((await mine('GET',`${S}/files/${id}`)).bytes.toString(),original);
});
