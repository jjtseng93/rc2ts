// Prove that these are the external JSON and string deserialization traits,
// not similarly named local types. The map order and integer ranges below
// are for serde_json's ordinary BTreeMap configuration on 64-bit hosts.
import {basename} from "node:path";
import {read} from "./choice-head";
import {includes} from "./clock-inputs";
import {definition} from "./expansion-bridge";
import {parts} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

function checkSerde(ctx:RecordIndex){
  const s=ctx.scope;
  for(const [id,type,module,name] of [
    ["Json","enum","value","Value"],["Map","struct","map","Map"],["Number","struct","number","Number"],["json","macro","macros","json"],
  ]){
    const d=s.find([id]);
    need(d?.kind===type&&d.name===name&&d.owner.id==="serde_json::"+module&&d.owner.registry==="serde_json-1.0.157","serde_json "+id);
  }
  const value=s.find(["Json"])!.owner.packageTokens?.()??[];
  need(includes(value,"pub enum Value{Null,Bool(bool),Number(Number),String(String),Array(Vec<Value>),Object(Map<String,Value>),}"),"JSON value variants");
  const number=s.find(["Number"])!.owner.packageTokens?.()??[];
  need(includes(number,"impl_from_unsigned!(u8,u16,u32,u64,usize);")&&includes(number,"impl_from_signed!(i8,i16,i32,i64,isize);"),"JSON integer conversions");
  const table=s.find(["Map"])!.owner.packageTokens?.()??[];
  need(!includes(table,"type MapImpl<K,V>=IndexMap")&&includes(table,"type MapImpl<K,V>=BTreeMap<K,V>;")&&
    includes(table,"pub fn insert(&mut self,k:String,v:Value)->Option<Value>"),"sorted JSON map");
  const macro=s.macro(["json"])?.owner;
  need(macro?.id==="serde_json::macros"&&includes(macro.packageTokens?.()??[],
    "macro_rules! json{($($json:tt)+)=>{$crate::json_internal!($($json)+)}"),"JSON constructor");
  const d=s.find(["serde","Deserializer"]);
  need(d?.kind==="trait"&&d.owner.id==="serde_core::de"&&d.owner.registry==="serde_core-1.0.229","serde deserializer");
  for(const path of [["serde","Deserialize"],["serde","de","Error"]]){
    const x=s.find(path);
    need(x?.kind==="trait"&&x.owner===d.owner,"inconsistent serde traits");
  }
  const traits=d.owner.packageTokens?.()??[];
  need(includes(traits,"fn deserialize_string<V>(self,visitor:V)->Result<V::Value,Self::Error>")&&
    includes(traits,"fn custom<T>(msg:T)->Self"),"serde error conversion");
  need(includes(d.owner.child("impls")?.packageTokens?.()??[],"deserializer.deserialize_string(StringVisitor)"),"serde string conversion");
}

