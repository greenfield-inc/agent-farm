import pg from 'pg';

export function setting(name:string):string{
 const value=process.env[name];if(!value)throw new Error(`Set ${name}`);return value;
}
/** Nothing waits for the database without end: 10 seconds for a connection, 15 for a statement, which the database then stops,
 *  and 20 for an answer from one that has gone silent. */
export function database(max=10):pg.Pool{
 const pool=new pg.Pool({connectionString:setting('DATABASE_URL'),max,connectionTimeoutMillis:10_000,statement_timeout:15_000,query_timeout:20_000,keepAlive:true});
 // An idle connection that drops is replaced on the next query; without a listener it would end the process.
 pool.on('error',error=>console.error('Database connection lost:',error.message));
 return pool;
}
