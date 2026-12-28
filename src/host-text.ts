export const text={
  trim(text:string){
    // ECMAScript additionally trims U+FEFF and omits U+0085. All Unicode
    // White_Space scalars currently fit in one UTF-16 code unit.
    if(!text.includes("\u0085")&&!text.includes("\uFEFF"))return text.trim();
    let lo=0,hi=text.length;
    while(lo<hi&&/\p{White_Space}/u.test(text[lo]))lo++;
    while(lo<hi&&/\p{White_Space}/u.test(text[hi-1]))hi--;
    return text.slice(lo,hi);
  },
  split_once(text:string,pattern:string):[string,string]|null{
    const i=text.indexOf(pattern);
    return i<0?null:[text.slice(0,i),text.slice(i+pattern.length)];
  },
};

// In a chain ending in all(), consume only through the first failure.
// The compiler admits nonempty literal separators; indexOf can never
// split an astral scalar in well-formed UTF-8 input with those separators.
class Parts {
  private offset=0;
  constructor(private source:string,private sep:string){
    if(!sep.length)throw TypeError("expected a nonempty separator");
  }
  next():TextView|null{
    const start=this.offset;
    if(start>this.source.length)return null;
    const i=this.source.indexOf(this.sep,start);
    this.offset=i<0?this.source.length+1:i+this.sep.length;
    return new TextView(this.source.slice(start,i<0?this.source.length:i));
  }
  collect(){
    const result:TextView[]=[];
    for(let row=this.next();row!==null;row=this.next())result.push(row);
    return result;
  }
  map<T>(fn:(s:TextView)=>T){return new MappedParts(this,fn);}
}
class MappedParts<T>{
  constructor(private parts:Parts,private fn:(s:TextView)=>T){}
  all(test:(n:T)=>boolean){
    for(let row=this.parts.next();row!==null;row=this.parts.next())if(!test(this.fn(row)))return false;
    return true;
  }
}
export class TextView {
  constructor(readonly value:string){}
  is_empty(){return this.value.length===0;}
  split(separator:string){return new Parts(this.value,separator);}
  contains(part:TextView){return this.value.includes(part.value);}
  trim(){return new TextView(text.trim(this.value));}
  to_string(){return new TextView(this.value);}
  into(){return new MessageError(this.value);}
}
export function formatCapture(pattern:string,arg:TextView|{debug():string}){
  const start=pattern.indexOf("{"),end=pattern.indexOf("}",start);
  if(start<0||end<0)throw TypeError("expected a single capture");
  const value=arg instanceof TextView?arg.value:arg.debug();
  return new TextView(pattern.slice(0,start)+value+pattern.slice(end+1));
}

// String::into for Box<dyn Error> displays the text verbatim.
export class MessageError {
  constructor(readonly message:string){}
  toString(){return this.message;}
}
