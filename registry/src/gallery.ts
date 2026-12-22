import type pg from 'pg';
import {describePowers,type Flag,type Powers} from '../../src/profile-powers.js';
import {flagsCard,galleryPage,html,icon,notesOf,powerList,type Html} from './pages.js';
import {Refusal,text} from './shared.js';

/** The pages anyone can read. They show only versions that have been live, and keep nothing about who asks. */
export interface Listed{publisher:string;name:string;title:string;description:string;version:string;featured:boolean;verified:boolean;installs:number}
interface Version{number:string;status:'live'|'pulled';title:string;description:string;notes:string;powers:Powers;checks:{flags:Flag[]};live_at:Date;pulled_at:Date|null;pull_reason:string|null}

const pageSize=20,rowsOnHome=6;
/** Below this many installs, a profile's count stays hidden and it isn't called popular. */
const enoughInstalls=25;
const installs=`(SELECT coalesce(sum(count), 0) FROM installs WHERE profile = p.id)::float8`;
const kinds={
 all:{title:'All profiles',where:'true',order:'p.featured DESC'},
 featured:{title:'Featured',where:'p.featured',order:'p.publisher'},
 popular:{title:'Popular',where:`${installs} >= ${enoughInstalls}`,order:`${installs} DESC`},
 new:{title:'New',where:'true',order:'(SELECT min(live_at) FROM versions WHERE profile = p.id) DESC'},
};
type Kind=keyof typeof kinds;

/** Profiles people can install now. */
export async function listProfiles(db:pg.Pool,{kind='all',search='',publisher,limit,offset=0}:{kind?:Kind;search?:string;publisher?:string;limit:number;offset?:number}):Promise<Listed[]>{
 const like='%'+text(search).slice(0,100).replace(/[\\%_]/g,'\\$&')+'%',{where,order}=kinds[kind];
 return (await db.query(`SELECT p.publisher, p.name, v.title, v.description, v.number AS version, p.featured, u.verified, ${installs} AS installs
  FROM profiles p JOIN versions v ON v.profile = p.id AND v.number = p.current_version JOIN publishers u ON u.name = p.publisher
  WHERE ('@' || p.publisher || '/' || p.name ILIKE $1 OR v.title ILIKE $1 OR v.description ILIKE $1) AND ($2::text IS NULL OR p.publisher = $2) AND ${where}
  ORDER BY ${order}, p.publisher, p.name LIMIT $3 OFFSET $4`,[like,publisher,limit,offset])).rows;
}

/** Always rounded down, so a count never claims more than there were. */
export function roundedInstalls(number:number):string|undefined{
 if(number<enoughInstalls)return undefined;
 if(number<100)return number<50?'25+':'50+';
 const [size,unit]=number<1000?[1,'']:number<1e6?[1000,'k']:[1e6,'M'],step=10**(Math.floor(Math.log10(number))-1);
 return String(Number((Math.floor(number/step)*step/size).toFixed(1)))+unit;
}
const installsOf=(number:number)=>{const shown=roundedInstalls(number);return shown&&html`<span class="installs">${shown} installs</span>`;};
const day=(date:Date)=>new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeZone:'UTC'}).format(date);
const badges=({featured=false,verified=false})=>html`${featured&&html` <span class="badge gold">Featured</span>`}${verified&&html` <span class="badge green">Verified</span>`}`;
const command=(value:string)=>html`<p class="command"><code>${value}</code></p>`;

// The title and description are a stranger's, so they sit in the cover or a box, and the name and labels outside it.
const cover=(name:string,title:string,description?:string)=>html`<div class="cover c${String([...name].reduce((sum,letter)=>sum+letter.charCodeAt(0),0)%5)}"><strong>${title}</strong>${description&&html`<p>${description}</p>`}</div>`;
const link=({publisher,name}:Listed)=>html`<a href="/@${publisher}/${name}">@${publisher}/${name}</a>`;
const cards=(list:Listed[])=>html`<ul class="cards">${list.map(item=>html`<li>${cover(item.name,item.title)}<div><h3>${link(item)}</h3>${badges(item)}${item.description&&html`<p class="theirs">${item.description}</p>`}<p>${item.version}${installsOf(item.installs)}</p></div></li>`)}</ul>`;
const rows=(list:Listed[])=>html`<ul class="card rows">${list.map(item=>html`<li><div><h3>${link(item)}</h3>${badges(item)}<p class="theirs"><b>${item.title}</b>${item.description&&` · ${item.description}`}</p></div><p>${item.version}${installsOf(item.installs)}</p></li>`)}</ul>`;
const sprout=html`<svg class="sprout" viewBox="0 0 8 8" aria-hidden="true"><path d="M0 1h3v2H1V2H0zM5 0h3v2H7v1H5z"/><path d="M3 3h2v5H3z"/></svg>`;
const shelf=(kind:Kind,list:Listed[],show:(list:Listed[])=>Html,most:number)=>list.length>0&&html`<section><div class="heading"><h2>${sprout}${kinds[kind].title}</h2>${list.length>most&&html`<a href="/profiles?show=${kind}">All ${kind}</a>`}</div>${show(list.slice(0,most))}</section>`;

