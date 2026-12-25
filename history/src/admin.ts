import fs from 'node:fs';
import {database} from '../../registry/src/database.js';

/** The operator's command: it needs the database address, which only the operator and the service have. */
const usage='Use: admin.js setup | add-member ORGANIZATION GITHUB-ID LOGIN | add-admin ORGANIZATION GITHUB-ID LOGIN | remove-member ORGANIZATION GITHUB-ID | end-sign-ins GITHUB-ID';
const [command,...args]=process.argv.slice(2),db=database();
const githubId=(value:string|undefined)=>{if(!/^[1-9]\d{0,17}$/.test(value??''))throw new Error(usage);return value;};
try{
 if(command==='setup'&&!args.length)await db.query(fs.readFileSync(new URL('../../../schema.sql',import.meta.url),'utf8'));
 // Each sets what the person is, so adding an admin as a member makes them a member only.
 else if((command==='add-member'||command==='add-admin')&&args.length===3){
  const [organization,id,login]=args;if(!/^[a-z][a-z0-9-]{0,63}$/.test(organization!))throw new Error('An organization name is lowercase letters, digits and dashes, starting with a letter');
  await db.query('INSERT INTO people (github_id, login) VALUES ($1, $2) ON CONFLICT DO NOTHING',[githubId(id),login]);
  await db.query('INSERT INTO organizations (name) VALUES ($1) ON CONFLICT DO NOTHING',[organization]);
  await db.query('INSERT INTO members (organization, person, admin) VALUES ($1, $2, $3) ON CONFLICT (organization, person) DO UPDATE SET admin = $3',[organization,id,command==='add-admin']);
 }else if(command==='remove-member'&&args.length===2){
  const {rowCount}=await db.query('DELETE FROM members WHERE organization = $1 AND person = $2',[args[0],githubId(args[1])]);if(!rowCount)throw new Error(`${args[1]} is not a member of ${args[0]}`);
 }else if(command==='end-sign-ins'&&args.length===1)console.log(`Ended ${(await db.query('DELETE FROM sign_ins WHERE person = $1',[githubId(args[0])])).rowCount} sign-ins.`);
 else throw new Error(usage);
 console.log('Done.');
}catch(error){console.error('error:',error instanceof Error?error.message:error);process.exitCode=1;}
finally{await db.end();}
