import {spawn} from 'node:child_process';

export function openInBrowser(url:string){
 const child=spawn(process.platform==='darwin'?'open':process.platform==='win32'?'explorer.exe':'xdg-open',[url],{stdio:'ignore'});
 child.on('error',()=>console.error('Open the URL above in your browser.'));child.unref();
}