/** Reads one more than fits, to know whether there is a next page. */
const pageOf=(url:URL)=>{const page=Math.min(Math.max(Number.parseInt(url.searchParams.get('page')??'1',10)||1,1),5000);return {page,limit:pageSize+1,offset:(page-1)*pageSize};};
function pager(url:URL,page:number,found:number):Html|false{
 const to=(number:number,label:string)=>{const query=new URLSearchParams(url.searchParams);query.set('page',String(number));return html`<a class="button" href="${url.pathname}?${query.toString()}">${label}</a>`;};
 return (page>1||found>pageSize)&&html`<nav class="actions" aria-label="Pages">${page>1&&to(page-1,'Previous')}<b>Page ${String(page)}</b>${found>pageSize&&to(page+1,'Next')}</nav>`;
}

export const galleryProblem=(status:number,message:string)=>galleryPage(status===404?'Not found':'That didn\'t work',html`<h1>${status===404?'Not found':'That didn\'t work'}</h1><p>${message}</p><p><a href="/profiles">All profiles</a></p>`);

export function createGallery(db:pg.Pool){
 async function home():Promise<Html>{
  const [featured,popular,fresh]=await Promise.all([listProfiles(db,{kind:'featured',limit:4}),listProfiles(db,{kind:'popular',limit:rowsOnHome+1}),listProfiles(db,{kind:'new',limit:rowsOnHome+1})]),example=featured[0]??fresh[0];
  return galleryPage('Gallery',html`<div class="hero"><div><h1>Profiles that <em>work</em>, from people who use them.</h1>
<p>Ready-made setups for Claude Code and Codex: agents, skills and the rules they follow. Install one with a command. Subscribers get updates by themselves, and an update that adds powers waits for their OK.</p>
${example&&command(`agent-farm subscribe @${example.publisher}/${example.name}`)}<div class="actions"><a class="button main" href="/profiles">Browse profiles</a></div></div><img src="/farm.webp" width="1142" height="724" alt="A pixel farm at night, where a small robot in a straw hat waters rows of code symbols"></div>
${shelf('featured',featured,cards,3)}${shelf('popular',popular,rows,rowsOnHome)}${shelf('new',fresh,rows,rowsOnHome)}${!fresh.length&&html`<p>There are no profiles yet.</p>`}`);
 }

 async function browse(url:URL):Promise<Html>{
  const search=url.searchParams.get('q')?.trim()??'',show=url.searchParams.get('show')??'all',kind=Object.hasOwn(kinds,show)?show as Kind:'all',{page,limit,offset}=pageOf(url);
  const found=await listProfiles(db,{kind,search,limit,offset}),title=search?'Search':kinds[kind].title;
  return galleryPage(title,html`<h1>${title}</h1>${search&&html`<p>Names and descriptions with <span class="theirs">${search}</span></p>`}${found.length?rows(found.slice(0,pageSize)):html`<p>${page>1?'There is nothing on this page.':'No profiles found.'}</p>`}${pager(url,page,found.length)}`,search);
 }

 async function publisherPage(url:URL,publisher:string):Promise<Html>{
  // Someone who hasn't released anything yet isn't shown to exist.
  const {rows:[row]}=await db.query('SELECT verified FROM publishers u WHERE name = $1 AND EXISTS (SELECT 1 FROM profiles p JOIN versions v ON v.profile = p.id WHERE p.publisher = u.name AND v.live_at IS NOT NULL)',[publisher]);
  if(!row)throw new Refusal(404,`There is no publisher @${publisher}`);
  const {page,limit,offset}=pageOf(url),found=await listProfiles(db,{publisher,limit,offset});
  return galleryPage(`@${publisher}`,html`<p>Publisher</p><h1>@${publisher}</h1>${row.verified&&html`<p>${badges(row)} The Agent Farm team reads every release before it goes out.</p>`}
<section><div class="heading"><h2>${sprout}Profiles</h2></div>${found.length?cards(found.slice(0,pageSize)):html`<p>${page>1?'There is nothing on this page.':'None can be installed now.'}</p>`}</section>${pager(url,page,found.length)}`);
 }

 async function profilePage(url:URL,publisher:string,name:string):Promise<Html>{
  const profile=`@${publisher}/${name}`,{page,limit,offset}=pageOf(url);
  const {rows:[row]}=await db.query(`SELECT p.id, p.featured, p.current_version, u.verified, ${installs} AS installs FROM profiles p JOIN publishers u ON u.name = p.publisher WHERE p.publisher = $1 AND p.name = $2`,[publisher,name]);
  // The version people get comes first, then newest first. Without one, the newest that was live says what this was.
  const versions=async(most:number,from:number):Promise<Version[]>=>(await db.query(`SELECT * FROM versions WHERE profile = $1 AND live_at IS NOT NULL ORDER BY number IS NOT DISTINCT FROM $2 DESC, string_to_array(number, '.')::numeric[] DESC LIMIT $3 OFFSET $4`,[row?.id,row?.current_version,most,from])).rows;
  const [[shown],listed]=await Promise.all([versions(1,0),versions(limit,offset)]);
  if(!shown)throw new Refusal(404,`There is no profile ${profile}`);
  const live=shown.status==='live',powers=describePowers(shown.powers);
  return galleryPage(profile,html`<nav aria-label="Where you are"><a href="/profiles">Profiles</a> / <a href="/@${publisher}">@${publisher}</a></nav>
<h1>${name}${badges(row)}</h1><p>By <a href="/@${publisher}">@${publisher}</a> · ${shown.number} · ${day(shown.live_at)}${installsOf(row.installs)}</p>
${!live&&html`<p class="notice pulled">${icon('warning')}<span>Pulled. No version of this profile can be installed now. This is what ${shown.number} was.</span></p>`}
<div class="split">${cover(name,shown.title,shown.description)}
<aside class="card"><h2>Install</h2>${live?html`<h3>Subscribe</h3>${command(`agent-farm subscribe ${profile}`)}<p>Updates install by themselves after a day. One that adds powers, or changes what it runs, waits for your OK.</p><h3>Install a copy</h3>${command(`agent-farm install ${profile}`)}<p>It stays as it is until you update it.</p>`:html`<p>It was pulled, so it can't be installed.</p>`}<p class="notice">${icon('warning')}<span>No one has checked it for malware.</span></p></aside>
<div class="rest">${flagsCard(shown.checks.flags)}
<section class="card"><h2>What it can do · ${String(powers.length)}</h2><p>Read from its files, not from the publisher's description.</p>${powers.length?powerList(powers):html`<p>It adds no powers.</p>`}</section>
<section class="card"><h2>Versions</h2>${listed.length?html`<ul class="versions">${listed.slice(0,pageSize).map(item=>html`<li><div><h3>${item.number}</h3>${item.number===row.current_version&&html` <span class="badge green">Current</span>`}${item.status==='pulled'&&html` <span class="badge red">Pulled</span>`}<p>${day(item.live_at)}</p>${item.status==='pulled'&&html`<p class="reason">Pulled ${day(item.pulled_at!)}. It can't be installed. The reason given:</p><div class="theirs">${item.pull_reason!}</div>`}<p>Change notes</p>${notesOf(item.notes)}</div></li>`)}</ul>`:html`<p>There is nothing on this page.</p>`}${pager(url,page,listed.length)}</section></div></div>`);
 }

 return async(url:URL):Promise<Html>=>{
  if(url.pathname==='/')return home();
  if(url.pathname==='/profiles')return browse(url);
  const [,publisher,name]=/^\/@([a-z][a-z0-9_-]{0,63})(?:\/([a-z][a-z0-9_-]{0,63}))?$/.exec(url.pathname)??[];
  if(!publisher)throw new Refusal(404,'There is nothing here');
  return name?profilePage(url,publisher,name):publisherPage(url,publisher);
 };
}
