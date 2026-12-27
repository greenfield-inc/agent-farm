import pg from 'pg';

export function setting(name:string):string{
 const value=process.env[name];if(!value)throw new Error(`Set ${name}`);return value;
}
export function database(max=10):pg.Pool{
 const pool=new pg.Pool({connectionString:setting('DATABASE_URL'),max});
 // An idle connection that drops is replaced on the next query; without a listener it would end the process.
 pool.on('error',error=>console.error('Database connection lost:',error.message));
 return pool;
}
