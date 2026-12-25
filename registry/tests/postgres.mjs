import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const postgresBin=()=>{
 const found=[process.env.PG_BIN,...['/usr/lib/postgresql','/opt/homebrew/opt'].flatMap(root=>fs.existsSync(root)?fs.readdirSync(root).filter(name=>/^(postgresql@)?\d+$/.test(name)).map(name=>path.join(root,name,'bin')):[])].find(folder=>folder&&fs.existsSync(path.join(folder,'initdb')));
 assert.ok(found,'These tests need Postgres; set PG_BIN to the folder that holds initdb');return found;
};
export const freePort=()=>new Promise(resolve=>{const server=net.createServer().listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});
/** A temporary Postgres in `base`, with an empty database. ../../history's tests use it too. */
export async function startPostgres(base,name){
 const bin=postgresBin(),port=await freePort(),data=path.join(base,'postgres');
 execFileSync(path.join(bin,'initdb'),['-D',data,'-U',name,'-A','trust','--no-sync'],{stdio:'ignore'});
 execFileSync(path.join(bin,'pg_ctl'),['-D',data,'-w','-l',path.join(base,'postgres.log'),'-o',`-p ${port} -h 127.0.0.1 -c unix_socket_directories= -c fsync=off`,'start'],{stdio:'ignore'});
 execFileSync(path.join(bin,'createdb'),['-h','127.0.0.1','-p',String(port),'-U',name,`${name}_dev`]);
 return {address:`postgres://${name}@127.0.0.1:${port}/${name}_dev`,stop:()=>execFileSync(path.join(bin,'pg_ctl'),['-D',data,'-m','immediate','stop'],{stdio:'ignore'})};
}
