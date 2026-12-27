import http from 'node:http';
import {database,setting} from '../../registry/src/database.js';
import {github} from '../../registry/src/github.js';
import {deployed} from '../../registry/src/google.js';
import {openStore} from '../../registry/src/store.js';
import {createApp} from './app.js';

// GitHub asks for an app's secret only when a browser signs in, which this service doesn't offer.
const connections=(name:string,otherwise:number)=>{const value=Number(process.env[name]??otherwise);if(!Number.isInteger(value)||value<1)throw new Error(`${name} must be a whole number above 0`);return value;};
const app=createApp({db:database(connections('READ_CONNECTIONS',8)),sendingDb:database(connections('SEND_CONNECTIONS',8)),searchDb:database(connections('SEARCH_CONNECTIONS',3)),files:openStore(setting('FILE_STORE')),github:github(setting('GITHUB_CLIENT_ID'),'',process.env.GITHUB_STAND_IN)});
const port=Number(process.env.PORT??8090),host=deployed()?'0.0.0.0':'127.0.0.1';
http.createServer(app).listen(port,host,()=>console.log(`Session history listening on http://${host}:${port}`));