export function jsonInputs(ctx:RecordIndex,trait:string,method:string){
  const s=ctx.scope;
  checkSerde(ctx);
  need(s.find(["Cow"])?.external==="alloc::borrow::Cow"&&s.find(["BTreeMap"])?.external==="alloc::collections::btree::map::BTreeMap",
    "JSON collection providers");
  for(const name of ["Option","String","Vec","ToString","None","Some","Result","vec","ToOwned"])need(s.prelude(name),"JSON prelude "+name);
  const spec=definition(s,"TargetMetadata","struct","rustc_target::spec");
  definition(s,"StdSupport","struct",spec.id);
  signature(spec,"type StaticCow<T>=Cow<'static,T>;");
  signature(spec,`pub struct TargetMetadata{
    pub description:Option<StaticCow<str>>,pub tier:Option<u64>,pub host_tools:Option<bool>,pub std:Option<bool>,pub standard_library_support:StdSupport,
  }`);
  signature(spec,"pub struct StdSupport{pub supported:StaticCow<[StdCrate]>,pub default:StaticCow<[StdCrate]>,}");
  const macro=spec.parent?.();
  signature(macro,`impl crate::json::${trait} for $Name{fn ${method}(&self)->crate::json::Json{self.desc().${method}()}}`);
  signature(macro,"pub fn desc(&self)->&'static str{match self{$(Self::$Variant=>$string,)*}}");
  const t=spec.source().tokens;
  const start=t.findIndex((x,i)=>x==="StdCrate"&&t[i-1]==="enum"&&t[i-2]==="pub");
  need(start>=5&&t[start-5]==="target_spec_enum"&&t[start-4]==="!"&&t[start-3]==="{","standard library list");
  const entries=t.slice(start+2,t.indexOf("}",start+2));
  const labels=parts(entries).map(row=>{
    const e=read(row,"@variant=@@name");
    const text=stringToken(e.name[0]);
    need(text!==undefined,"standard library crate spelling");
    return text;
  });
  need(labels.length>0&&new Set(labels).size===labels.length,"standard library crate names");
  const endian=definition(s,"rustc_abi::Endian","enum","rustc_abi");
  signature(endian,"pub enum Endian{Little,Big,}");
  signature(endian,`impl Endian{pub fn as_str(&self)->&'static str{match self{Self::Little=>"little",Self::Big=>"big",}}`);
  const abi=definition(s,"rustc_abi::CanonAbi","enum","rustc_abi::canon_abi");
  const code=ctx.load(abi);
  need(code?.includes("export function display(x: CanonAbi, f: fmt.Formatter): fmt.Result"),"translated ABI display");
  const path=ctx.link(abi);
  const stem=basename(s.file,".rs");
  const types=labels.map((_,i)=>i).join("|");
  ctx.provide(s,"api",`
import {display,type CanonAbi} from "${path}";
import {JsonText as Text,JsonValues as Values,JsonSerde as serde,Json,fromInteger,type JsonInteger as Integer} from "@rc2ts/host";
import type {${trait}} from "./${stem}";
export {DisplayText as Str};
export {Json,Text,Values,serde,type Integer};
export {JsonMap as Map,json,type JsonResult as Result,type JsonFromStr as FromStr,JsonParseResult as ParseResult} from "@rc2ts/host";
export const String=serde.String;
export const Number={from:fromInteger};
type Convert<T>=(self:T)=>Json
class Table{
    declare ${trait}_forJson:Convert<Json>;
    ${trait}_for=new Map<Integer,Convert<number|bigint>>();
    declare ${trait}_forbool:Convert<boolean>;
    declare ${trait}_forstr:Convert<Text>;
    declare ${trait}_forString:Convert<Text>;
    declare ${trait}_forCow_str:Convert<Text>;
    declare ${trait}_forslice:Convert<Values<${trait}>>;
    declare ${trait}_forVec:Convert<Values<${trait}>>;
    declare ${trait}_forCow_slice:Convert<Values<${trait}>>;
    declare ${trait}_forpair:Convert<readonly [${trait},${trait}]>;
    declare ${trait}_forOption:Convert<${trait}|null>;
    declare ${trait}_forBTreeMap:Convert<BTreeMap>;
    declare ${trait}_forTargetMetadata:Convert<TargetMetadata>;
    declare ${trait}_forStdSupport:Convert<StdSupport>;
    declare ${trait}_forEndian:Convert<{as_str():DisplayText<"little"|"big">}>;
    declare ${trait}_forCanonAbi:Convert<Abi>;
}
export const impl=new Table();
// Supplied by the owning BTreeMap iterator in Rust key order.
export type BTreeMap=readonly (readonly [{to_string():string},${trait}])[];
export type Cow=Values<${trait}>|Text;
export class DisplayText<S extends string=string> {
    constructor(readonly data:S){if(!data.isWellFormed())throw TypeError("invalid string")}
    to_owned(){return this.data}
    to_string(){return this.data}
    ${method}(){return impl.${trait}_forstr(this)}
}
export class Abi {
    constructor(readonly value:CanonAbi){}
    to_string(){
        const text=new BufferText();
        display(this.value,text);
        return new DisplayText(text.value);
    }
}
class BufferText {
    value="";
    write_str(text:string):import("@rc2ts/compat").fmt.Result{this.value+=text;return {ok:true,value:undefined};}
}
type Raw={supported:readonly (${types})[];default:readonly (${types})[]};
const names=${JSON.stringify(labels)};
function indexValid(i:number){return i>=0&&globalThis.Number.isInteger(i)&&i<names.length}
class Crate {
    constructor(readonly index:${types}){if(!indexValid(index))throw RangeError("unknown crate")}
    desc(){return new DisplayText(names.at(this.index)!)}
    ${method}(){return this.desc().${method}()}
}
class Crates {
    readonly data:readonly Crate[];
    iter(){return this}
    map<U>(f:(v:Crate)=>U){return new Values(this.data.map(f))}
    collect(){return this.data.slice()}
    constructor(items:Raw["supported"]){this.data=items.map(i=>new Crate(i))}
    ${method}(){return impl.${trait}_forCow_slice(this)}
}
export class StdSupport{
    supported:Crates;
    default:Crates;
    constructor(raw:Raw){this.supported=new Crates(raw.supported);this.default=new Crates(raw.default)}
    ${method}(){return impl.${trait}_forStdSupport(this)}
}
export class TargetMetadata {
    description:string|null;
    host_tools:boolean|null;
    std:boolean|null;
    tier:bigint|null;
    standard_library_support:StdSupport;
    constructor(raw:{description:string|null;tier:bigint|null;host_tools:boolean|null;std:boolean|null;standard_library_support:Raw}){
        this.description=raw.description;
        this.host_tools=raw.host_tools;
        this.std=raw.std;
        this.tier=raw.tier;
        this.standard_library_support=new StdSupport(raw.standard_library_support);
    }
}
`);
}
