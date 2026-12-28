// Propagate outlives requirements through actual visitor output.
// Key equality follows GenericArg's packed, interned identity and
// Region's interned identity. The first recorded span must win.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {smallVectorInputs} from "./component-types";
import {definition,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {arms} from "./query-patterns";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {substitute} from "./visitor-walker";

function operands(ctx:RecordIndex){
  const s=ctx.scope,component=definition(s,"Component","enum","rustc_type_ir::outlives");
  definition(s,"push_outlives_components","fn",component.id);
  const code=ctx.load(component);
  need(code?.includes("export type Component<")&&code.includes("export function push_outlives_components<"),"complete component visitor");
  smallVectorInputs(s,["smallvec"]);
  signature(definition(s,"FxIndexMap","type","rustc_data_structures::fx"),"pub type FxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;");
  const generics=definition(s,"GenericArg","struct","rustc_middle::ty::generic_args");
  definition(s,"GenericArgKind","type",generics.id);
  signature(generics,"pub type GenericArgKind<'tcx>=rustc_type_ir::GenericArgKind<TyCtxt<'tcx>>;");
  signature(generics,"pub struct GenericArg<'tcx>{ptr:NonNull<()>,marker:PhantomData<(Ty<'tcx>,ty::Region<'tcx>,ty::Const<'tcx>)>,}");
  signature(generics,"fn from(r:ty::Region<'tcx>)->GenericArg<'tcx>{GenericArgKind::Lifetime(r).pack()}");
  signature(generics,"fn from(ty:Ty<'tcx>)->GenericArg<'tcx>{GenericArgKind::Type(ty).pack()}");
  signature(generics,"pub fn kind(self)->GenericArgKind<'tcx>{");
  const pred=definition(s,"ty::ArgOutlivesClause","type","rustc_middle::ty::predicate");
  definition(s,"ty::OutlivesClause","type",pred.id);
  signature(pred,"pub type OutlivesClause<'tcx,T>=ir::OutlivesClause<TyCtxt<'tcx>,T>;");
  signature(pred,"pub type ArgOutlivesClause<'tcx>=OutlivesClause<'tcx,ty::GenericArg<'tcx>>;");
  definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  signature(definition(s,"Ty","struct","rustc_middle::ty"),"pub struct Ty<'tcx>(Interned<'tcx,WithCachedTypeInfo<TyKind<'tcx>>>);");
  const sty=definition(s,"ty::ParamTy","struct","rustc_middle::ty::sty");
  signature(sty,"pub fn to_ty(self,tcx:TyCtxt<'tcx>)->Ty<'tcx>{Ty::new_param(tcx,self.index,self.name)}");
  signature(definition(component,"ty::TyKind","enum","rustc_type_ir::ty_kind"),"pub fn to_ty(self,interner:I,is_rigid:ty::IsRigid)->I::Ty{Ty::new_alias(interner,is_rigid,self)}");
  const region=definition(s,"Region","type","rustc_middle::ty::region");
  signature(region,"pub type Region<'tcx>=IrRegion<TyCtxt<'tcx>>;");
  const kind=region.find(["IrRegionKind"]);
  need(kind?.name==="RegionKind"&&kind.owner.id==="rustc_type_ir::region_kind"&&kind.kind==="enum","region kind import");
  const ir=kind.owner;
  signature(ir,`pub enum RegionKind<I:Interner>{ReEarlyParam(I::EarlyParamRegion),ReBound(BoundVarIndexKind,BoundRegion<I>),
    ReLateParam(LateParamRegion<I>),ReStatic,ReVar(RegionVid),RePlaceholder(PlaceholderRegion<I>),ReErased,ReError(I::ErrorGuaranteed),}`);
  definition(s,"Span","struct","rustc_span::span_encoding");
  const bug=definition(s,"bug","macro","rustc_span::macros");
  definition(s,"span_bug","macro",bug.id);
  signature(bug,"($($arg:tt)+)=>($crate::macros::bug_impl(None,std::format_args!($($arg)+),Location::caller()))");
  signature(bug,"pub macro span_bug($span:expr,$($arg:tt)+){$crate::macros::bug_impl(Some($span),std::format_args!($($arg)+),Location::caller())}");
  return ctx.link(component);
}

function inputs(spec:string){
  return `
import type {Interner,Ty as CompilerTy,ty as ir} from "${spec}/@types";
export {smallvec} from "${spec}/@types";
export {bug} from "@rc2ts/host";
export {type bool,PairIndexMap as FxIndexMap} from "@rc2ts/collections";

export type Span=bigint;
export function span_bug(span:Span,message:string):never{throw TypeError(message+" at span "+span,{cause:span})}
export interface TyCtxt<I> extends Interner<TyCtxt<I>>{
    readonly Ty:Ty<I>;
    readonly Region:Region<I>;
    readonly ParamTy:{to_ty(cx:TyCtxt<I>):Ty<I>};
    readonly AliasTy:ir.AliasFields<TyCtxt<I>>&{to_ty(cx:TyCtxt<I>,rigid:ir.IsRigid):Ty<I>};
}
export interface Ty<I> extends CompilerTy<TyCtxt<I>>{
    into():GenericArg<I>;
}
export interface Region<I>{
    kind():{tag:0|1|2|3|4|5|6,node:unknown}|{tag:7,guar:unknown};
    debug():string;
    is_bound():boolean;
    into():GenericArg<I>;
}
export enum GenericArgKind{Lifetime,Type,Const}
// As in pack(), equal argument handles must have identical reference identity.
export interface GenericArg<I>{
    has_rigid_aliases():boolean;
    kind():{tag:GenericArgKind.Type,ty:Ty<I>}|{tag:GenericArgKind.Lifetime,r:Region<I>}|{tag:GenericArgKind.Const};
}
export namespace ty{
    export const ReEarlyParam=0, ReBound=1, ReLateParam=2, ReStatic=3, ReVar=4, RePlaceholder=5, ReErased=6, ReError=7;
    export type ArgOutlivesClause<I>={readonly arg:GenericArg<I>,readonly first:GenericArg<I>,readonly second:Region<I>};
    export function OutlivesClause<I>(arg:GenericArg<I>,second:Region<I>):ArgOutlivesClause<I>{return {arg,first:arg,second}}
}
`;
}

type Notes=(at:number)=>Row;

function message(word:string,debug=false){
  const text=stringToken(word);
  need(text!==undefined&&(debug?/^[^{}]*\{:\?\}[^{}]*$/:/^[^{}]*$/).test(text),"diagnostic format");
  return JSON.stringify(text);
}

// Match order is not significant here; the output follows the input.
function componentArms(body:Row,a:Capture,start:number,notes:Notes){
  const remaining=new Set(["Region","Param","Alias","EscapingAlias","UnresolvedInferenceVariable","Placeholder"]);
  const lines:Row=[];
  let cursor=0;
  for(const arm of arms(body)){
    const pattern=arm.patterns[0],key=pattern[2],b={...a};
    need(arm.patterns.length===1&&remaining.delete(key),"component variant");
    const bind=key==="Region"?"@r":key==="Param"?"@param":key==="Alias"?"@rigid,@alias":"_";
    requireShape(pattern,"Component::"+key+"("+bind+")",b);
    const boxed=body[cursor+pattern.length+1]==="{";
    cursor+=pattern.length+1+arm.body.length+(boxed?2:0);
    if(body[cursor]===",")cursor++;
    const inline=notes(start+cursor);
    lines.push(...inline.map(n=>"                    "+n),'                    case "'+key+'": {');
    if(key==="Region"){
      requireShape(arm.body,"@insert(@cx,@r.into(),@other,@span,@map,);",b);
      lines.push(substitute(`                        @insert(@cx, @component.region.into(), @other, @span, @map);
                        break`,b));
    }else if(key==="Param"||key==="Alias"){
      const param=key==="Param";
      requireShape(arm.body,(param?"let @t:Ty<'@lt>=@param.to_ty(@cx);":"let @t=@alias.to_ty(@cx,@rigid);")+
        "@map.entry(ty::OutlivesClause(@t.into(),@other)).or_insert(@span);",b);
      if(!param)distinct([b.rigid,b.alias,a.cx,a.span,a.map,a.other,a.component,"t","ty"]);
      lines.push(substitute(param?"                        let t: Ty<$@lt> = @component.param.to_ty(@cx);":
        `                        let [@rigid, @alias] = @component.alias;
                        let t = @alias.to_ty(@cx, @rigid);`,b),substitute(`                        @map.entry(ty.OutlivesClause(t.into(), @other)).or_insert(@span);
                        break`,b));
    }else if(key==="Placeholder"){
      requireShape(arm.body,"span_bug!(@span,"+arm.body[5]+");",b);
      lines.push("                        span_bug("+a.span+", "+message(arm.body[5])+");");
    }else if(key==="UnresolvedInferenceVariable"){
      requireShape(arm.body,"bug!("+arm.body[3]+")",b);
      lines.push("                        bug("+message(arm.body[3])+");");
    }else{
      need(!arm.body.length,"escaping alias branch");
      lines.push("                        break");
    }
    lines.push("                    }");
  }
  need(!remaining.size,"complete component dispatch");
  return lines;
}

function regionArms(row:Row,a:Capture,start:number,notes:Notes){
  const open=row.indexOf("{",row.indexOf("{")+1)+1;
  requireShape(row.slice(0,open),"fn @free(@region:Region<'_>)->bool{match @region.kind(){",a);
  const tags=new Set(["ReEarlyParam","ReStatic","ReBound","ReError","ReErased","ReVar","RePlaceholder","ReLateParam"]);
  const lines:Row=[];
  let offset=open;
  for(const arm of arms(row.slice(open,-2))){
    const branch=arm.patterns.map(pattern=>{
      const tag=pattern[2];
      need(tags.delete(tag),"region variant "+tag);
      const suffix=["ReStatic","ReErased"].includes(tag)?"":["ReEarlyParam","ReError"].includes(tag)?"(_)":"(..)";
      requireShape(pattern,"ty::"+tag+suffix,a);
      offset+=pattern.length+1;
      return "case ty."+tag+":";
    });
    lines.push(...notes(start+offset).map(n=>"        "+n));
    if(arm.body.length===1){
      need(["true","false"].includes(arm.body[0]),"region predicate value");
      lines.push("        "+branch.join(" ")+" return "+arm.body[0]);
    }else{
      requireShape(arm.body,"bug!("+arm.body[3]+",@region);",a);
      lines.push("        "+branch.join(" ")+ " {","            bug("+message(arm.body[3],true)+", "+a.region+".debug());","        }");
    }
    offset+=arm.body.length+(row[offset]==="{"?2:0);
    if(row[offset]===",")offset++;
  }
  need(!tags.size,"complete region predicate");
  return lines;
}

export function requiredClauses(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["ArgOutlivesClause","Component","push_outlives_components","or_insert","GenericArgKind"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["type","fn"],false);
  need(plan?.items.map(i=>i.kind).join()==="type,fn,fn","required clauses");
  const {groups,items:[alias,insert,pred],notes}=plan,imports=groups.flat(),ctx=resolve.recordIndex(),module=basename(ctx.scope.file,".rs");
  const paths=["rustc_data_structures::fx::FxIndexMap","rustc_middle::ty::outlives::Component","rustc_middle::ty::outlives::push_outlives_components",
    "rustc_middle::ty",...["GenericArg","GenericArgKind","Region","Ty","TyCtxt"].map(t=>"rustc_middle::ty::"+t),
    "rustc_span::Span","rustc_span::bug","rustc_span::span_bug","smallvec::smallvec"];
  need(imports.length===paths.length&&imports.every((u,i)=>!u.glob&&u.local===u.path.at(-1)&&u.path.join("::")===paths[i]),"clause dependencies");
  const a:Capture={};
  requireShape(alias.d.row,"pub(crate)type @required<'@lt>=FxIndexMap<ty::ArgOutlivesClause<'@lt>,Span>;",a);
  const row=insert.d.row,open=row.indexOf("match",row.indexOf("match")+1)+3,end=row.lastIndexOf("GenericArgKind",row.lastIndexOf("GenericArgKind")-1);
  requireShape(row.slice(0,open),`pub(crate)fn @insert<'@lt>(@cx:TyCtxt<'@lt>,@arg:GenericArg<'@lt>,@other:Region<'@lt>,
    @span:Span,@map:&mut @required<'@lt>,){
      if !@free(@other){return;}
      match @arg.kind(){GenericArgKind::Type(@t)=>{
        let mut @list=smallvec![];push_outlives_components(@cx,@t,&mut @list);
        for @component in @list{match @component{`,a);
  requireShape(row.slice(end-3),`}}}GenericArgKind::Lifetime(@r)=>{
    if !@free(@r){return;}
    @map.entry(ty::OutlivesClause(@arg,@other)).or_insert(@span);
  } GenericArgKind::Const(_)=>{}}}`,a);
  const lead=notes(alias.at+1),docs=notes(insert.at+1);
  const before=notes(insert.at+row.indexOf("match")+1),inside=notes(insert.at+open);
  const cases=componentArms(row.slice(open,end-3),a,insert.at+open,notes);
  const lifetime=notes(insert.at+row.lastIndexOf("GenericArgKind")),constant=notes(insert.at+row.length);
  const footer=notes(pred.at+1),branches=regionArms(pred.d.row,a,pred.at,notes);
  distinct([module]);distinct([a.required,a.insert,a.cx,a.arg,a.other,a.span,a.map,a.free,a.list,a.component,"r","t","kind","ty",
    "Component","push_outlives_components","Ty","Span","TyCtxt","Region","GenericArg","GenericArgKind","FxIndexMap","smallvec","bug","span_bug"]);
  distinct([a.region,"ty","bug"]);
  const spec=operands(ctx);
  ctx.provide(ctx.scope,"types",inputs(spec));
  return ['import { Component, push_outlives_components } from "'+spec+'";',
    'import { FxIndexMap, ty, GenericArg, GenericArgKind, Region, Ty, TyCtxt, Span, bug, span_bug, smallvec, bool } from "./'+module+'.types";',"",...lead,
    substitute(`export type @required<$@lt> = FxIndexMap<ty.ArgOutlivesClause<$@lt>, Span>;
export const @required = FxIndexMap;`,a),"",...docs,substitute(`export function @insert<$@lt>(
    @cx: TyCtxt<$@lt>,
    @arg: GenericArg<$@lt>,
    @other: Region<$@lt>,
    @span: Span,
    @map: @required<$@lt>,
) {`,a),...before.map(n=>"    "+n),substitute(`    if (!@free(@other)) {
        return;
    }
    let kind = @arg.kind();
    switch (kind.tag) {
        case GenericArgKind.Type: {`,a),...inside.map(n=>"            "+n),
    substitute(`            let @list = smallvec<Component<TyCtxt<$@lt>>>();
            let {ty: t} = kind;
            push_outlives_components(@cx, t, @list);
            for (let @component of @list.data) {
                switch (@component.tag) {`,a),...cases,`                }
            }
            break
        }
        case GenericArgKind.Lifetime: {`,...lifetime.map(n=>"            "+n),
    substitute(`            let {r} = kind;
            if (!@free(r)) {
                return;
            }
            @map.entry(ty.OutlivesClause(@arg, @other)).or_insert(@span);
            break
        }
        case GenericArgKind.Const:`,a),...constant.map(n=>"            "+n),"            break","    }","}","",...footer,
    substitute(`function @free(@region: Region<unknown>): bool {
    switch (@region.kind().tag) {`,a),...branches,"    }","}",...notes(Infinity),""].join("\n");
}
