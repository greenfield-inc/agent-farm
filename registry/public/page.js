// Runs the passkey steps. It never writes HTML: what the service says is shown as text.
const status=document.querySelector('#status'),buttons=document.querySelectorAll('button');
const bytes=text=>Uint8Array.from(atob(text.replace(/-/g,'+').replace(/_/g,'/')),character=>character.charCodeAt(0));
const text=buffer=>btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const ids=list=>list.map(item=>({...item,id:bytes(item.id)}));

async function post(route,body){
 const answer=await fetch(route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),value=await answer.json();
 if(!answer.ok)throw new Error(value.error);
 return value;
}
async function usePasskey({use,create}){
 if(create){
  const {id,response}=await navigator.credentials.create({publicKey:{...create,challenge:bytes(create.challenge),user:{...create.user,id:bytes(create.user.id)},excludeCredentials:ids(create.excludeCredentials)}});
  const key=response.getPublicKey();if(!key)throw new Error('This kind of passkey is not supported');
  return {id,clientDataJSON:text(response.clientDataJSON),authenticatorData:text(response.getAuthenticatorData()),publicKey:text(key)};
 }
 const {id,response}=await navigator.credentials.get({publicKey:{...use,challenge:bytes(use.challenge),allowCredentials:ids(use.allowCredentials)}});
 return {id,clientDataJSON:text(response.clientDataJSON),authenticatorData:text(response.authenticatorData),signature:text(response.signature)};
}
async function run(button){
 if('leave' in button.dataset)await post('/sign-out',{});
 else if(button.dataset.refuse){
  if(!confirm('Refuse this release? This version can\'t be approved later.'))return;
  const {message}=await post(button.dataset.refuse,{sign_out:'signOut' in button.dataset});
  if(message){status.textContent=message;return 'finished';}
 }else{
  let step=await post('/passkey/ask',JSON.parse(button.dataset.ask));
  while(step.use||step.create){status.textContent=step.create?'Create the passkey on your device…':'Use your passkey…';step=await post('/passkey/answer',await usePasskey(step));}
 }
 location.reload();return 'finished';
}
for(const button of buttons)button.addEventListener('click',async()=>{
 for(const item of buttons)item.disabled=true;
 status.textContent='';let result;
 try{result=await run(button);}
 catch(error){status.textContent=error.name==='NotAllowedError'?'The passkey was cancelled or timed out. Nothing changed.':error.name==='InvalidStateError'?'This device has one of your passkeys already. Use another device or a security key.':error.message;}
 if(!result)for(const item of buttons)item.disabled=false;
});
