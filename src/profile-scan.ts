/** Private things that must not leave a computer in a published profile. agent-farm publish and the registry both run it. */
export interface Finding{file:string;line:number;kind:'home path'|'id'|'machine name'|'email'|'secret';text:string}

const placeholder=/^(you|your-?name|me|user|username|name|someone|example|shared|runner|node|root|app)$/i;
const rules:Array<{kind:Finding['kind'];pattern:RegExp;allowed?:(match:RegExpMatchArray)=>boolean}>=[
 {kind:'secret',pattern:/-----BEGIN [A-Z ]*PRIVATE KEY-----/g},
 {kind:'secret',pattern:/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g},
 {kind:'secret',pattern:/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|glpat-[\w-]{20,}|npm_[A-Za-z0-9]{30,})/g},
 {kind:'secret',pattern:/\b(?:sk|pk|rk)[-_](?:ant-|proj-|live_|test_)?[A-Za-z0-9_-]{20,}/g,allowed:match=>!/\d/.test(match[0])},
 {kind:'secret',pattern:/\bxox[abeoprs]-[A-Za-z0-9-]{10,}|\bxapp-[A-Za-z0-9-]{10,}/g},
 {kind:'secret',pattern:/https:\/\/(?:hooks\.slack\.com\/(?:services|workflows|triggers)|discord(?:app)?\.com\/api\/webhooks)\/[\w/-]{10,}/g},
 {kind:'secret',pattern:/\bAIza[\w-]{35}|\bya29\.[\w-]{20,}/g},
 {kind:'secret',pattern:/(?<![\w-])eyJ[\w-]{10,2000}\.eyJ[\w-]{10,4000}\.[\w-]{10,}/g},
 {kind:'secret',pattern:/\b(?:Bearer|Authorization["']?\s{0,5}[:=]\s{0,5}["']?(?:Basic|Token))\s{1,5}([\w.~+/=-]{16,500})/gi,allowed:match=>!/\d/.test(match[1]!)},
 {kind:'secret',pattern:/\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@'"<>${}]{1,100}:([^\s/@'"<>${}]{3,200})@/gi,allowed:match=>/^(password|pass|secret|token|x+|\*+|\.+)$/i.test(match[1]!)},
 // A name holding one of these words, given a long value with both letters and digits.
 {kind:'secret',pattern:/(?:(?:api|access|private|auth|encryption|signing)[_-]?key|secret|token|passw(?:or)?d|credential)[\w.-]{0,40}["'\]]{0,2}\s{0,5}(?:=>|[:=])\s{0,5}["'`]?([A-Za-z0-9+/_=-]{20,200})/gi,allowed:match=>!/\d/.test(match[1]!)||!/[A-Za-z]/.test(match[1]!)},
 // At the start of a path, or after a drive letter, a volume, a container's mount or a link's host; not inside a project, as in src/Users/.
 {kind:'home path',pattern:/(?:(?<![\w.])|(?<=(?<![\w.])[A-Za-z])|(?<=\/Volumes\/[^/\n]{1,60})|(?<=\/host_mnt)|(?<=(?<!https?):\/\/[\w.-]{1,100}))\/Users\/([A-Za-z0-9._-]+)/g,allowed:match=>placeholder.test(match[1]!)},
 {kind:'home path',pattern:/(?:(?<![\w.])|(?<=:\/\/file))\/home\/([A-Za-z0-9._-]+)/g,allowed:match=>placeholder.test(match[1]!)},
 {kind:'home path',pattern:/\b[A-Za-z]:[\\/]{1,4}Users[\\/]{1,4}([^\\/\s"'<>%]+)/gi,allowed:match=>placeholder.test(match[1]!)},
 {kind:'home path',pattern:/(?<![\w])-(?:Users|home)-([A-Za-z0-9]+)-/g,allowed:match=>placeholder.test(match[1]!)},
 // Session, conversation and workspace ids are UUIDs. One repeated digit (all zeros, say) is a placeholder.
 {kind:'id',pattern:/(?<![0-9a-f])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-f])/gi,allowed:match=>new Set(match[0].replaceAll('-','').toLowerCase()).size===1},
 {kind:'id',pattern:/\b(?:session|sess|thread|conv)_[A-Za-z0-9]{16,}/g,allowed:match=>!/\d/.test(match[0])},
 {kind:'machine name',pattern:/\b[A-Za-z0-9]+s-(?:MacBook|iMac|Mac-(?:mini|Studio|Pro))[A-Za-z0-9-]*/g},
 {kind:'machine name',pattern:/\b[A-Za-z0-9]+['’]s (?:MacBook|iMac|Mac (?:mini|Studio|Pro))\b/g},
 {kind:'machine name',pattern:/\b[A-Za-z0-9]+-[A-Za-z0-9-]{1,60}\.local\b(?![.\w-])|\b[a-z0-9-]{1,63}\.[a-z0-9-]{1,63}\.ts\.net\b|\b(?:DESKTOP|LAPTOP)-[A-Z0-9]{7}\b/g},
 {kind:'email',pattern:/(?<![\w.%+-])[\w.%+-]{1,64}@((?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24})\b/g,allowed:match=>/^(git|noreply|no-reply)@/i.test(match[0])||/(^|\.)example\.(com|org|net)$|\.(example|test|invalid)$/i.test(match[1]!)},
];

export const secretRules=rules.filter(rule=>rule.kind==='secret');

/** The line an offset is on. Cheap for offsets asked in order, however many there are. */
export function lineAt(text:string):(offset:number)=>number{
 const after=(from:number)=>{const at=text.indexOf('\n',from);return at<0?Infinity:at;};
 const first=after(0);let next=first,last=0,line=1;
 return offset=>{
  if(offset<last){next=first;line=1;}
  last=offset;
  while(next<offset){line++;next=after(next+1);}
  return line;
 };
}

/** localNames are names only this computer knows, such as its host name; the registry has none. */
export function scanText(file:string,input:string,localNames:string[]=[]):Finding[]{
 const text=input.replaceAll('\0',''); // UTF-16 text reads as plain text once its zero bytes are gone.
 const found:Finding[]=[],line=lineAt(text);
 for(const rule of rules)for(const match of text.matchAll(rule.pattern))if(!rule.allowed?.(match))found.push({file,line:line(match.index),kind:rule.kind,text:rule.kind==='secret'?match[0].slice(0,4)+'…':match[0]});
 for(const name of localNames)for(const match of text.matchAll(new RegExp(`(?<![A-Za-z0-9])${name.replace(/[^A-Za-z0-9]/g,'\\$&')}(?![A-Za-z0-9])`,'gi')))found.push({file,line:line(match.index),kind:'machine name',text:match[0]});
 return found.sort((a,b)=>a.line-b.line);
}
