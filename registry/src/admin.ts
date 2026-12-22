import fs from 'node:fs';
import {configurationName} from '../../src/config.js';
import {database} from './database.js';
import {inTransaction} from './shared.js';

/** The operator's command: it needs the database address, which only the operator and the service have. */
const usage='Use: admin.js setup | add-member PUBLISHER GITHUB-ID LOGIN | remove-member PUBLISHER GITHUB-ID | add-admin GITHUB-ID LOGIN | remove-admin GITHUB-ID | reset-passkeys GITHUB-ID | feature @PUBLISHER/NAME | unfeature @PUBLISHER/NAME | verify PUBLISHER | unverify PUBLISHER';
const [command,...args]=process.argv.slice(2),db=database();
const githubId=(value:string|undefined)=>{if(!/^[1-9]\d{0,17}$/.test(value??''))throw new Error(usage);return value;};
const addPerson=(id:string|undefined,login:string|undefined)=>{if(!login)throw new Error(usage);return db.query('INSERT INTO people (github_id, login) VALUES ($1, $2) ON CONFLICT DO NOTHING',[githubId(id),login]);};
try{
 if(command==='setup'&&!args.length)await db.query(fs.readFileSync(new URL('../../../schema.sql',import.meta.url),'utf8'));
 else if(command==='add-member'&&args.length===3){
  const publisher=configurationName(args[0],'publisher name');
  await addPerson(args[1],args[2]);
  await db.query('INSERT INTO publishers (name) VALUES ($1) ON CONFLICT DO NOTHING',[publisher]);
  await db.query('INSERT INTO members (publisher, person) VALUES ($1, $2) ON CONFLICT DO NOTHING',[publisher,args[1]]);
 }else if(command==='remove-member'&&args.length===2)await db.query('DELETE FROM members WHERE publisher = $1 AND person = $2',[args[0],githubId(args[1])]);
 else if(command==='add-admin'&&args.length===2){await addPerson(args[0],args[1]);await db.query('UPDATE people SET admin = true WHERE github_id = $1',[args[0]]);}
 else if(command==='remove-admin'&&args.length===1)await db.query('UPDATE people SET admin = false WHERE github_id = $1',[githubId(args[0])]);
 // For a member who lost every passkey. Ending their sign-ins makes the next first passkey need a fresh GitHub sign-in.
 else if(command==='reset-passkeys'&&args.length===1)await inTransaction(db,async client=>{
  const {rowCount}=await client.query('SELECT 1 FROM people WHERE github_id = $1 FOR NO KEY UPDATE',[githubId(args[0])]);if(!rowCount)throw new Error(`Nobody has the GitHub id ${args[0]}`);
  await client.query('DELETE FROM passkeys WHERE person = $1',[args[0]]);await client.query('DELETE FROM sign_ins WHERE person = $1',[args[0]]);
  await client.query(`INSERT INTO history (person, action, detail) VALUES ($1, 'passkeys reset', 'by an operator')`,[args[0]]);
 });
 else if((command==='feature'||command==='unfeature')&&args.length===1){
  const {rowCount}=await db.query(`UPDATE profiles SET featured = $2 WHERE '@' || publisher || '/' || name = $1`,[args[0],command==='feature']);if(!rowCount)throw new Error(`There is no profile ${args[0]}`);
 }else if((command==='verify'||command==='unverify')&&args.length===1){
  const {rowCount}=await db.query('UPDATE publishers SET verified = $2 WHERE name = $1',[args[0],command==='verify']);if(!rowCount)throw new Error(`There is no publisher ${args[0]}`);
 }
 else throw new Error(usage);
 console.log('Done.');
}catch(error){console.error('error:',error instanceof Error?error.message:error);process.exitCode=1;}
finally{await db.end();}
