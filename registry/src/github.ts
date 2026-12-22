import {createHash} from 'node:crypto';
import {deployed} from './google.js';

export interface GitHubPerson{id:number;login:string;name:string|null;two_factor:boolean}
export interface GitHub{
 begin():Promise<{device_code:string;user_code:string;verification_uri:string;expires_in:number;interval:number}>;
 finish(deviceCode:string):Promise<{pending:number}|{refused:string}|{person:GitHubPerson}>;
 /** The browser's flow: where to send the person, then what GitHub's code is worth. */
 authorize(state:string,verifier:string,back:string):string;
 exchange(code:string,verifier:string,back:string):Promise<{refused:string}|{person:GitHubPerson}>;
}

/** GitHub's device flow for the command, and its redirect flow for the browser. The service asks for the token itself, reads the account once and forgets the token, so it
 *  never reaches the publisher's computer, and a token some other app obtained can't be used to sign in here. */
export function github(clientId:string,clientSecret:string,standIn?:string):GitHub{
 if(standIn&&deployed())throw new Error('GITHUB_STAND_IN is for development only');
 if(standIn&&!['127.0.0.1','localhost','[::1]'].includes(new URL(standIn).hostname))throw new Error('GITHUB_STAND_IN must be on this computer');
 const site=standIn??'https://github.com',api=standIn??'https://api.github.com';
 const post=async(route:string,body:Record<string,string>)=>{
  const answer=await fetch(site+route,{method:'POST',headers:{accept:'application/json','content-type':'application/json'},body:JSON.stringify(body)});
  if(!answer.ok)throw new Error(`GitHub answered ${answer.status}`);
  return await answer.json() as Record<string,any>;
 };
 const account=async(token:string)=>{
  const answer=await fetch(api+'/user',{headers:{accept:'application/vnd.github+json',authorization:`Bearer ${token}`}});
  if(!answer.ok)throw new Error(`GitHub answered ${answer.status}`);
  const user=await answer.json() as Record<string,any>;
  return {person:{id:user.id,login:user.login,name:user.name??null,two_factor:user.two_factor_authentication===true}};
 };
 return {
  authorize:(state,verifier,back)=>`${site}/login/oauth/authorize?${new URLSearchParams({client_id:clientId,redirect_uri:back,scope:'read:user',state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'})}`,
  async exchange(code,verifier,back){
   const value=await post('/login/oauth/access_token',{client_id:clientId,client_secret:clientSecret,code,redirect_uri:back,code_verifier:verifier});
   return value.error||!value.access_token?{refused:'GitHub did not accept this sign-in. Start again.'}:account(value.access_token);
  },
  async begin(){
   // read:user is the smallest permission that shows whether two-factor is on. It can't change anything.
   const value=await post('/login/device/code',{client_id:clientId,scope:'read:user'});
   if(value.error)throw new Error(`GitHub refused to start a sign-in: ${value.error}`);
   return {device_code:value.device_code,user_code:value.user_code,verification_uri:value.verification_uri,expires_in:value.expires_in,interval:value.interval};
  },
  async finish(deviceCode){
   const value=await post('/login/oauth/access_token',{client_id:clientId,device_code:deviceCode,grant_type:'urn:ietf:params:oauth:grant-type:device_code'});
   if(value.error==='authorization_pending')return {pending:5};
   if(value.error==='slow_down')return {pending:value.interval??10};
   if(value.error||!value.access_token)return {refused:value.error==='access_denied'?'The sign-in was cancelled on GitHub':'The sign-in code expired or is not valid. Start again.'};
   return account(value.access_token);
  },
 };
}
