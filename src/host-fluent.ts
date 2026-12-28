// Native adapter for fluent-bundle's single inline resource, English
// selectors and the string functions used by compiler diagnostics.
import type {DiagArgMap} from "./host-diagnostics";
type Value=string|number;
export type DiagArgName=string;
export type DiagArg<L>=[DiagArgName,Value];
export type IntoDiagArg=string|boolean|number|bigint;
export const IntoDiagArg={
  into_diag_arg(value:IntoDiagArg):Value{
    if(typeof value==="number"&&!Number.isSafeInteger(value))throw RangeError("integer diagnostic argument");
    if(typeof value==="number"||typeof value==="bigint"){
      if(value>=-2147483648&&value<=2147483647)return Number(value);
    }
    return String(value);
  }
};
export interface ArgIterator<T> extends Iterable<T>{size_hint():readonly [number,number|null]}
class Entries{
  constructor(private args:DiagArgMap){}
  size_hint():readonly [number,number]{return [this.args.size,this.args.size];}
  [Symbol.iterator](){return this.args.entries();}
}
export function diag_iter(args:DiagArgMap){return new Entries(args);}
export class FluentArgs<L>{
  private args=new Map<string,Value>();
  static new(){return new FluentArgs<"static">();}
  static with_capacity(n:number){
    if(!Number.isSafeInteger(n)||n<0)throw RangeError("invalid FluentArgs capacity");
    return FluentArgs.new();
  }
  set(key:string,value:Value){
    if(typeof value!=="string"&&(typeof value!=="number"||!Number.isInteger(value)||value<-2147483648||value>2147483647))
      throw RangeError("expected a string or i32 Fluent value");
    this.args.set(key,value);
  }
  get(key:string){return this.args.get(key);}
}
export function langid(value:string){
  if(value!=="en-US")throw RangeError("unsupported diagnostic locale");
  return value;
}
class Resource{
  constructor(private result:FluentResource|null){}
  unwrap(){if(!this.result)throw SyntaxError("missing Fluent resource");return this.result;}
}
class SourceText{constructor(private source:string){} unwrap(){return this.source;}}
class Checked<T>{
  constructor(private data:T|null,private error="missing Fluent value"){}
  expect(msg:string){
    if(this.data===null)throw Error(msg);
    return this.data;
  }
  unwrap():T{return this.expect(this.error);}
}
export const FluentValue={
  isString(value:Value|undefined){return typeof value==="string";},
  Error:null,
};
type Func=(args:readonly Value[],named:ReadonlyMap<string,Value>)=>Value|null;
export namespace bundle {
  export interface FluentBundle<R,M>{
    add_function(id:string,fn:Func):Checked<boolean>;
  }
}
export class FluentResource{
  private constructor(readonly id:string,readonly text:string){}
  static try_new(src:string){
    const m=/^([A-Za-z][\w-]*) *= *([\s\S]*)\n$/.exec(src);
    if(!m)throw SyntaxError("invalid Fluent resource");
    const raw=m[2],id=m[1];
    if(typeof raw!=="string"||typeof id!=="string")throw SyntaxError("malformed Fluent resource");
    const text=raw.replaceAll("\r\n","\n").trimEnd();
    if(!text||text.includes("\r"))throw SyntaxError("empty or invalid diagnostic message");
    return new Resource(new FluentResource(id,text));
  }
  value(){return new SourceText(this.text);}
}
export class FluentBundle{
  private resource:FluentResource|null=null;
  private functions=new Map<string,Func>();
  private isolate=true;
  static new(locales:string[]){
    if(locales.length!==1||locales[0]!=="en-US")throw RangeError("expected English diagnostics");
    return new FluentBundle();
  }
  set_use_isolating(enabled:boolean){this.isolate=enabled;}
  add_resource(res:FluentResource){
    if(this.resource)return new Checked<boolean>(null,"duplicate resource");
    this.resource=res;
    return new Checked(true);
  }
  get_message(id:string){return new Resource(this.resource?.id===id?this.resource:null);}
  add_function(id:string,fn:Func){
    if(this.functions.has(id)||this.resource?.id===id)return new Checked<boolean>(null,"duplicate Fluent function");
    this.functions.set(id,fn);
    return new Checked(true);
  }
  format_pattern(text:string,args:FluentArgs<"static">,errs:string[]){
    if(this.isolate)throw Error("inline diagnostics require non-isolating Fluent");
    return new Pattern(text,args,errs,this.functions).read();
  }
}

