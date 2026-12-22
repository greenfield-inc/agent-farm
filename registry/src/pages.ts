import {compareVersions} from '../../src/profile-package.js';
import {describePowers,visible,type Flag,type Power,type Powers,type Words} from '../../src/profile-powers.js';

/** HTML that is safe to send. Every value put into html`…` is shown as text, with hidden characters written out;
 *  only another Html passes as it is. A profile's own text comes from strangers. */
export class Html{constructor(readonly text:string){}}
type Part=string|Html|Part[]|false|undefined;
const render=(part:Part):string=>part instanceof Html?part.text:Array.isArray(part)?part.map(render).join(''):part?visible(part).replace(/[&<>"']/g,character=>`&#${character.charCodeAt(0)};`):'';
export const html=(strings:TemplateStringsArray,...parts:Part[])=>new Html(strings.reduce((text,string,index)=>text+render(parts[index-1])+string));

export interface Release{
 publisher:string;name:string;version:string;title:string;description:string;notes:string;fingerprint:string;status:'waiting'|'live'|'pulled';wasLive:boolean;uploadedBy:string;uploadedAt:Date;
 powers:Powers;flags:Flag[];
 /** Each file's contents, only to compare them. */
 files:Map<string,string>;
 live?:{version:string;powers:Powers;files:Map<string,string>};
}

// Icons from Lucide (ISC licence).
const drawings={
 key:html`<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>`,
 done:html`<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>`,
 passkey:html`<path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/>`,
 warning:html`<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>`,
 server:html`<rect width="20" height="8" x="2" y="2" rx="2"/><rect width="20" height="8" x="2" y="14" rx="2"/><path d="M6 6h.01"/><path d="M6 18h.01"/>`,
 website:html`<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>`,
 hook:html`<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>`,
 script:html`<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>`,
};
export const icon=(name:keyof typeof drawings)=>html`<svg viewBox="0 0 24 24" aria-hidden="true">${drawings[name]}</svg>`;
const powerIcon=(kind:Power['kind'])=>icon(kind==='permission'?'warning':kind==='command'?'script':kind);

const when=(date:Date)=>new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}).format(date)+' UTC';
const count=(number:number,thing:string)=>`${number} ${thing}${number===1?'':'s'}`;

const frame=(title:string,script:string,header:Html,body:Html)=>html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>${title} · Agent Farm</title><link rel="stylesheet" href="/page.css"><script type="module" src="/${script}"></script></head>
<body>${header}<main>${body}</main></body></html>
`;
const page=(title:string,body:Html,login?:string)=>frame(title,'page.js',html`<header><span class="mark">AGENT<br>FARM</span><span class="place">Releases</span>${login&&html`<a class="person" href="/passkeys">${icon('key')}${login}</a><button data-leave>Sign out</button>`}</header>`,html`${body}<p id="status" role="status"></p>`);
/** The gallery's frame: open to everyone, so it knows nobody and has no buttons that change anything. */
export const galleryPage=(title:string,body:Html,search='')=>frame(title,'copy.js',html`<header class="wide"><a class="mark" href="/" aria-label="Agent Farm gallery">AGENT<br>FARM</a><a class="place" href="/profiles">Profiles</a><form role="search" action="/profiles"><input type="search" name="q" value="${search}" maxlength="100" placeholder="Search profiles" aria-label="Search profiles"><button>Search</button></form></header>`,html`<div class="wide">${body}</div>`);

/** A button that asks for the passkey. The browser sends back exactly what is in ask. */
const passkeyButton=(label:string,ask:Record<string,string>,style='')=>html`<button class="${style}" data-ask="${JSON.stringify(ask)}">${icon('passkey')}${label}</button>`;

export const messagePage=(title:string,message:string,signInTo?:string)=>page(title,html`<h1>${title}</h1><p>${message}</p>${signInTo&&html`<div class="actions"><a class="button main" href="/sign-in?to=${signInTo}">Sign in with GitHub</a></div>`}`);

export function passkeysPage(login:string,passkeys:Array<{id:string;created_at:Date;used_at:Date|null}>):Html{
 return page('Your passkeys',html`<p class="eyebrow">${icon('key')}Second key</p><h1>Your passkeys</h1>
