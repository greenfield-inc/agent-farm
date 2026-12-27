// Stands in for the history service: what Agent Farm relies on in its contract, kept in memory.
import http from 'node:http';
import {gunzipSync} from 'node:zlib';

export async function standIn(){
 const state={sessions:new Map(),deleted:new Set(),requests:[],refuse:undefined,trouble:{},hold:undefined,searches:[]};
 const text=(value,name)=>{if(typeof value!=='string'||!value.trim()||value.length>200)throw [400,{error:`${name} must be text`}];};
 const facts=body=>{text(body.name,'name');text(body.agent,'agent');if(Number.isNaN(Date.parse(body.started_at)))throw [400,{error:'started_at'}];};
 const server=http.createServer(async(request,response)=>{
  const send=(status,body)=>{response.writeHead(status,{'content-type':Buffer.isBuffer(body)?'application/octet-stream':'application/json',...(body.retry_after?{'retry-after':String(body.retry_after)}:{})});response.end(Buffer.isBuffer(body)?body:JSON.stringify(body));};
  try{
   const chunks=[];for await(const chunk of request)chunks.push(chunk);
   let bytes=Buffer.concat(chunks);if(request.headers['content-encoding']==='gzip')bytes=gunzipSync(bytes);
   const url=new URL(request.url,'http://history'),route=url.pathname.slice(4),{method}=request;
   // Other programs on this computer look at open ports.
   if(!url.pathname.startsWith('/v1/'))return send(404,{error:'Not found'});
   const json=()=>JSON.parse(bytes.toString());
   state.requests.push({method,route,bytes,authorization:request.headers.authorization});
   if(route==='sign-in')return send(200,{device_code:'device-1',user_code:'ABCD-1234',verification_uri:'https://github.com/login/device',expires_in:900,interval:0.01});
   if(route==='sign-in/token')return send(200,{token:'stand-in-token',expires_at:new Date(Date.now()+86_400_000).toISOString(),login:'maya-example'});
   if(request.headers.authorization!=='Bearer stand-in-token')return send(401,{error:'Sign in first'});
   if(route==='me')return send(200,{id:'00000000-0000-4000-8000-000000000101',login:'maya-example',name:null,organizations:[{key:'acme',name:'Acme Shop',admin:false}]});
   if(route==='sign-out')return send(200,{});
   if(state.hold){state.hold();await new Promise(resolve=>request.socket.once('close',resolve));state.cut=true;return;}
   if(state.refuse)return send(...state.refuse);
   const [,organization,rest]=/^organizations\/(acme|globex)\/(.*)$/.exec(route)??[];if(!organization)return send(404,{error:'There is no such organization'});
   if(rest==='search'){state.searches.push({organization,...json()});return send(200,{results:[],next:null});}
   const [,id,more='']=/^sessions\/([^/]+)\/?(.*)$/.exec(rest),key=`${organization}/${id}`;if(state.trouble[key]==='close')return request.socket.destroy();if(state.trouble[key])return send(...state.trouble[key]);let session=state.sessions.get(key);
   if(method==='PUT'&&!more){
    const body=json();facts(body);text(body.computer,'computer');if(body.again)state.deleted.delete(key);if(state.deleted.has(key))return send(410,{error:'This Session was deleted'});
    session??={conversations:new Map(),records:new Map(),files:new Map()};session.facts=body;state.sessions.set(key,session);return send(200,{});
   }
   if(!session)return send(state.deleted.has(key)&&method!=='GET'?410:404,{error:'There is no such Session'});
   if(method==='GET'&&!more)return send(200,{id,...session.facts,conversations:[...session.conversations].map(([id,{messages,...item}])=>({id,...item,first:0,next:messages.length})),files:[...session.files].map(([path,item])=>({id:'0'.repeat(8)+'-0000-0000-0000-000000000000',path,size:item.bytes.length,updated_at:item.at})),records:[...session.records].map(([stream,item])=>({stream,first:0,next:item.length}))});
   let match;
   const grow=(from,have,add)=>{if(from>have)throw [409,{error:'Something is missing before this',next:have}];return add.slice(have-from);};
   if((match=/^conversations\/([^/]+)$/.exec(more))){const body=json();facts(body);session.conversations.set(match[1],{messages:session.conversations.get(match[1])?.messages??[],...body});return send(200,{});}
   if((match=/^conversations\/([^/]+)\/messages$/.exec(more))){
    const {messages}=session.conversations.get(match[1]);
    if(method==='GET'){const from=Number(url.searchParams.get('from'));const page=messages.slice(from,from+Number(url.searchParams.get('limit'))).map((item,index)=>({number:from+index,...item}));return send(200,{messages:page,first:0,next:from+page.length});}
    const body=json();if(body.messages.length>500||bytes.length>8*1024*1024||body.messages.some(item=>item.text.length>100_000))throw [400,{error:'Too much'}];
    messages.push(...grow(body.from,messages.length,body.messages));return send(200,{next:messages.length});
   }
   if((match=/^records\/([^/]+)$/.exec(more))){if(bytes.length>8*1024*1024)throw [413,{error:'Too large'}];const have=session.records.get(match[1])??Buffer.alloc(0),all=Buffer.concat([have,grow(Number(url.searchParams.get('offset')),have.length,bytes)]);session.records.set(match[1],all);return send(200,{next:all.length});}
   if(more==='files'){session.files.set(decodeURIComponent(request.headers['file-name']),{bytes,at:new Date().toISOString()});return send(200,{id:'file'});}
   if(more.startsWith('files/'))return send(200,[...session.files.values()][0].bytes);
   send(404,{error:'Not found'});
  }catch(error){if(Array.isArray(error))send(...error);else{state.failure=error;send(500,{error:'The stand-in failed'});}}
 });
 const url=await new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(`http://127.0.0.1:${server.address().port}`)));
 return {state,url,close:()=>{server.closeAllConnections();server.close();}};
}