// Parse nested select expressions even in unselected arms. Only selected
// arms can resolve variables or call functions. All slices are at ASCII
// delimiters, so no split can bisect a UTF-16 surrogate pair.
class Pattern{
  private at=0;
  private count=0;
  constructor(private text:string,private args:FluentArgs<"static">,private errs:string[],private functions:Map<string,Func>){}
  private take(literal:string){
    if(!this.text.startsWith(literal,this.at))return false;
    this.at+=literal.length;
    return true;
  }
  private require(s:string){
    if(!this.take(s))throw SyntaxError("expected "+s+" in Fluent message at "+this.at);
  }
  private space(){
    while(this.take(" ")||this.take("\n")){}
  }
  private name(){
    const start=this.at;
    if(!/[A-Za-z]/.test(this.text.charAt(this.at)))throw SyntaxError("expected Fluent name");
    do this.at++;while(/[a-zA-Z0-9_-]/.test(this.text.charAt(this.at)));
    return this.text.slice(start,this.at);
  }
  private literal(){
    let result="";
    while(!this.take('"')){
      if(this.at===this.text.length||this.take("\n"))throw SyntaxError("unclosed Fluent literal");
      if(!this.take("\\")){result+=this.text[this.at++];continue;}
      if(this.take('"'))result+='"';
      else if(this.take("\\"))result+="\\";
      else{
        const width=this.take("u")?4:this.take("U")?6:0;
        const hex=this.text.slice(this.at,this.at+width);
        if(hex.length!==width||!/^[a-fA-F0-9]+$/.test(hex))throw SyntaxError("invalid Fluent escape");
        const code=parseInt(hex,16);
        result+=String.fromCodePoint(code>0x10ffff||(code>=0xd800&&code<=0xdfff)?0xfffd:code);
        this.at+=width;
      }
    }
    return result;
  }
  private number(){
    const start=this.at;
    this.take("-");
    const digits=this.at;
    while(/[0-9]/.test(this.text.charAt(this.at)))this.at++;
    if(this.at===digits)throw SyntaxError("expected Fluent number");
    const n=Number(this.text.slice(start,this.at));
    if(!Number.isSafeInteger(n))throw RangeError("expected a safe integer in a diagnostic");
    return n;
  }
  private expression(live:boolean,depth:number):Value{
    if(depth>100)throw SyntaxError("Fluent expression depth");
    if(this.take("$")){
      const key=this.name();
      if(!live)return "";
      const v=this.args.get(key);
      if(v!==undefined)return v;
      this.errs.push("unknown Fluent variable $"+key);
      return "";
    }
    if(this.take('"'))return this.literal();
    if(/[-0-9]/.test(this.text.charAt(this.at)))return this.number();
    const name=this.name();
    this.require("(");
    const values:Value[]=[];
    this.space();
    while(!this.take(")")){
      values.push(this.expression(live,depth+1));
      this.space();
      if(!this.take(",")){this.require(")");break;}
      this.space();
    }
    if(!live)return "";
    const fn=this.functions.get(name);
    const value=fn?fn(values,new Map()):null;
    if(value!==null)return value;
    this.errs.push("invalid Fluent function "+name);
    return "";
  }
  private place(live:boolean,depth:number):string{
    if(live&&++this.count>100)throw RangeError("too many Fluent placeables");
    this.space();
    const selector=this.expression(live,depth);
    this.space();
    if(this.take("}"))return String(selector);
    this.require("->");
    while(this.take(" ")){}
    this.require("\n");
    const options:number[]=[];
    let fallback=-1,chosen=-1;
    this.space();
    while(!this.take("}")){
      if(this.take("*")){
        if(fallback>=0)throw SyntaxError("duplicate default variant");
        fallback=options.length;
      }
      this.require("[");
      const key=/[-0-9]/.test(this.text.charAt(this.at))?this.number():this.name();
      this.require("]");
      this.space();
      const plural=typeof selector==="number"&&Object.is(Math.abs(Number(selector))===1?"one":"other",key);
      if(chosen<0&&(Object.is(key,selector)||plural))chosen=options.length;
      options.push(this.at);
      this.pattern(false,depth);
    }
    if(fallback<0)throw SyntaxError("missing default Fluent variant");
    if(!live)return "";
    const end=this.at;
    this.at=options[chosen<0?fallback:chosen];
    const result=this.pattern(true,depth);
    this.at=end;
    return result;
  }
  private pattern(live:boolean,depth:number){
    const lines:string[]=[];
    let indent=Infinity,tail=0;
    for(;;){
      const start=this.at;
      let line="";
      while(this.at<this.text.length&&this.text[this.at]!=="\n"&&this.text[this.at]!=="}"){
        if(this.take("{"))line+=this.place(live,depth+1);
        else line+=this.text[this.at++];
      }
      if(this.at===start&&!lines.length)throw SyntaxError("empty Fluent pattern");
      tail=0;
      while(this.text[this.at-1-tail]===" ")tail++;
      lines.push(line);
      if(!this.take("\n"))break;
      const before=this.at;
      while(this.take(" ")){}
      if(depth&&(this.text[this.at]==="}"||this.text.startsWith("*[",this.at)||this.text[this.at]==="["))break;
      if(this.at<this.text.length&&this.text[this.at]!=="\n"){
        if(this.at===before&&this.text[this.at]!=="{")throw SyntaxError("unexpected Fluent entry");
        indent=Math.min(indent,this.at-before);
      }
      this.at=before;
    }
    let result="";
    for(let i=0;i<lines.length;i++){
      const item=lines[i];
      if(typeof item!=="string")throw SyntaxError("invalid Fluent line");
      let part=i?item.slice(indent):item;
      if(i===lines.length-1&&tail)part=part.slice(0,-tail);
      if(i)result+="\n";
      result+=part;
    }
    return result;
  }
  read(){

    const result=this.pattern(true,0);
    if(this.at!==this.text.length)throw SyntaxError("unmatched Fluent brace");
    return result;
  }
}
