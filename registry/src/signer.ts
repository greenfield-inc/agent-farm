import {database,setting} from './database.js';
import {openKey} from './keys.js';
import {listFile,readList,type PulledList,type PulledVersion,type SignedList} from '../../src/profile-pulled.js';
import {openStore} from './store.js';

/** Signs the list of pulled versions. It runs apart from the public service, under an identity that alone may use the
 *  key and write the list's store. What it signed before stays on the list whatever the database says now, so someone
 *  who breaks into the service or its database can't take a version off it. */
const db=database(),store=openStore(setting('PULLED_STORE')),key=openKey(setting('SIGNING_KEY')),publicKey=await key.publicKey();
const earlier=await store.get(listFile),first=process.argv.includes('--first');
if(!earlier&&!first)throw new Error('There is no earlier list. Pass --first only when none was ever signed.');
if(earlier&&first)throw new Error('A list exists already; run without --first.');
const last=earlier?readList(earlier.toString(),publicKey):undefined;

const {rows}=await db.query(`SELECT '@' || p.publisher || '/' || p.name AS profile, v.number AS version, v.fingerprint, v.pull_reason AS reason, v.pulled_at
 FROM versions v JOIN profiles p ON p.id = v.profile WHERE v.status = 'pulled' AND v.live_at IS NOT NULL ORDER BY v.pulled_at, 1, 2`);
await db.end();
const id=(item:PulledVersion)=>`${item.profile}@${item.version}`,pulled=[...last?.pulled??[]],known=new Set(pulled.map(id));
for(const row of rows as Array<Omit<PulledVersion,'pulled_at'>&{pulled_at:Date}>){const item={...row,pulled_at:row.pulled_at.toISOString()};if(!known.has(id(item)))pulled.push(item);}

const list:PulledList={type:'agent-farm-pulled-versions',sequence:(last?.sequence??0)+1,issued_at:new Date().toISOString(),pulled};
const payload=JSON.stringify(list),signature=(await key.sign(Buffer.from(payload))).toString('base64');
const signed=JSON.stringify({schema:1,key:key.id,payload,signature} satisfies SignedList);
readList(signed,publicKey);
await store.put(listFile,Buffer.from(signed),{replace:true});
console.log(`Signed list ${list.sequence} with ${pulled.length} pulled version(s).`);
