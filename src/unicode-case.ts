// The JS runtime has full upper/lower case mapping and Unicode categories,
// but lacks a titlecase operation. Use the exceptions from Rust core's
// unicode/unicode_data.rs, TITLECASE_LUT (Unicode 18), then its uppercase
// fallback. One scalar may produce multiple output scalars.
function titlecase(c:string){
  const cp=c.codePointAt(0)!;
  if(cp<0xb5)return c.toUpperCase();
  if(cp>=0x1c4&&cp<=0x1cc)return String.fromCodePoint(cp-(cp-0x1c4)%3+1);
  if(cp>=0x1f1&&cp<=0x1f3)return "ǲ";
  if(cp>=0x10d0&&cp<=0x10fa||cp>=0x10fd&&cp<=0x10ff)return c;
  if(cp>=0x1f80&&cp<=0x1faf)return String.fromCodePoint(cp|8);
  switch(c){
    case "ᾳ":case "ᾼ":return "ᾼ";
    case "ῃ":case "ῌ":return "ῌ";
    case "ῳ":case "ῼ":return "ῼ";
    case "ß":case "\u{1df95}":return "Ss";
    case "և":return "Եւ";
    case "ᾲ":return "\u1fba\u0345";
    case "ᾴ":return "\u0386\u0345";
    case "ᾷ":return "\u0391\u0342\u0345";
    case "ῂ":return "\u1fca\u0345";
    case "ῄ":return "\u0389\u0345";
    case "ῇ":return "\u0397\u0342\u0345";
    case "ῲ":return "\u1ffa\u0345";
    case "ῴ":return "\u038f\u0345";
    case "ῷ":return "\u03a9\u0342\u0345";
    case "ﬀ":return "Ff";
    case "ﬁ":return "Fi";
    case "ﬂ":return "Fl";
    case "ﬃ":return "Ffi";
    case "ﬄ":return "Ffl";
    case "ﬅ":case "ﬆ":return "St";
    case "ﬓ":return "Մն";
    case "ﬔ":return "Մե";
    case "ﬕ":return "Մի";
    case "ﬖ":return "Վն";
    case "ﬗ":return "Մխ";
    default:return c.toUpperCase();
  }
}

class Scalar{
  constructor(private readonly c:string){}
  to_lowercase(){return this.c.toLowerCase();}
  to_uppercase(){return this.c.toUpperCase();}
  to_titlecase(){return titlecase(this.c);}
  is_titlecase(){return /\p{Lt}/u.test(this.c);}
  is_uppercase(){return /\p{Uppercase}/u.test(this.c);}
  is_lowercase(){return /\p{Lowercase}/u.test(this.c);}
}
export type scalar=string;
export function scalar(c:scalar){return new Scalar(c);}

export function trim_matches(s:string,ch:scalar){
  if(!ch)throw RangeError("expected a scalar");
  let start=0,end=s.length;
  while(start<end&&s.startsWith(ch,start))start+=ch.length;
  while(start<end&&s.endsWith(ch,end))end-=ch.length;
  return s.slice(start,end);
}

export function last(s:string){
  if(!s.length)throw Error("called unwrap on None");
  const c=s.charCodeAt(s.length-1);
  return s.slice(c>=0xdc00&&c<=0xdfff?-2:-1);
}
