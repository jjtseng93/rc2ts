// rustc_literal_escaper is external to compiler/. Decode Rust cooked strings
// without interpreting JS-only escapes or changing unescaped UTF-8 text.
function hex(c:number){
  if(c>=48 && c<=57)return c-48;
  if(c>=65 && c<=70)return c-55;
  if(c>=97 && c<=102)return c-87;
  throw SyntaxError("invalid hex digit");
}
export function decodeRustString(s:string){return decode(s,false);}

// Keep both byte-string forms available before a Rust lexer has been
// generated. The file formatter also depends on the generated lexer.
export function byteString(token:string){
  if(token.startsWith('b"')&&token.endsWith('"'))return decodeRustBytes(token.slice(2,-1));
  const raw=/^br(#{0,255})"([\s\S]*)"\1$/.exec(token);
  if(!raw)return;
  if(/[^\x00-\x7f]/.test(raw[2]))throw SyntaxError("non-ASCII raw byte string");
  return raw[2];
}

// A cooked byte string admits escaped bytes up to 0xff but no literal
// non-ASCII scalar or Unicode escape. Each output code unit is one byte.
export function decodeRustBytes(s:string){
  if(/[^\x00-\x7f]/.test(s))throw SyntaxError("non-ASCII byte string");
  return decode(s,true);
}
function decode(s:string,bytes:boolean){
  let out="",start=0;
  for(let i=0;i<s.length;){
    const next=s.indexOf("\\",i);
    if(next<0)break;
    out+=s.slice(start,next);
    i=next+1;
    const escape=s[i++];
    switch(escape){
      case "n":out+="\n";break;
      case "t":out+="\t";break;
      case "r":out+="\r";break;
      case "0":out+="\0";break;
      case "\\":case "'":case '"':out+=escape;break;
      case "\n":
        while(i<s.length && (s[i]===" " || s[i]==="\t" || s[i]==="\r" || s[i]==="\n"))i++;
        break;
      case "x":{
        const byte=hex(s.charCodeAt(i++))*16+hex(s.charCodeAt(i++));
        if(!bytes&&byte>127)throw SyntaxError("non-ASCII hex escape");
        out+=String.fromCharCode(byte);
        break;
      }
      case "u":{
        if(bytes)throw SyntaxError("Unicode escape in byte string");
        if(s[i++]!=="{")throw SyntaxError("missing Unicode escape brace");
        let cp=0,digits=0;
        while(i<s.length && s[i]!=="}"){
          if(s[i]==="_" && digits){i++;continue;}
          cp=cp*16+hex(s.charCodeAt(i++));
          digits++;
          if(digits>6)throw SyntaxError("Unicode escape too long");
        }
        if(!digits || s[i++]!=="}" || cp>0x10ffff || (cp>=0xd800 && cp<=0xdfff))
          throw SyntaxError("invalid Unicode scalar");
        out+=String.fromCodePoint(cp);
        break;
      }
      default:throw SyntaxError("invalid Rust escape");
    }
    start=i;
  }
  return out+s.slice(start);
}
