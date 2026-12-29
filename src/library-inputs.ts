import {read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {featureSymbol} from "./feature-issues";
import {signature} from "./lint-handler";
import {variants} from "./record-fields";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function libraryInputs(ctx:RecordIndex,fn:string,gate:string,release:string,names:string[]){
  const s=ctx.scope;
  const attrs=definition(s,"AttributeKind","enum","rustc_attr_ir::data_structures");
  const d=attrs.source().items.get("AttributeKind")!;
  const schema=variants(d.row.slice(d.start+3,-1),attr=>attr[0]==="rustc_print_attribute"),table=[...schema.keys()];
  const lib=s.find(["LibFeatures"])?.owner,parent=lib?.parent?.();
  need(lib?.id==="rustc_middle::middle::lib_features"&&parent&&s.find(["FeatureStability"])?.owner===lib,"feature stability module");
  const defs=lib.inlineSource?.(parent)?.items;
  need(defs,"inline feature declarations");
  read(defs.get("LibFeatures")!.row,`#[derive(StableHash,Debug,Default)]pub struct LibFeatures{
    pub stability:UnordMap<Symbol,(FeatureStability,Span)>,}`);
  read(defs.get("FeatureStability")!.row,`#[derive(Copy,Clone,Debug,PartialEq,Eq)]
    #[derive(StableHash,Encodable,BlobDecodable)]pub enum FeatureStability{
      AcceptedSince(Symbol),Unstable{old_name:Option<Symbol>,internal:bool},}`);
  const map=lib.find(["UnordMap"])?.owner;
  need(map?.id==="rustc_data_structures::unord","feature table");
  signature(map,"pub struct UnordMap<K:Eq+Hash,V>{inner:FxHashMap<K,V>,}");
  signature(map,"fn default()->Self{Self{inner:FxHashMap::with_hasher(FxBuildHasher)}}");
  signature(map,"pub fn get<Q:?Sized>(&self,k:&Q)->Option<&V>where K:Borrow<Q>,Q:Hash+Eq,{self.inner.get(k)}");
  signature(map,"pub fn insert(&mut self,k:K,v:V)->Option<V>{self.inner.insert(k,v)}");
  const local=definition(s,"LocalCrate","struct","rustc_middle::query::keys");
  const queries=definition(s,"Providers","struct","rustc_middle::queries");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const visitor=definition(s,"Visitor","trait","rustc_hir::intravisit");
  definition(s,"nested_filter::All","struct","rustc_middle::hir::nested_filter");
  signature(visitor,"fn visit_attribute(&mut self,_attr:&'v Attribute)->Self::Result");
  signature(visitor,"fn maybe_tcx(&mut self)->Self::MaybeTyCtxt");
  signature(local,"impl QueryKey for CrateNum {type Cache<V>=VecCache<Self,V,DepNodeIndex>;type LocalQueryKey=LocalCrate;");
  signature(queries,"query "+fn+"(_:CrateNum)->&'tcx LibFeatures{");
  signature(tcx,"pub fn features(self)->&'tcx rustc_feature::Features{");
  signature(tcx,"pub fn dcx(self)->DiagCtxtHandle<'tcx>");
  const hir=s.find(["rustc_middle","hir","map"])?.owner.child("map");
  signature(hir,"pub fn hir_walk_attributes<V>(self,visitor:&mut V)->V::Result where V:Visitor<'tcx>,");
  const features=definition(s,"rustc_feature::Features","struct","rustc_feature::unstable");
  signature(features,'(internal,'+gate+',"1.0.0",None),');
  const dcx=tcx.find(["DiagCtxtHandle"])?.owner;
  signature(dcx,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed");
  const attr=definition(s,"Attribute","enum","rustc_attr_ir::attr");
  signature(attr,"pub enum Attribute{Parsed(AttributeKind),Tool{item:Box<AttrItem>,opts:ToolOptions},DeriveHelper(Box<AttrItem>),}");
  const levels=definition(s,"StableSince","enum","rustc_attr_ir::stability");
  definition(s,"StabilityLevel","enum",levels.id);
  signature(levels,"pub enum StableSince{Version(RustcVersion),Current,Err(AttrErrorGuaranteed),}");
  const version=definition(levels,"RustcVersion","struct","rustc_ast::attr::version");
  definition(s,"Span","struct","rustc_span::span_encoding");
  definition(s,"Symbol","struct","rustc_span::symbol");
  const releaseValue=featureSymbol(s,release);
  need(ctx.load(levels)?.includes("export enum StabilityLevel")&&ctx.load(version)?.includes("fmt(formatter: fmt.Formatter)"),"version and stability implementations");
  const input=names.map(name=>{
    const index=table.indexOf(name);
    need(index>=0,"unknown stability attribute "+name);
    const fields=schema.get(name)?.fields;
    const value=fields?.get("stability")?.type[0];
    need(fields?.size===2&&value&&fields.get("span")?.type.join("")==="Span"&&fields.get("stability")?.type.length===1,"stability payload");
    definition(attrs,value,"struct",levels.id);
    signature(levels,"pub struct "+value+"{pub level:StabilityLevel,pub feature:Symbol,");
    return {name,index,value};
  });
  const units:number[]=[],opaque:number[]=[];
  for(const [index,key] of table.entries()){
    if(names.includes(key))continue;
    const v=schema.get(key)!;
    (v.fields||v.tuple?opaque:units).push(index);
  }
  const diagnostics=definition(s,"FeatureStableTwice","struct","rustc_passes::diagnostics");
  definition(s,"FeaturePreviouslyDeclared","struct",diagnostics.id);
  const code=ctx.load(diagnostics);
  function diagnostic(name:string,alias:string,decl:string,fields:string[]){
    need(code?.includes("export interface "+name),"missing diagnostic type");
    const r=read(diagnostics.source().items.get(name)!.row,`#[derive(Diagnostic)]#[diag(@@text,code=@code)]
      pub(crate) struct ${name}${decl}`);
    const key=r.code[0],text=stringToken(r.text[0]);
    need(/^E\d{4}$/.test(key)&&text&&diagnostics.find([key])?.owner.id==="rustc_errors::codes","diagnostic code "+key);
    const msg=text.split(/\{\$(\w+)\}/).map((v,i)=>{
      if(i%2===0){need(!/[{}]/.test(v),"diagnostic literal");return JSON.stringify(v).slice(1,-1).replaceAll("`","\\`");}
      need(fields.includes(v),"diagnostic field "+v);
      return "${x."+v+"}";
    }).join("");
    return 'export function '+name+'(x:'+alias+'){\n    return {code:'+Number(key.slice(1))+',span:x.span,message:`'+msg+'`};\n}';
  }
  const twice=diagnostic("FeatureStableTwice","Twice","{#[primary_span]pub span:Span,pub feature:Symbol,pub since:Symbol,pub prev_since:Symbol,}",["feature","since","prev_since"]);
  const previous=diagnostic("FeaturePreviouslyDeclared","Previous<unknown>","<'a>{#[primary_span]pub span:Span,pub feature:Symbol,pub declared:&'a str,pub prev_declared:&'a str,}",["feature","declared","prev_declared"]);
  ctx.provide(s,"api",`export {Symbol,Some,None,type Option} from "@rc2ts/compat";
import {Ok} from "@rc2ts/compat";
import type {FeatureStableTwice as Twice,FeaturePreviouslyDeclared as Previous} from "${ctx.link(diagnostics)}";
export type Span=Twice["span"];
export {StabilityLevel} from "${ctx.link(levels)}";
import type {${[...new Set(["Stability",...input.map(x=>x.value)])].join(",")}} from "${ctx.link(levels)}";
import type {RustcVersion} from "${ctx.relative(version)}";
export const StableSince={Version:"Version",Current:"Current",Err:"Err"} as const;
export const sym={${release}:${JSON.stringify(releaseValue)}};
export function format(v:RustcVersion){
    let result="";
    v.fmt({write_str(s){result+=s;return Ok(undefined)}});
    return result;
}
export const AttributeKind={${input.map(x=>x.name+":"+x.index).join(",")}} as const;
type Attr<K,S>={tag:K,fields:{stability:S,span:Span}};
type Value=${input.map(x=>"Attr<"+x.index+","+x.value+">").join("|")};
type Other={tag:${opaque.join("|")||"never"},fields:unknown}|${units.join("|")||"never"};
export type Attribute={tag:0,payload:Value|Other}|{tag:1|2,payload:object};
export const Attribute={Parsed(tag:Value["tag"],input:Attribute):{stability:Stability,span:Span}|null{
    if(input.tag===0&&typeof input.payload==="object"&&input.payload.tag===tag){
        const {stability,span}=input.payload.fields;
        return {stability:{feature:stability.feature,level:stability.level},span};
    }
    return null;
}};
export namespace FeatureStability{
    export function AcceptedSince(since:string){return {tag:0 as const,since}}
    export function isAcceptedSince(x:FeatureStability):x is ReturnType<typeof AcceptedSince>{return x.tag===0}
    export function Unstable(v:{old_name:string|null,internal:boolean}){
        return {tag:1 as const,old_name:v.old_name,internal:v.internal};
    }
    export function isUnstable(x:FeatureStability):x is ReturnType<typeof Unstable>{return x.tag===1}
}
export type FeatureStability=ReturnType<typeof FeatureStability.AcceptedSince|typeof FeatureStability.Unstable>;
export class LibFeatures{
    stability=new Map<string,[FeatureStability,Span]>()
    static default(){return new LibFeatures()}
}
export const nested_filter={All:"All"} as const;
${twice}
${previous}
export interface Visitor{maybe_tcx():TyCtxt;visit_attribute(attr:Attribute):void}
export interface TyCtxt{
    dcx():{emit_err(err:ReturnType<typeof FeatureStableTwice>):object};
    features():{${gate}():boolean};
    hir_walk_attributes(visitor:Visitor):void;
}
export type LocalCrate={readonly tag:"LocalCrate"};
export interface Providers{${fn}?:(tcx:TyCtxt,key:LocalCrate)=>LibFeatures}
`);
}
