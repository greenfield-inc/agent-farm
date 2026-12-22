import http from 'node:http';
import {createApp} from './app.js';
import {database,setting} from './database.js';
import {github} from './github.js';
import {deployed} from './google.js';
import {openStore} from './store.js';

const app=createApp({db:database(),files:openStore(setting('FILE_STORE')),pulled:openStore(setting('PULLED_STORE')),github:github(setting('GITHUB_CLIENT_ID'),setting('GITHUB_CLIENT_SECRET'),process.env.GITHUB_STAND_IN),publicUrl:setting('PUBLIC_URL')});
const port=Number(process.env.PORT??8080),host=deployed()?'0.0.0.0':'127.0.0.1';
http.createServer(app).listen(port,host,()=>console.log(`Registry listening on http://${host}:${port}`));
