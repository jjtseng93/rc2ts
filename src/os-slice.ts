import {Chars} from "./compat";
import {env} from "./host-exec";
import {Option} from "./std-checked";
import {text} from "./host-text";

// The immutable UTF-8 view can share an owned JS string. Offsets in str
// operations are bytes. In particular get(i..i+1) fails for non-ASCII.
class Word {
  constructor(private readonly value:string){}
  len(){return Number(Buffer.byteLength(this.value));}
  starts_with(prefix:Word){return this.value.startsWith(prefix.value);}
  to_string(){return this.value;}
  to_owned(){return this;}
  split_once(separator:string){return Option(text.split_once(this.value,separator));}
  get(from:number,to:number){
    const cursor=new Chars(this.value);
    try{
      cursor.advance_bytes(from);
      const start=cursor.utf16_offset();
      cursor.advance_bytes(to-from);
      return this.value.slice(start,cursor.utf16_offset());
    }catch(e){if(e instanceof RangeError)return null;throw e;}
  }
  slice(from:number){
    const part=this.get(from,this.len());
    if(part===null)throw RangeError("not a UTF-8 boundary");
    return new Word(part);
  }
}
class WordSlice {
  constructor(private readonly words:readonly string[]){}
  iter(){return this;}
  find(predicate:(word:Word)=>boolean){
    for(const value of this.words){
      const word=new Word(value);
      if(predicate(word))return word;
    }
    return null;
  }
  contains(value:string){return this.words.includes(value);}
}
export const ArgSlice={slice(words:readonly string[]){return new WordSlice(words);}};
class Argument {
  constructor(private readonly value:string){}
  to_string_lossy(){return new Word(this.value.toWellFormed());}
}
class Mapped<T> {
  private i=0;
  constructor(private readonly words:string[],private readonly f:(arg:Argument)=>T){}
  next(){return this.i<this.words.length?this.f(new Argument(this.words[this.i++])):null;}
}
export function args_os(){
  const words=env.args_os().collect();
  return {map<T>(f:(arg:Argument)=>T){return new Mapped(words,f);}};
}
// This carrier never shares the Option methods used by unrelated object
// payloads. Keep an empty environment value distinct from a missing key.
class OsVariable {
  constructor(readonly value:string|null){}
  is_some(){return this.value!==null;}
}
export const os={env:{args_os,var_os(name:string){return new OsVariable(env.var_os(name)??null);}}};
