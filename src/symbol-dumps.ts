// Validate an attribute-driven owner walk, the two diagnostic formats and
// the declaration of the demangler before linking the dependency inputs.
import {basename} from "node:path";
import {argumentBuilders} from "./argument-builder";
import {read} from "./choice-head";
import {includes} from "./clock-inputs";
import {definition,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {attributePatterns} from "./lint-find";
import {signature} from "./lint-handler";
import {find} from "./query-contract";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {threadFlags} from "./thread-flags";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function grammar(row:Row){
  const a=read(row,`pub fn @report(@cx:TyCtxt<'_>){
    if !@cx.features().rustc_attrs(){return;}
    @cx.dep_graph.with_ignore(||{
      for @owner in @cx.hir_crate_items(()).owners(){
        if @owner==CRATE_OWNER_ID{continue;}
        if let Some(&@span)=find_attr!(@cx,@owner.def_id,@symTag(@span)=>@span){
          let @def=@owner.def_id.to_def_id();
          let @args=GenericArgs::identity_for_item(@cx,@owner.def_id);
          let @args=@cx.erase_and_anonymize_regions(@args);
          let @instance=Instance::new_raw(@def,@args);
          let @symbol=@cx.symbol_name(@instance);
          let @defSpan=@cx.def_span(@def);
          let @span=@span.to(@defSpan);
          let mut @err=@cx.dcx().struct_span_err(@span,format!(@@symFmt));
          if let Ok(@dem)=rustc_demangle::try_demangle(@symbol.name){
            @err.note(format!(@@normal));
            @err.note(format!(@@alternate));
          }
          @err.emit_err();
        }
        if let Some(&@pathSpan)=find_attr!(@cx,@owner.def_id,@pathTag(@pathSpan)=>@pathSpan){
          let @path=with_no_trimmed_paths!(@cx.def_path_str(@owner.def_id));
          @cx.dcx().span_err(@pathSpan,format!(@@pathFmt));
        }
      }
    })
  }`);
  return {a};
}

function message(row:Row,name:string,alt=false){
  const s=stringToken(row[0]),key="{"+name+(alt?":#":"")+"}";
  need(row.length===1&&s!==undefined&&s.includes(key)&&!/[{}]/.test(s.replace(key,"")),"single captured diagnostic value");
  return JSON.stringify(s);
}

function spanTag(s:RecordScope,cx:string,id:string,name:string,span:string){
  const pat=name+"("+span+")";
  const tags=attributePatterns(s,"find_attr",rustTokens(cx+","+id+".def_id,"+pat+"=>"+span),cx,id+".def_id",pat,span);
  need(!s.find([name])&&tags.get(name)?.tuple?.flat().join()==="Span","span attribute "+name);
  return [...tags.keys()].indexOf(name);
}

function conversions(ids:RecordScope){
  const to="pub fn to_def_id(self)->DefId{DefId{krate:LOCAL_CRATE,index:self.local_def_index}}";
  const from="fn from(local:LocalDefId)->DefId{local.to_def_id()}";
  signature(ids,"impl fmt::Debug for DefId{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{(*DEF_ID_DEBUG)(*self,f)}}");
  signature(ids,to);
  signature(ids,"impl From<LocalDefId> for DefId{"+from+"}");
  signature(ids,"pub const LOCAL_CRATE:CrateNum=CrateNum::ZERO;");
  const code=`    to_def_id():DefId{return DefId({krate:LOCAL_CRATE,index:this.local_def_index},this.tcx)}
    static from(local:LocalDefId):DefId{return local.to_def_id()}`;
  checkSimilarity(ids.id+"::LocalDefId::to_def_id",to+"\n"+from,code);
  return code;
}

function dependencies(ctx:RecordIndex){
  const s=ctx.scope;
  const hir=definition(s,"CRATE_OWNER_ID","const","rustc_hir_id");
  const ids=definition(s,"rustc_span::def_id::LocalDefId","struct","rustc_span::def_id");
  signature(hir,"pub const CRATE_OWNER_ID:OwnerId=OwnerId{def_id:CRATE_DEF_ID};");
  signature(ids,"pub const CRATE_DEF_ID:LocalDefId=LocalDefId{local_def_index:CRATE_DEF_INDEX};");
  signature(ids,"const CRATE_DEF_INDEX=0;");
  const c=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const ty=definition(s,"rustc_middle::ty::SymbolName","struct","rustc_middle::ty");
  const query=ty.parent?.()?.child("queries");
  need(query&&c.parent?.()===ty&&ids===hir.find(["LocalDefId"])?.owner,"definition and owner ids");
  signature(query,"query symbol_name(key:ty::Instance<'tcx>)->ty::SymbolName<'tcx>{");
  signature(query,"query def_span(def_id:DefId)->Span{");
  signature(query,"query hir_crate_items(_:())->&'tcx rustc_middle::hir::ModuleItems{");
  signature(ty,"pub struct SymbolName<'tcx>{pub name:&'tcx str,}");
  signature(ty,"impl<'tcx> fmt::Display for SymbolName<'tcx>{fn fmt(&self,fmt:&mut fmt::Formatter<'_>)->fmt::Result{fmt::Display::fmt(&self.name,fmt)}}");
  signature(ty,"impl<'tcx> rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>> for LocalDefId{fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx[rustc_attr_ir::Attribute]{tcx.hir_attrs(tcx.local_def_id_to_hir_id(self))}}");
  const map=ty.parent?.()?.child("hir")?.child("map");
  signature(map,"pub fn local_def_id_to_hir_id(self,def_id:impl IntoQueryKey<LocalDefId>)->HirId{");
  signature(map,"pub fn hir_attrs(self,id:HirId)->&'tcx[Attribute]{");
  signature(ty.child("erase_regions"),"pub fn erase_and_anonymize_regions<T>(self,value:T)->T");
  signature(c,"pub fn features(self)->&'tcx rustc_feature::Features{");
  signature(c,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{");
  signature(c,"pub dep_graph:DepGraph,");
  signature(definition(s,"rustc_middle::hir::ModuleItems","struct","rustc_middle::hir"),"pub fn owners(&self)->impl Iterator<Item=OwnerId>{");
  signature(definition(s,"rustc_middle::dep_graph::DepGraph","struct","rustc_middle::dep_graph::graph"),
    "pub fn with_ignore<OP,R>(&self,op:OP)->R where OP:FnOnce()->R,{with_deps(TaskDepsRef::Ignore,op)}");
  const diagnostics=definition(c,"DiagCtxtHandle","struct","rustc_errors");
  signature(diagnostics,"pub fn struct_span_err(self,span:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->Diag<'a>{");
  signature(diagnostics,"pub fn span_err(self,span:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->ErrorGuaranteed{");
  signature(diagnostics.child("diagnostic"),"pub fn note(&mut self,msg:impl Into<DiagMessage>)->&mut Self{");
  signature(diagnostics.child("diagnostic"),"pub fn emit_err(mut self)->ErrorGuaranteed{");
  signature(definition(s,"rustc_span::Span","struct","rustc_span::span_encoding").parent?.(),"pub fn to(self,end:Span)->Span{");
  const dem=s.find(["rustc_demangle","try_demangle"]),lib=dem?.owner.packageTokens?.();
  need(dem?.name==="try_demangle"&&dem.kind==="fn"&&dem.owner.registry?.startsWith("rustc-demangle-")&&lib&&
    includes(lib,"pub fn try_demangle(s:&str)->Result<Demangle,TryDemangleError>{")&&
    includes(lib,"impl<'a> fmt::Display for Demangle<'a>{")&&includes(lib,"let alternate=f.alternate();"),"demangle dependency");
  const f="with_no_trimmed_paths",pretty=s.macro([f])?.owner;
  need(pretty&&pretty===ty.child("print")?.child("pretty")&&find(s,f).owner===pretty,"path print guard");
  signature(pretty,"pub fn def_path_str(self,def_id:impl IntoQueryKey<DefId>)->String");
  const guard=ctx.provide(pretty,"thread_flags",threadFlags(pretty,f,"@rc2ts/compat").ts);
  const args=find(s,"GenericArgs");
  const g=argumentBuilders(ctx,query,args,find(s,"Instance"),"identity_for_item","new_raw",find(s,"rustc_hir::def_id::DefId"));
  return {g,base:args.owner.id,guard,methods:conversions(ids)};
}

function inputs(ctx:RecordIndex,symbol:number,path:number,symTag:string,pathTag:string){
  const {g,base,guard,methods}=dependencies(ctx);
  return `import type * as base from "type:${base}::@inputs";
import type {DebugValue,RawOwnerId,HirId} from "@rc2ts/collections";
import {Instance} from "${g.instance}";
import {with_no_trimmed_paths as flag} from "${guard}";
export {CRATE_OWNER_ID} from "@rc2ts/collections";
export {Instance};
export {GenericArgs} from "${g.generic}";
export const ${symTag}=${symbol};
export const ${pathTag}=${path};

export function with_no_trimmed_paths():boolean;
export function with_no_trimmed_paths(f:()=>string):string;
export function with_no_trimmed_paths(f?:()=>string){
    if(!f)return flag.get();
    const guard=flag.new();
    try{return f();}finally{guard.drop();}
}

const LOCAL_CRATE=0;
export type DefId=base.DefId&DebugValue;
function DefId(raw:{krate:number;index:number},tcx:TyCtxt):DefId{
    return {krate:raw.krate as DefId["krate"],index:raw.index as DefId["index"],
        debug(pretty){return tcx.DEF_ID_DEBUG(this,pretty)}};
}
export class LocalDefId implements base.Into<DefId>{
    constructor(readonly local_def_index:number,private readonly tcx:TyCtxt){}
${methods}
    into(){return LocalDefId.from(this)}
    get_attrs(tcx:TyCtxt){return tcx.hir_attrs(tcx.local_def_id_to_hir_id(this))}
}
export interface Span{to(other:Span):Span}
type SpanTag=typeof ${symTag}|typeof ${pathTag};
export class SpanAttribute{
    constructor(private readonly tag:SpanTag,readonly v0:Span){}
    matches(kind:SpanTag){return this.tag===kind}
}
export type Attr={tag:1|2}|{tag:0;v0:number|{tag:number;v0?:never}|SpanAttribute};
export interface Diagnostic{
    note(message:string):void;
    emit_err():void;
}
export interface Diagnostics{
    struct_span_err(span:Span,message:string):Diagnostic;
    span_err(span:Span,message:string):void;
}
export interface ModuleItems{
    owners():readonly RawOwnerId[];
}
export type Args=base.GenericArgs<unknown>;
export type Param=base.ty.GenericParamDef;
export interface TyCtxt extends base.TyCtxt<unknown>{
    readonly dep_graph:{with_ignore(f:()=>void):void};
    features():{rustc_attrs():boolean};
    hir_crate_items():ModuleItems;
    local_def_id_to_hir_id(id:LocalDefId):HirId;
    hir_attrs(id:HirId):readonly Attr[];
    DEF_ID_DEBUG(id:base.DefId,pretty:boolean):string;
    erase_and_anonymize_regions(args:Args):Args;
    symbol_name(instance:Instance<unknown>):{name:string};
    def_span(id:DefId):Span;
    def_path_str(id:LocalDefId):string;
    dcx():Diagnostics;
}
export interface Lib{
    try_demangle(name:string):null|{to_string():string;alternate():string};
}
export function find_attr(tcx:TyCtxt,id:LocalDefId,tag:SpanTag){
    for(const a of id.get_attrs(tcx)){
        if(!("v0" in a)||a.tag!==0)continue;
        const value=a.v0;
        if(value instanceof SpanAttribute&&value.matches(tag))return value.v0;
    }
    return null;
}
export function format(text:string,value:string){
    return text.slice(0,text.indexOf("{"))+value+text.slice(text.indexOf("}")+1)
}
`;
}

export function symbolDumps(tokens:Row,ctx:RecordIndex){
  const {a,notes,d,emit}=visitorSource(tokens,grammar),s=ctx.scope;
  const ids=["find_attr","CRATE_OWNER_ID","with_no_trimmed_paths","GenericArgs","Instance","TyCtxt"];
  need(d.uses.length===ids.length&&new Set(d.uses.map(u=>u.local)).size===ids.length&&d.uses.every(u=>
    ids.includes(u.local)&&!u.glob&&!u.vis&&!u.extern&&u.path.at(-1)===u.local&&
    (u.local==="find_attr"?s.macro(u.path)?.owner===s.macro([u.local])?.owner:s.find(u.path)?.owner===s.find([u.local])?.owner)),
    "owner walk imports");
  const common=[...ids,"Some","Ok","format","rustc_demangle",a.symTag[0],a.pathTag[0],"Lib","LocalDefId","i","owners",
    a.report[0],a.cx[0],a.owner[0]];
  distinct([...common,...["span","def","args","instance","symbol","defSpan","err","dem"].map(k=>a[k][0])]);
  distinct([...common,a.pathSpan[0],a.path[0]]);
  need(["Some","Ok","format"].every(k=>s.prelude(k))&&!s.macro(["format"]),"diagnostic prelude");
  const symbol=spanTag(s,a.cx[0],a.owner[0],a.symTag[0],a.span[0]);
  const path=spanTag(s,a.cx[0],a.owner[0],a.pathTag[0],a.pathSpan[0]);
  const symFmt=message(a.symFmt,a.symbol[0]),pathFmt=message(a.pathFmt,a.path[0]);
  const normal=message(a.normal,a.dem[0]),alternate=message(a.alternate,a.dem[0],true);
  ctx.provide(s,"api",inputs(ctx,symbol,path,a.symTag[0],a.pathTag[0]));
  return emit`${notes(0,"pub","fn")}import {find_attr,CRATE_OWNER_ID,with_no_trimmed_paths,LocalDefId,GenericArgs,Instance,TyCtxt,@symTag,@pathTag,format,type Lib} from "./${basename(s.file,".rs")}.api"

export function @report(@cx:TyCtxt,rustc_demangle:Lib){
${notes(4,"if","!")}    if(!@cx.features().rustc_attrs()){
        return;
    }

${notes(4,"dep_graph")}    @cx.dep_graph.with_ignore(()=>{
${notes(8,"for","owner")}        const owners=@cx.hir_crate_items().owners();
        for(let i=0;i<owners.length;i++){
            let @owner={def_id:new LocalDefId(owners[i].def_id.local_def_index,@cx)};
${notes(12,"if","owner")}            if(@owner.def_id.local_def_index===CRATE_OWNER_ID.def_id.local_def_index){
                continue;
            }

${notes(12,"if","let")}            {
                let @span=find_attr(@cx,@owner.def_id,@symTag);
                if(@span!==null){
${notes(20,"let","def")}                    let @def=@owner.def_id.to_def_id();
${notes(20,"let","args")}                    let @args=GenericArgs.identity_for_item(@cx,@owner.def_id);
${notes(20,"let","args")}                    @args=@cx.erase_and_anonymize_regions(@args);
${notes(20,"let","instance")}                    let @instance=Instance.new_raw(@def,@args);
${notes(20,"let","symbol")}                    let @symbol=@cx.symbol_name(@instance);
${notes(20,"let","defSpan")}                    let @defSpan=@cx.def_span(@def);
${notes(20,"let","span")}                    @span=@span.to(@defSpan);

${notes(20,"let","mut","err")}                    let @err=@cx.dcx().struct_span_err(@span,format(${symFmt},@symbol.name));
${notes(20,"if","let","Ok")}                    let @dem=rustc_demangle.try_demangle(@symbol.name);
                    if(@dem!==null){
${notes(24,"err",".","note")}                        @err.note(format(${normal},@dem.to_string()));
${notes(24,"err",".","note")}                        @err.note(format(${alternate},@dem.alternate()));
                    }
${notes(20,"err",".","emit_err")}                    @err.emit_err();
                }
            }

${notes(12,"if","let")}            let @pathSpan=find_attr(@cx,@owner.def_id,@pathTag);
            if(@pathSpan!==null){
${notes(16,"let","path")}                let @path=with_no_trimmed_paths(()=>@cx.def_path_str(@owner.def_id));
${notes(16,"span_err")}                @cx.dcx().span_err(@pathSpan,format(${pathFmt},@path));
            }
        }
    })
}
${notes(0)}`;
}
