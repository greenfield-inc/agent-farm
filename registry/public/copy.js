// The gallery's only script: a button beside each command. Without it, a click on a command selects all of it.
for(const command of document.querySelectorAll('.command code')){
 const button=document.createElement('button');button.textContent='Copy';button.setAttribute('aria-label',`Copy ${command.textContent}`);
 button.addEventListener('click',async()=>{
  try{await navigator.clipboard.writeText(command.textContent);button.textContent='Copied';}
  catch{getSelection().selectAllChildren(command);button.textContent='Selected';}
  setTimeout(()=>{button.textContent='Copy';},2000);
 });
 command.after(button);
}
