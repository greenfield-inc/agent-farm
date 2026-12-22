// Development only: makes a waiting version live without its second approval.
// It is not compiled, not in the container image, and works only against a database on this computer whose name ends in _dev.
import pg from 'pg';

const [profile,version]=process.argv.slice(2),match=/^@([\w-]+)\/([\w-]+)$/.exec(profile??'');
if(!match||!version)throw new Error('Use: node dev/make-live.mjs @PUBLISHER/PROFILE X.Y.Z');
if(process.env.K_SERVICE||process.env.CLOUD_RUN_JOB)throw new Error('make-live is for development only');
const url=new URL(process.env.DATABASE_URL);
// The query string could name another host, so it has to be empty.
// A proxy can make a deployed database look local, so the database's name has to say it is for development too.
if(url.search||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||!url.pathname.endsWith('_dev'))throw new Error('make-live works only with a database on this computer whose name ends in _dev');
const db=new pg.Client({connectionString:url.href});await db.connect();
try{
 await db.query('BEGIN');
 const {rows:[row]}=await db.query(`UPDATE versions v SET status = 'live', live_at = now() FROM profiles p WHERE p.id = v.profile AND p.publisher = $1 AND p.name = $2 AND v.number = $3 AND v.status = 'waiting' RETURNING p.id`,[match[1],match[2],version]);
 if(!row)throw new Error(`${profile} ${version} is not waiting`);
 await db.query('UPDATE profiles SET current_version = $2 WHERE id = $1',[row.id,version]);
 await db.query(`INSERT INTO history (action, profile, version, detail) VALUES ('made live in development', $1, $2, NULL)`,[row.id,version]);
 await db.query('COMMIT');console.log(`${profile} ${version} is live.`);
}finally{await db.end();}
