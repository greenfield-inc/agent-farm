/** True on Cloud Run, for a service (K_SERVICE) or a job (CLOUD_RUN_JOB). */
export const deployed=()=>!!(process.env.K_SERVICE||process.env.CLOUD_RUN_JOB);

/** A Google API request as the identity this container runs under. */
export async function googleFetch(url:string,init:RequestInit={}):Promise<Response>{
 const answer=await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',{headers:{'metadata-flavor':'Google'},signal:init.signal});
 if(!answer.ok)throw new Error(`Google's metadata server answered ${answer.status}`);
 const {access_token}=await answer.json() as {access_token:string};
 return fetch(url,{...init,headers:{...init.headers,authorization:`Bearer ${access_token}`}});
}
