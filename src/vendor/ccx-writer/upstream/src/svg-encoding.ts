import {ValueError} from './errors.js';
import {XmlParseError} from './xml-error.js';

/** Decode XML's byte-order mark and encoding declaration before parsing SVG. */
export function decodeSvgBytes(input:Uint8Array):string {
  const bytes=Buffer.from(input.buffer,input.byteOffset,input.byteLength);
  let encoding='utf-8',detected='',offset=0;
  if(bytes.length>=4&&(bytes.readUInt32BE(0)===0x0000feff||bytes.readUInt32BE(0)===0xfffe0000))throw new XmlParseError('UTF-32 XML is not supported by the reference parser');
  if(bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf){encoding=detected='utf-8';offset=3;}
  else if(bytes[0]===0xfe&&bytes[1]===0xff){encoding=detected='utf-16be';offset=2;}
  else if(bytes[0]===0xff&&bytes[1]===0xfe){encoding=detected='utf-16le';offset=2;}
  else if(bytes[0]===0&&bytes[1]===0x3c){encoding=detected='utf-16be';}
  else if(bytes[0]===0x3c&&bytes[1]===0){encoding=detected='utf-16le';}
  let prefix:string;
  try {prefix=detected.startsWith('utf-16')?new TextDecoder(encoding).decode(bytes.subarray(offset,offset+512)):bytes.subarray(offset,offset+512).toString('latin1');}
  catch {throw new XmlParseError('Invalid XML encoding');}
  const declared=/^<\?xml\s[^?]*\bencoding\s*=\s*(['"])([A-Za-z][A-Za-z0-9._-]*)\1/.exec(prefix)?.[2].toLowerCase().replace(/_/g,'-');
  if(declared){
    if(declared==='utf16')throw new ValueError('multi-byte encodings are not supported');
    const utf16=['utf-16','utf-16le','utf-16be'].includes(declared);
    if(detected.startsWith('utf-16')&&!utf16||!detected.startsWith('utf-16')&&utf16)throw new XmlParseError('encoding specified in XML declaration is incorrect');
    if(!detected.startsWith('utf-16'))encoding=declared;
  }
  const data=bytes.subarray(offset);
  try {
    if(['iso-8859-1','iso8859-1','latin1','latin-1','l1'].includes(encoding))return data.toString('latin1');
    if(['ascii','us-ascii'].includes(encoding)){if(data.some(v=>v>127))throw new Error();return data.toString('ascii');}
    if(['cp1252','windows-1252','windows1252'].includes(encoding)){
      if(data.some(v=>[0x81,0x8d,0x8f,0x90,0x9d].includes(v)))throw new Error();
      encoding='windows-1252';
    }
    // Expat's unknown-encoding callback supports single-byte codec tables only.
    if(/^(?:shift[-_]?jis|sjis|euc|gb|big5|iso-2022|utf-32)/i.test(encoding))throw new ValueError('multi-byte encodings are not supported');
    return new TextDecoder(encoding,{fatal:true}).decode(data);
  } catch(error) {if(error instanceof ValueError)throw error;throw new XmlParseError(`Cannot decode XML encoding ${JSON.stringify(encoding)}`);}
}