<p>A release goes live only after you approve it with a passkey, so a stolen token can't publish for you.</p>
${passkeys.length>0&&html`<section class="card"><h2>${count(passkeys.length,'passkey')}</h2><ul>${passkeys.map((item,index)=>html`<li>${icon('passkey')}<div><strong>Passkey ${String(index+1)}</strong><p>Added ${when(item.created_at)}. ${item.used_at?`Last used ${when(item.used_at)}.`:'Not used yet.'}</p></div>${passkeys.length>1&&html`<button data-ask="${JSON.stringify({for:'remove',passkey:item.id})}" aria-label="Remove passkey ${String(index+1)}">Remove</button>`}</li>`)}</ul></section>`}
<p>${passkeys.length===0?'Set one up on this device to start.':passkeys.length===1?'Add a spare on another device or a security key. If you lose your only passkey, an Agent Farm operator has to reset it.':'Adding or removing one needs a passkey you already have.'}</p>
<div class="actions">${passkeyButton(passkeys.length?passkeys.length===1?'Add a spare passkey':'Add another passkey':'Set up a passkey',{for:'add'},'main')}</div>`,login);
}

// The profile's own words always sit in a box, so they can't pass for the page's.
const words=(list:Words)=>list.map(word=>typeof word==='string'?word:html`<code>${word.theirs}</code>`);
export const powerList=(powers:Power[])=>html`<ul>${powers.map(({kind,title,code,more,file})=>html`<li>${powerIcon(kind)}<div><strong>${words(title)}</strong>${code&&html`<code>${code}</code>`}${(more||file)&&html`<p>${more&&words(more)}${more&&file&&', '}${file&&html`in <code>${file}</code>`}</p>`}</div></li>`)}</ul>`;
const lines=(text:string)=>text.split('\n').map((line,index)=>html`${index>0&&html`<br>`}${line}`);
export const flagsCard=(flags:Flag[])=>flags.length>0&&html`<section class="card flags"><h2>Look at these first · ${count(flags.length,'flag')}</h2><ul>${flags.map(flag=>html`<li>${icon('warning')}<div><strong>${flag.kind}</strong><code>${flag.file}:${String(flag.line)}</code></div></li>`)}</ul></section>`;
/** Change notes, with all but the start folded away when they are long. */
export function notesOf(text:string):Html{
 const start=Array.from(text.split('\n').slice(0,8).join('\n')).slice(0,600).join(''),rest=text.slice(start.length);
 return html`<div class="theirs">${lines(start)}</div>${rest&&html`<details><summary>Show the other ${count(Array.from(rest).length,'character')}</summary><div class="theirs">${lines(rest)}</div></details>`}`;
}

export function approvePage(login:string,release:Release,hasPasskey:boolean):Html{
 const {publisher,name,version,live}=release,waiting=release.status==='waiting',older=live&&compareVersions(live.version,version)>0,profile=`@${publisher}/${name}`;
 const changed=[...new Set([...release.files.keys(),...live?.files.keys()??[]])].sort().flatMap(file=>{
  const now=release.files.get(file),before=live?.files.get(file);
  return now===before?[]:[{file,mark:before===undefined?'A':now===undefined?'D':'M'}];
 });
 const known=new Set(live?describePowers(live.powers).map(power=>JSON.stringify(power)):[]),fresh:Power[]=[],kept:Power[]=[];
 for(const power of describePowers(release.powers)){
  // A script keeps its name when what it does changes, so a changed one counts as new.
  const edited=power.kind==='script'&&changed.some(item=>item.file===power.code&&item.mark==='M');
  if(!known.has(JSON.stringify(power)))fresh.push(power);else if(edited)fresh.push({...power,title:['Changed script']});else kept.push(power);
 }
 const state=waiting?`${release.uploadedBy} uploaded this with agent-farm publish on ${when(release.uploadedAt)}. Nobody can install it until you approve it here.`
  :release.status==='live'?`This release is live${older?`, but people get ${live.version}, which is newer`:''}. To withdraw it, use agent-farm publish --pull.`:release.wasLive?'This release was live and has been pulled.':'This release was refused. Nobody can install it.';
 const id={publisher,name,version};
 return page(`${name} ${version}`,html`<p class="eyebrow">${icon('key')}${waiting?'Second key · release waiting for you':release.status==='live'?'Live':release.wasLive?'Pulled':'Refused'}</p>
<h1>${waiting?`Release ${name} ${version}?`:`${name} ${version}`}</h1>
<p>${state}</p>
${waiting&&html`<div class="keys"><div class="done">${icon('done')}<div><strong>Key 1 · uploaded</strong><p>by ${release.uploadedBy}, checks passed</p></div></div><div class="next">${icon('passkey')}<div><strong>Key 2 · you, with your passkey</strong><p>proves it's you, not a stolen token</p></div></div></div>`}
${waiting&&older&&html`<p class="notice">${icon('warning')}<span>${live.version} is already live and is newer. If you approve ${version}, people still get ${live.version}.</span></p>`}
${flagsCard(release.flags)}
<section class="card"><h2>What it is</h2><dl><dt>Publisher</dt><dd>@${publisher}</dd><dt>Profile</dt><dd>${profile}</dd><dt>Version</dt><dd>${version}${live?older?`, older than ${live.version}, which is live`:`, after ${live.version}`:waiting?'. Nothing is live now':''}</dd><dt>Fingerprint</dt><dd><code>${release.fingerprint}</code></dd></dl></section>
<section class="card"><h2>In the publisher's words</h2><dl><dt>Title</dt><dd class="theirs">${release.title}</dd>${release.description&&html`<dt>Description</dt><dd class="theirs">${release.description}</dd>`}<dt>Change notes</dt><dd>${notesOf(release.notes)}</dd></dl></section>
<section class="card"><h2>${live?older?`Powers ${live.version} doesn't have`:`New powers since ${live.version}`:'What it can do'} · ${String(fresh.length)}</h2>${fresh.length?powerList(fresh):html`<p>${live?`Nothing new. It can do what ${live.version} can.`:'It adds no powers.'}</p>`}</section>
${kept.length>0&&html`<section class="card"><h2>${older?`Powers ${live.version} has too`:'Powers it already had'} · ${String(kept.length)}</h2>${powerList(kept)}</section>`}
<section class="card"><h2>What goes out · ${count(release.files.size,'file')}${live&&`, ${changed.length} changed`}</h2>${changed.length>0&&html`<ol class="files">${changed.map(({file,mark})=>html`<li class="${mark}">${live&&html`<span>${mark}</span> `}${file}</li>`)}</ol>`}<p>${live?'A is new, M is changed, D is gone. ':''}The checks found no secrets or private things. There is no malware scan yet.</p></section>
${waiting&&html`${!hasPasskey&&html`<p>You have no passkey yet. Set one up on this device, then approve.</p>`}<div class="actions">${hasPasskey?passkeyButton('Approve with passkey',{for:'approve',...id,fingerprint:release.fingerprint},'main'):passkeyButton('Set up a passkey',{for:'add'},'main')}<button data-refuse="/refuse/${profile}/${version}">Refuse</button><span>Didn't ask for this? <button class="link" data-refuse="/refuse/${profile}/${version}" data-sign-out>Refuse it and sign out every token</button></span></div>`}`,login);
}
