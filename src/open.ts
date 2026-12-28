import {spawn} from 'node:child_process';

export function openInBrowser(url:string){
 const target=new URL(url);
 if(target.protocol!=='http:'&&target.protocol!=='https:')throw new Error('Only HTTP and HTTPS URLs can open in a browser');
 const child=spawn(process.platform==='darwin'?'open':process.platform==='win32'?'explorer.exe':'xdg-open',[target.href],{stdio:'ignore'});
 child.on('error',()=>console.error('Open the URL above in your browser.'));child.unref();
}
