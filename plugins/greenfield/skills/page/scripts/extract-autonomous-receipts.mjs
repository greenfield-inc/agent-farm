import {readFileSync,realpathSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const start='===RECEIPT_JSON_START===',end='===RECEIPT_JSON_END===';

export function readCapture(file){
  const bytes=readFileSync(file);
  const utf16=bytes[0]===0xff && bytes[1]===0xfe || bytes[1]===0;
  return new TextDecoder(utf16?'utf-16le':'utf-8',{fatal:true}).decode(bytes);
}

function extract(file){
  const stream=readCapture(file);
  const chunks=[];
  for(const line of stream.split('\n')){
    if(!line.trim())continue;
    const event=JSON.parse(line);
    if(event.type==='text' && typeof event.part?.text==='string')chunks.push(event.part.text);
  }
  const text=chunks.join('');
  const from=text.indexOf(start),to=text.indexOf(end);
  if(from<0 || to<from+start.length || from!==text.lastIndexOf(start) || to!==text.lastIndexOf(end))
    throw new Error('Expected exactly one ordered pair of receipt markers');
  const receipt=JSON.parse(text.slice(from+start.length,to));
  if(!receipt || typeof receipt!=='object' || Array.isArray(receipt))
    throw new Error('Expected a receipt object');
  return receipt;
}

if(import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href){
  const files=process.argv.slice(2);
  const receipts=(files.length?files:[0]).map(extract);
  console.log(JSON.stringify(receipts.length===1?receipts[0]:{receipts},null,2));
}
