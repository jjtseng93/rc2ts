// Typed glue for borrowed services and data-structure adapters. Separate
// allocation sites preserve the element type of each Rust iterator chain.
interface SelectionInputs{
  enums:string;basic:string[];wildcard:string[];tree:string;tags:string;parser:string;builtin:string;source:string;
}
const cursor=(name:string)=>`export class ${name}<T>{
 chain(other:${name}<T>){for(const item of other.items)this.items.push(item);return this}
 private index=0
 constructor(private items:T[]){}
 [Symbol.iterator](){return this}
 next():IteratorResult<T>{
   if(this.index>=this.items.length)return {done:true,value:undefined}
   return {done:false,value:this.items[this.index++]}
 }
}`;
const mapped=(name:string,cursor:string)=>`export class ${name}<T>{
 constructor(private entries:T[]){}
 map<R>(f:(v:T)=>R){const r:R[]=[];for(const v of this.entries)r.push(f(v));return new ${cursor}(r)}
}`;

export function selectionBindings(predicate:string,d:SelectionInputs){
  return `import type {${predicate}} from "${d.source}";
import {CfgEntry} from "${d.tree}";
import {Self as Tags} from "${d.tags}";
import type {Parser as Rhs} from "${d.parser}";
import {UNREACHABLE_CFG_SELECT_PREDICATES} from "${d.builtin}";
import {Token,AttrStyle,Recovery,Span,type Session,type Features,type AttributeTemplate as Template} from "@rc2ts/expand/parser";
import {type TokenStream} from "@rc2ts/expand";
export {token,sym,Some,None} from "@rc2ts/expand";
export {exp} from "@rc2ts/expand/parser";
export {CfgEntry,Token,Tags,UNREACHABLE_CFG_SELECT_PREDICATES,Span,AttrStyle,Recovery,type TokenStream,type Session,type Features};
export type NodeId=number
export type Option<T>=T|null
export type Symbol=string
export type bool=boolean
// Keep the payload allocation sites of independent iterator chains
// distinct. In particular, breaking out of a predicate traversal must
// leave the cursor positioned at the first as yet unvisited item.
${cursor("Iterator")}
${cursor("Cursor")}
export class Vec<T>{
 private items:T[]=[]
 push(item:T){this.items.push(item)}
 iter(){return new First(this.items)}
 iter_mut(){return this.items}
 into_iter(){return new Iterator(this.items.splice(0))}
 as_slice(){return this.items}
 remove(index:number){return this.items.splice(index,1)[0]}
}
export class Tail<T>{
 private items:T[]=[]
 push(item:T){this.items.push(item)}
 iter(){return new Rest(this.items)}
 into_iter(){return new More(this.items.splice(0))}
 as_slice(){return this.items}
}
class Taken<T>{
 constructor(private value:Option<T>){}
 map<R>(f:(v:T)=>R){return this.value===null?null:f(this.value)}
}
${["Read","First","Rest"].map(name=>mapped(name,"Cursor")).join("\n")}
${["Drain","More"].map(name=>mapped(name,"Iterator")).join("\n")}
export class Slot<T>{
 static new<T>(){return new Slot<T>()}
 private value:Option<T>=null
 take(){const value=this.value;this.value=null;return new Taken(value)}
 is_none(){return this.value===null}
 insert(value:T){this.value=value}
 peek(){return this.value===null?[]:[this.value]}
 as_ref(){return new Read(this.peek())}
 into_iter(){const values=this.peek();this.value=null;return new Drain(values)}
}
export class FxHashMap<K,V>{
 private m=new Map<K,V>()
 static default<K,V>(){return new FxHashMap<K,V>()}
 insert(k:K,v:V){const old=this.m.get(k);this.m.set(k,v);return old===undefined?null:old}
}
export type Branch<T extends [unknown,TokenStream,Span]>={cfg:T[0],tts:T[1],span:T[2]}
class Row{constructor(readonly cfg:CfgEntry,readonly tts:TokenStream,readonly span:Span){}}
export function row(cfg:CfgEntry,tts:TokenStream,span:Span){return new Row(cfg,tts,span)}
class Wild{constructor(readonly cfg:Token,readonly tts:TokenStream,readonly span:Span){}}
export function wild(cfg:Token,tts:TokenStream,span:Span){return new Wild(cfg,tts,span)}
class Dead{constructor(readonly cfg:${predicate},readonly tts:TokenStream,readonly span:Span){}}
export function dead(cfg:${predicate},tts:TokenStream,span:Span){return new Dead(cfg,tts,span)}
// Token is Copy. Config entries own recursive children and mutable spans.
export class Predicate<P extends {Cfg:[CfgEntry];Wildcard:[Token]}>{
 protected constructor(readonly cfg_entry:Option<P["Cfg"][0]>,readonly token:Option<P["Wildcard"][0]>){}
 static Cfg(this:typeof ${predicate},entry:CfgEntry):${predicate}{return new this(entry,null)}
 static Wildcard(this:typeof ${predicate},t:Token):${predicate}{return new this(null,t)}
 static clone(this:typeof ${predicate},v:${predicate}):${predicate}{
    return v.cfg_entry?this.Cfg(v.cfg_entry.clone()):this.Wildcard(v.token!)
 }
}
export function match<T>(self:${predicate},arms:{Cfg(v:CfgEntry):T;Wildcard(t:Token):T}){
 return self.cfg_entry?arms.Cfg(self.cfg_entry):arms.Wildcard(self.token!)
}
export class Evaluation{
 private constructor(readonly tag:"True"|"False",readonly reason:Option<CfgEntry>){}
 static yes(){return new Evaluation("True",null)}
 static no(reason:CfgEntry){return new Evaluation("False",reason)}
}
export interface AttrErrorGuaranteed {unwrap():SyntaxError}
export class Failure<E>{constructor(readonly Err:E){}}
export class Value<T>{constructor(readonly Ok:T){}}
export function Ok<T>(v:T){return new Value(v)}
export function Err<E>(e:E){return new Failure(e)}
export type Result<T,E>=Value<T>|Failure<E>
export interface Diagnostic {emit_err():AttrErrorGuaranteed}
export interface MetaItem {span():Span}
class ParsedWord{ constructor(readonly Ok:MetaItem){} }
export class ParsedMeta{
 constructor(private m:MetaItem|null,private e:Diagnostic|null){
   if((m===null)===(e===null))throw TypeError("expected exactly one of meta or diagnostic")
 }
 map_err(f:(e:Diagnostic)=>AttrErrorGuaranteed):Result<MetaItem,AttrErrorGuaranteed>{
    return this.m===null?Err(f(this.e!)):new ParsedWord(this.m)
 }
}
export const AttributeTemplate={default():Template{return {word:false,list:null,one_of:[],name_value_str:null,docs:null}}}
export interface AttrPath { segments:string[]; span:Span }
export function AttrPath(fields:AttrPath){return fields;}
${d.enums}
export const AstTarget={None:(target:Target)=>({tag:AstKind.None,target})};
export const ShouldEmit={ErrorsAndLints:({recovery}:{recovery:Recovery})=>({tag:Emission.ErrorsAndLints,recovery})};
export type AstTarget=ReturnType<typeof AstTarget.None>;
export type ShouldEmit=ReturnType<typeof ShouldEmit.ErrorsAndLints>;
type ParsedCfg=Result<CfgEntry,AttrErrorGuaranteed>
export interface AcceptContext{readonly attr_span:Span}
type Check=(cx:AcceptContext,item:MetaItem)=>ParsedCfg
export interface AttributeService{
 MetaItemOrLitParser:{parse_single(parser:Rhs,emit:ShouldEmit,allow:AllowExprMetavar):ParsedMeta}
 AttributeParser:{
   parse_single_args(
     sess:Session,attr_span:Span,inner_span:Span,style:AttrStyle,path:AttrPath,safety:null,
     expected:AttributeSafety,description:ParsedDescription,target_span:Span,node:number,
     target:AstTarget,features:Features|null,emit:ShouldEmit,args:MetaItem,parse:Check,template:Template,
   ):ParsedCfg
 }
 parse_cfg_entry:Check
}
export type Label={span:Span,text:string}
export interface Context<L,D>{diag(level:L,message:string,labels:Label[]):D}
export type Callback=<L,D>(dcx:Context<L,D>,level:L)=>D
export interface BufferLint{dyn_buffer_lint(lint:typeof UNREACHABLE_CFG_SELECT_PREDICATES,span:Span,node:NodeId,callback:Callback):void}
export type Parser=Rhs&{
 readonly attr:AttributeService
 readonly lint_session:BufferLint
 recover_from_outer_attributes(target:string):void
 emit_err(error:SyntaxError):AttrErrorGuaranteed
}
export function emit(p:Parser,e:unknown){
 if(!(e instanceof SyntaxError))throw e
 return p.emit_err(e)
}
class Message {
 constructor(private message:string,private labels:Label[]){}
 into_diag<L,D>(dcx:Context<L,D>,level:L){return dcx.diag(level,this.message,this.labels)}
}
export const diagnostics={
 UnreachableCfgSelectPredicateWildcard({span,wildcard_span}:{span:Span;wildcard_span:Span}){
  return new Message(${d.wildcard[0]},[{span,text:${d.wildcard[1]}},{span:wildcard_span,text:${d.wildcard[2]}}])
 },
 UnreachableCfgSelectPredicate({span}:{span:Span}){
  return new Message(${d.basic[0]},[{span,text:${d.basic[1]}}])
 }
}
export function ValueCfg(value:CfgEntry){return {Ok:value}}

export const EvalConfigResult={True:"True",False:"False"} as const
export type EvalConfigResult=Evaluation
`;
}
