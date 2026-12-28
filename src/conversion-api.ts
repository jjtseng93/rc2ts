// Separate callback sites by receiver and return shape. They are called by
// generated impl objects, keeping the patterns and the conversions in Rust order.
import {substitute} from "./visitor-walker";
import type {Capture} from "./record-repetitions";

export function conversionApi(a:Capture,path:string,span:string){
  const handler=(name:string)=>`function ${name}<T,U>(self:@Substitution,format:Factories["@Case"],a:(fmt:@Format)=>T,escape:Factories["@Escape"],b:(pos:Pos)=>U):T|U{
    if(format!==self.variants.@Case || escape!==self.variants.@Escape)throw Error("unexpected pattern");
    const value=self.parts;
    return value.tag===0?a(value.fmt):b(value.pos);
}`;
  const binding=(name:string)=>`    ${name}<T>(src:Option<str>,fn:(value:string)=>Option<T>):Option<T>{
        return src===None?None:fn(src.to_string());
    },`;
  return substitute(String.raw`import {type usize,type u16,type bool,type Option,type Result,None,Ok,Some} from "$rc2ts/compat";
import {Utf8View as str, ScalarChar as char} from "$rc2ts/flow";
import { InnerSpan } from ${JSON.stringify(span)};
import type { @Substitution,@Substitutions,@Format,@Num } from ${JSON.stringify(path)};
export {type usize,type u16,type bool,type Option,type Result,str,char,InnerSpan};
export {Some,None,then_some,Ok,Err} from "$rc2ts/compat";
export const Stop=Symbol("None");
export namespace std {
    export namespace fmt {
        export const Error=new globalThis.Error("fmt::Error");
        export type Result=import("$rc2ts/compat").fmt.Result;
    }
}
export type String=string;
export namespace String {
    export class Buffer {
        private value="";
        push(s:string){this.value+=s;}
        push_str(s:string){this.value+=s;}
        write_str(s:string):std.fmt.Result{this.value+=s;return Ok(undefined);}
        to_string(){return this.value;}
    }
    export function with_capacity(cap:usize){
        if(!Number.isSafeInteger(cap)||cap<0)throw RangeError("string capacity");
        return new Buffer();
    }
}
export function byte_len(s:string){return Buffer.byteLength(s);}
export function write(s:String.Buffer,style:string,n?:u16):std.fmt.Result{
    return s.write_str(n===undefined?style:style.replace(/\{[A-Za-z_0-9]*\}/,globalThis.String(n)));
}
export function format(style:string,arg:string){
    return style.replace(/\{[A-Za-z_0-9]*\}/,()=>arg);
}
export function is_some<T>(x:Option<T>):x is T{return x!==None;}
export const and_then={
${["start","width","precision"].map(binding).join("\n")}
};
class Parsed{
    constructor(readonly value:Option<u16>){}
    ok(){return this;}
    map_arg<T>(f:(n:u16)=>T):Option<T>{return this.value===None?None:f(this.value);}
    map_num<T>(f:(n:u16)=>T):Option<T>{return this.value===None?None:f(this.value);}
}
export function parse(s:string){
    const n=Number(s);
    return new Parsed(/^\+?[0-9]+$/.test(s)&&n<=65535?n:None);
}

type Pos=[usize,usize];
type F={@Case:@Format,@Escape:Pos};
type N={@Literal:u16,@Arg:u16,@Next:null};
export type Variant<T extends F|N> = T extends F ? SubValue<T> : T extends N ? NumValue<T> : never;

interface Display {
    to_string_fn(self:@Substitution):string;
}
interface Methods {
    @pos_fn(self:@Substitution):InnerSpan;
    @set_fn(self:@Substitution,start:usize,end:usize):void;
    @trans_fn(self:@Substitution):Result<string,Option<string>>;
}
interface Factories {
    @Case(value:@Format):@Substitution;
    @Escape(pos:Pos):@Substitution;
}
class SubValue<T extends F> {
    constructor(private readonly show:Display,private readonly ops:Methods,readonly variants:Factories,
        readonly parts:{tag:0,fmt:T["@Case"]}|{tag:1,pos:T["@Escape"]}){}
    to_string():string{return this.show.to_string_fn(this);}
    @position():InnerSpan{return this.ops.@pos_fn(this);}
    @set_position(start:usize,end:usize){this.ops.@set_fn(this,start,end);}
    @translate():Result<string,Option<string>>{return this.ops.@trans_fn(this);}
}
function create(show:Display,ops:Methods){
    const variants:Factories={
        @Case(fmt){return new SubValue(show,ops,variants,{tag:0,fmt});},
        @Escape(pos){return new SubValue(show,ops,variants,{tag:1,pos});}
    };
    return variants;
}

interface CountMethods {
    @from_str(s:string,arg:Option<str>):Option<@Num>;
    @numTranslate(self:@Num,s:String.Buffer):std.fmt.Result;
}
interface Counts {
    @Literal(n:u16):@Num;
    @Arg(n:u16):@Num;
    @Next:@Num;
    @from_str(s:string,arg:Option<str>):Option<@Num>;
}
class NumValue<T extends N> {
    constructor(private readonly ops:CountMethods,readonly tag:0|1|2,readonly n:T["@Literal"]|T["@Arg"]|T["@Next"]){}
    @numTranslate(s:String.Buffer):std.fmt.Result{return this.ops.@numTranslate(this,s);}
}
function numbers(ops:CountMethods):Counts {
    return {
        @Literal(n){return new NumValue(ops,0,n);},
        @Arg(n){return new NumValue(ops,1,n);},
        @Next:new NumValue(ops,2,None),
        @from_str(s,arg){return ops.@from_str(s,arg);}
    };
}
function count(self:@Num,num:Counts["@Literal"],a:(n:u16)=>std.fmt.Result,arg:Counts["@Arg"],b:(n:u16)=>std.fmt.Result,
    next:@Num,c:()=>std.fmt.Result):std.fmt.Result{
    if(self.n===None)return c();
    if(self.tag===0)return a(self.n);
    return b(self.n);
}
export interface Translate {
    @fmtTranslate():Result<string,Option<string>>;
}
function spec(ops:{@fmtTranslate(self:@Format):Result<string,Option<string>>}){
    return (i:Omit<@Format,"@fmtTranslate">):@Format=>({
        span:i.span, parameter:i.parameter, flags:i.flags, width:i.width, precision:i.precision,
        length:i.length, type_:i.type_, position:i.position,
        @fmtTranslate(){return ops.@fmtTranslate(this);}
    });
}

type MatchRow=[string[],[Option<string>,bool,bool]];
function conversion(spec:string,...arms:MatchRow[]):[Option<string>,bool,Option<bool>]{
    for(const [keys,result] of arms)if(keys.includes(spec))return result;
    return [None,false,None];
}
${["to_string","position","position_mut","translate"].map(handler).join("\n")}
export const match={str:to_string,pos:position,pos_mut:position_mut,result:translate,num:count,type:conversion};
export interface Iterator {
    next():Option<@Substitution>;
    size_hint():[usize,Option<usize>];
}
interface IterMethods {
    next_fn(self:@Substitutions):Option<@Substitution>;
    size_hint_fn(self:@Substitutions):[usize,Option<usize>];
}
class DirectiveIter implements @Substitutions {
    constructor(private readonly ops:IterMethods,public @src:str,public @offset:usize){}
    next(){return this.ops.next_fn(this);}
    size_hint(){return this.ops.size_hint_fn(this);}
}
function Iterator(ops:IterMethods){
    return (init:{@src:str,@offset:usize}):@Substitutions=>new DirectiveIter(ops,init.@src,init.@offset);
}

export const impl={
    ToString(show:Display,init:(d:Display)=>Factories){return init(show);},
    @Substitution(ops:Methods){return (show:Display)=>create(show,ops);},
    @Format:spec, @Num:numbers, Iterator
};

export type pair<A,B> = {part:A,rest:B};
export function pair<A,B>(part:A,rest:B):pair<A,B>{return {part,rest};}
`,a).replaceAll("$rc2ts","@rc2ts");
}
