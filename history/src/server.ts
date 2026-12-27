import http from 'node:http';
import {database,setting} from '../../registry/src/database.js';
import {github} from '../../registry/src/github.js';
import {deployed} from '../../registry/src/google.js';
import {openStore} from '../../registry/src/store.js';
import {createApp} from './app.js';

// GitHub asks for an app's secret only when a browser signs in, which this service doesn't offer.
const app=createApp({db:database(),sendingDb:database(),searchDb:database(3),files:openStore(setting('FILE_STORE')),github:github(setting('GITHUB_CLIENT_ID'),'',process.env.GITHUB_STAND_IN)});
const port=Number(process.env.PORT??8090),host=deployed()?'0.0.0.0':'127.0.0.1';
http.createServer(app).listen(port,host,()=>console.log(`Session history listening on http://${host}:${port}`));
