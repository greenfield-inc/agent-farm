// Development only: stands in for the GitHub requests the registry makes. Everyone who "signs in" is `person`.
import {createHash} from 'node:crypto';
import http from 'node:http';
import {fileURLToPath} from 'node:url';

export function fakeGitHub(){
 const state={person:{id:101,login:'mira-example',name:'Mira Example',two_factor_authentication:true},answer:undefined,requests:[]};
 const server=http.createServer(async(request,response)=>{
  let text='';for await(const part of request)text+=part;
  const body=text?JSON.parse(text):{};state.requests.push({url:request.url,body,authorization:request.headers.authorization});
  const send=value=>{response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify(value));};
  if(request.url.startsWith('/login/oauth/authorize?')){
   const asked=new URL(request.url,'http://github').searchParams;state.challenge=asked.get('code_challenge');
   response.writeHead(302,{location:`${asked.get('redirect_uri')}?${new URLSearchParams({code:'code-1',state:asked.get('state')})}`}).end();return;
  }
  if(body.code&&(body.code!=='code-1'||!body.client_secret||createHash('sha256').update(body.code_verifier).digest('base64url')!==state.challenge))return send({error:'bad_verification_code'});
  if(request.url==='/login/device/code')return send({device_code:'device-1',user_code:'ABCD-1234',verification_uri:'https://github.com/login/device',expires_in:900,interval:0.1});
  if(request.url==='/login/oauth/access_token')return send(state.answer??{access_token:'stand-in',token_type:'bearer',scope:'read:user'});
  if(request.url==='/user'&&request.headers.authorization==='Bearer stand-in')return send(state.person);
  response.writeHead(404).end();
 });
 return {state,server};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 const port=Number(process.env.PORT??8081);
 fakeGitHub().server.listen(port,'127.0.0.1',()=>console.log(`Stand-in GitHub on http://127.0.0.1:${port}`));
}
