import fs from 'node:fs';
import pg from 'pg';
import {inTransaction} from '../../registry/src/common.js';
import {database} from '../../registry/src/database.js';
import {record} from './access.js';

/** The operator's command: it needs the database address, which only the operator and the service have. */
const usage='Use: admin.js setup [SERVICE-ROLE] | list | add-organization NAME | rename-organization KEY NAME | add-member KEY GITHUB-ID LOGIN | add-admin KEY GITHUB-ID LOGIN | remove-member KEY GITHUB-ID | end-sign-ins GITHUB-ID';
const [command,...args]=process.argv.slice(2),db=database();
const githubId=(value:string|undefined)=>{if(!/^[1-9]\d{0,17}$/.test(value??''))throw new Error(usage);return value;};
const displayName=(value:string|undefined)=>{if(!value?.trim())throw new Error('An organization needs a name');return value.trim();};
const personOf=async(id:string|undefined):Promise<string|undefined>=>(await db.query(`SELECT person FROM accounts WHERE provider = 'github' AND id = $1`,[githubId(id)])).rows[0]?.person;
/** The log line goes to standard error, so that what a command prints can be used by a script. */
const done=(event:string,ids:Record<string,unknown>)=>{console.error(record(event,ids));return 'Done.';};
async function run():Promise<string>{
 if(command==='setup'&&args.length<2)await inTransaction(db,async client=>{
  await client.query(fs.readFileSync(new URL('../../../schema.sql',import.meta.url),'utf8'));
  if(args[0]===undefined)return;
  const role=pg.escapeIdentifier(args[0]);
  // A role that signs in through the host's own accounts exists already.
  if(!(await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1',[args[0]])).rowCount)await client.query(`CREATE ROLE ${role} LOGIN`);
  // What the service does, and no more: it can't add members, make organizations or change tables.
  await client.query(`GRANT USAGE ON SCHEMA public TO ${role};
   GRANT SELECT ON people, accounts, organizations, members TO ${role};
   GRANT UPDATE (login, name) ON people TO ${role};
   GRANT SELECT, INSERT, UPDATE, DELETE ON sign_ins, sessions, deleted_sessions, conversations, messages, files, records TO ${role}`);
 });
 else if(command==='list'&&!args.length){
  const {rows:organizations}=await db.query('SELECT key, name FROM organizations ORDER BY name, key');
  const {rows:people}=await db.query(`SELECT p.id, a.id AS github_id, p.login, p.name,
   (SELECT coalesce(json_agg(json_build_object('key', organization, 'admin', admin) ORDER BY organization), '[]') FROM members WHERE person = p.id) AS organizations
   FROM people p LEFT JOIN accounts a ON a.person = p.id AND a.provider = 'github' ORDER BY p.login, p.id`);
  return JSON.stringify({organizations,people},null,2);
 }else if(command==='add-organization'&&args.length===1)return (await db.query('INSERT INTO organizations (name) VALUES ($1) RETURNING key',[displayName(args[0])])).rows[0].key;
 else if(command==='rename-organization'&&args.length===2){
  if(!(await db.query('UPDATE organizations SET name = $2 WHERE key = $1',[args[0],displayName(args[1])])).rowCount)throw new Error(`There is no organization ${args[0]}`);
 // Each sets what the person is, so adding an admin as a member makes them a member only.
 }else if((command==='add-member'||command==='add-admin')&&args.length===3){
  const [key,id,login]=args;if(!(await db.query('SELECT 1 FROM organizations WHERE key = $1',[key])).rowCount)throw new Error(`There is no organization ${key}`);
  const person=await personOf(id)??(await db.query(`WITH made AS (INSERT INTO people (login) VALUES ($2) RETURNING id) INSERT INTO accounts (provider, id, person) SELECT 'github', $1, id FROM made RETURNING person`,[id,login])).rows[0].person;
  await db.query('INSERT INTO members (organization, person, admin) VALUES ($1, $2, $3) ON CONFLICT (organization, person) DO UPDATE SET admin = $3',[key,person,command==='add-admin']);
  return done('member set',{organization:key,person,admin:command==='add-admin'});
 }else if(command==='remove-member'&&args.length===2){
  const [organization,id]=args,person=await personOf(id);
  if(!(await db.query('DELETE FROM members WHERE organization = $1 AND person = $2',[organization,person])).rowCount)throw new Error(`${id} is not a member of ${organization}`);
  return done('member removed',{organization,person});
 }else if(command==='end-sign-ins'&&args.length===1){
  const person=await personOf(args[0]),{rowCount}=await db.query('DELETE FROM sign_ins WHERE person = $1',[person]);
  if(rowCount)done('sign-ins ended',{person});
  return `Ended ${rowCount} sign-ins.`;
 }
 else throw new Error(usage);
 return 'Done.';
}
try{console.log(await run());}
catch(error){console.error('error:',error instanceof Error?error.message:error);process.exitCode=1;}
finally{await db.end();}
