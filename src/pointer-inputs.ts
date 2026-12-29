import {bind} from "./choice-head";
import {members} from "./receiver-types";
import {find,same} from "./query-contract";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import {checkSimilarity} from "./similarity";
import type {Directives} from "./use";
import {readVisitor} from "./item-collector-inputs";
import {publishWalkBody} from "./walk-collect";
import {enumChoices} from "./walk-types";

// Box lowering constructs only Local -> Place. Pointer visitors also
// support projected places, including compiler-supplied input receivers.
export function fromLocal(op:RecordScope,syntax:RecordScope,extra?:{source:string[],code:string}){
  const parts=[
    `pub struct PlaceTy<'tcx> { pub ty:Ty<'tcx>,pub variant_index:Option<VariantIdx>,}`,
    `impl<'tcx> PlaceTy<'tcx>{`,
    `pub fn from_ty(ty: Ty<'tcx>) -> PlaceTy<'tcx> { PlaceTy { ty, variant_index: None } }`,
    `pub fn multi_projection_ty( self, tcx: TyCtxt<'tcx>, elems: &[PlaceElem<'tcx>], ) -> PlaceTy<'tcx> { elems.iter().fold(self, |place_ty, &elem| place_ty.projection_ty(tcx, elem)) }`,
    `pub struct Place<'tcx>{pub local:Local,pub projection:&'tcx List<PlaceElem<'tcx>>,}`,
    `impl<'tcx> Place<'tcx>{`,
    `pub fn is_indirect(&self)->bool { self.projection.iter().any(|elem|elem.is_indirect()) }`,
    `pub fn ty_from<D>( local: Local, projection: &[PlaceElem<'tcx>], local_decls: &D, tcx: TyCtxt<'tcx>, ) -> PlaceTy<'tcx> where D: ?Sized + HasLocalDecls<'tcx>, { PlaceTy::from_ty(local_decls.local_decls()[local].ty).multi_projection_ty(tcx, projection) }`,
    `pub fn ty<D: ?Sized>(&self, local_decls: &D, tcx: TyCtxt<'tcx>) -> PlaceTy<'tcx> where D: HasLocalDecls<'tcx>, { Place::ty_from(self.local, self.projection, local_decls, tcx) }`,
    `impl From<Local> for Place<'_>{`,
    `fn from(local: Local) -> Self { Place { local, projection: List::empty() } }`,
  ];
  parts.forEach((part,i)=>signature(i===4?syntax:op,part));
  for(const [header,end] of [[1,4],[5,9],[9,11]]){
    const methods=parts.slice(header+1,end);
    const impl=op.source().implementations.some(({row,start})=>{
      const open=row.indexOf("{",start);
      if(!bind(row.slice(start,open+1),parts[header]))return false;
      const items=[...members(row,open)];
      return methods.every(text=>items.some(d=>bind(d.row.slice(d.start),text.replace(/^pub /,""))));
    });
    need(impl,"pointer projection methods "+parts[header]);
  }
  if(extra){
    const impl=op.source().implementations.filter(({row,start})=>bind(row.slice(start,row.indexOf("{")+1),parts[5]));
    for(const method of extra.source){
      const hits=impl.filter(({row})=>[...members(row,row.indexOf("{"))].some(m=>m.vis==="pub"&&bind(m.row.slice(m.start),method.replace(/^pub /,""))));
      need(hits.length===1,"missing place field projection");
    }
  }
  const source=parts.slice(0,4).join(" ")+"}"+[...parts.slice(4,9),...extra?.source??[]].join(" ")+"}"+parts.slice(9).join(" ")+"}";
  const ts=`export interface PlaceTy<tcx>{ty:Ty<tcx>,variant_index:Option<VariantIdx>,}
export class PlaceTy<tcx> extends Pair<tcx>{
    public static from_ty<tcx>(ty:Ty<tcx>):PlaceTy<tcx>{
        return new PlaceTy({ty,variant_index:None})
    }
    public multi_projection_ty(tcx:TyCtxt<tcx>,elems:List<PlaceElem<tcx>>):PlaceTy<tcx>{
        ${extra?"return iter(elems).fold(this,(place_ty,elem)=>absurd(elem))":"return iter(elems).fold<PlaceTy<tcx>>(this,(place_ty,elem)=>place_ty.projection_ty(tcx,elem))"}
    }
}
export interface Place<tcx>{local:Local,projection:List<PlaceElem<tcx>>,}
export class Place<tcx> extends Root<tcx>{
    public is_indirect():bool{const self=this;return iter(self.projection).any(elem=>${extra?"elem.is_indirect()":'typeof elem.is_indirect==="function"?elem.is_indirect():bug()'})}
    public static ty_from<D,tcx>(
        local:Local,projection:List<PlaceElem<tcx>>,local_decls:D&HasLocalDecls<tcx>,tcx:TyCtxt<tcx>,
    ):PlaceTy<tcx>{
        return PlaceTy.from_ty(local_decls${extra?"":".local_decls()"}[local>>>0].ty).multi_projection_ty(tcx,projection)
    }
    public ty<D extends HasLocalDecls<tcx>>(local_decls:D,tcx:TyCtxt<tcx>):PlaceTy<tcx>{
        const self=this;return Place.ty_from(self.local,self.projection,local_decls,tcx)
    }
${extra?.code??""}    public static from<tcx>(local:Local){
        return new Place<tcx>({local,projection:List.empty()})
    }
}
`;
  checkSimilarity(op.id+"::Place::from",source,ts);
  return ts;
}

export function pointerInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope;
  const names=new Set(["rustc_attr_ir::lang_items::LangItem","rustc_data_structures::thin_vec::ThinVec",
    "rustc_index::IndexVec","rustc_middle::mir::*","rustc_middle::ty","rustc_middle::ty::Ty","rustc_middle::ty::TyCtxt","tracing::debug","tracing::trace",
    ...["MutatingUseContext","NonMutatingUseContext","PlaceContext","Visitor"].map(k=>"rustc_middle::mir::visit::"+k)]);
  for(const u of d.uses){
    const p=u.path.join("::")+(u.glob?"::*":"");
    need(!u.vis&&!u.extern&&names.delete(p)&&(u.glob||u.local===u.path.at(-1)),"pointer import "+p);
  }
  need(!names.size&&!d.modules.length&&s.prelude("matches")&&s.prelude("Box"),"pointer imports");
  for(const k of ["trace","debug"]){
    const macro=s.macro(["tracing",k]),row=s.expand(["tracing",k],['"{:?}"',",","ty"]);
    need(macro?.owner.id==="tracing::macros"&&row?.includes(k.toUpperCase()),"pointer tracing "+k);
  }
  const mir=find(s,"Body").owner,op=mir.child("statement"),syntax=mir.child("syntax"),ty=find(s,"Ty").owner;
  const ir=ty.find(["ClosureArgs"])?.owner.find(["crate","TyKind"])?.owner;
  need(mir.id==="rustc_middle::mir"&&op&&syntax&&ir?.id==="rustc_type_ir::ty_kind","MIR pointer inputs");
  for(const k of ["BasicBlockData","LocalDecls","Statement","Local","LocalDecl","Place","Terminator","TerminatorKind",
      "UnwindAction","Operand","AssertKind","Location","SourceInfo","IndexVec","TyCtxt","Ty"])same(mir,k,find(s,k));
  const {spec,visitor,forInputs}=publishWalkBody(readVisitor(ctx,["visit_place","visit_statement"]));
  for(const k of ["MutatingUseContext","NonMutatingUseContext","PlaceContext"])same(find(s,"Visitor").owner,k,find(s,k));
  const tcx=find(s,"TyCtxt").owner,langs=find(tcx,"rustc_attr_ir::lang_items::LanguageItems").owner;
  same(langs,"LangItem",find(s,"LangItem"));
  signature(tcx,"pub fn lang_items(self)->&'tcx rustc_attr_ir::lang_items::LanguageItems{self.get_lang_items(())}");
  signature(ty.parent?.()?.child("queries"),"query get_lang_items(_:())->&'tcx LanguageItems");
  signature(ty.child("sty"),"pub fn kind(self)->TyKind<'tcx>");
  signature(ty.child("util"),"pub fn is_sized(self,tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>)->bool");
  signature(mir,"pub fn typing_env(&self,tcx:TyCtxt<'tcx>)->TypingEnv<'tcx>");
  signature(mir.child("basic_blocks"),"pub fn as_mut(&mut self)->&mut IndexVec<BasicBlock,BasicBlockData<'tcx>>");
  signature(mir,"pub type LocalDecls<'tcx>=IndexSlice<Local,LocalDecl<'tcx>>;");
  signature(mir,"impl<'tcx> HasLocalDecls<'tcx> for IndexVec<Local,LocalDecl<'tcx>>{#[inline] fn local_decls(&self)->&LocalDecls<'tcx>{self}}");
  signature(find(s,"IndexVec").owner,"pub fn push_with<F>(&mut self,func:F)->I where F:FnOnce(I,&mut IndexSlice<I,T>)->T,");
  signature(mir,`pub fn new_stmts(statements:ThinVec<Statement<'tcx>>,terminator:Terminator<'tcx>,is_cleanup:bool,)->BasicBlockData<'tcx>{
      BasicBlockData{statements,after_last_stmt_debuginfos:StmtDebugInfos::default(),terminator,is_cleanup,}}`);
  const un=enumChoices(find(s,"UnwindAction")).get("Unreachable");
  need(un&&!un.fields&&!un.tuple,"unreachable unwind");
  need(ctx.load(langs)?.includes("PanicImpl: sym("),"panic language item");
  const lang=ctx.link(langs),block=ctx.typeImport(s,["rustc_middle","mir","BasicBlock"],true);
  const env=ctx.typeImport(s,["rustc_middle","ty","TypingEnv"],true);
  const unwind=ctx.typeImport(s,["rustc_middle","mir","UnwindAction"],true);
  signature(op,`pub fn projection_ty<V:Debug>(self,tcx:TyCtxt<'tcx>,elem:ProjectionElem<V,Ty<'tcx>>,) -> PlaceTy<'tcx>`);
  const contract=`export type InputPlace<T>=m.Place<T>&{
    is_indirect():boolean;
    ty(decls:LocalDecls<T>,tcx:TyCtxt<T>):{ty:Ty<T>};
};
type Inputs<V,T>=V extends m.Place<T>?InputPlace<T>:
    V extends m.ConstOperand<T>|m.Ty<T>?V:
    V extends number|string|symbol|bigint|boolean ? V :
    V extends (...args:never[])=>unknown ? V :
    V extends object?{[K in keyof V]:Inputs<V[K],T>}:V;
export type Statement<T>=Inputs<m.Statement<T>,T>&m.Statement<T>;
`;
  const place=publishPlaces(ctx,mir,spec);
  ctx.provide(s,"api",`import type * as m from "${spec}";
import type {Local} from "${spec}";
import type {BasicBlock} from "${block}";
import type {TypingEnv} from "${env}";
import type {UnwindAction as U} from "${unwind}";
import type {LanguageItems} from "${lang}";
export {type bool,type Box,std} from "@rc2ts/compat";
export {type Operand,type AssertKind,type SourceInfo} from "${spec}";
export {type Local,type BasicBlock};
export {Visitor} from "${forInputs(contract)}";
export {type PlaceContext,MutatingUseContext,NonMutatingUseContext} from "${visitor}";
export {matchesPayload as matches} from "@rc2ts/collections";
export {trace,trace as debug} from "@rc2ts/flow";
export type {TypingEnv};
import {type PlaceContextInputs,type LocalDecls,type Ty} from "${place}";
export {Place,PlaceTy,ty,type LocalDecl,type LocalDecls,type Ty,type IndexVec} from "${place}";
export interface TyCtxt<T> extends PlaceContextInputs<T>{
    lang_items():LanguageItems;
}
${contract}export interface ThinVec<V>{
    raw:V[];
    split_off(i:number):ThinVec<V>;
    push(value:V):void;
}
export interface BasicBlockData<T>{
    statements:ThinVec<Statement<T>>;
    after_last_stmt_debuginfos:m.BasicBlockData<T>["after_last_stmt_debuginfos"];
    terminator:m.Terminator<T>;
    is_cleanup:boolean;
}
export const BasicBlockData={
    new_stmts<T>(statements:ThinVec<Statement<T>>,terminator:m.Terminator<T>,is_cleanup:boolean):BasicBlockData<T>{
        return {statements,after_last_stmt_debuginfos:[],terminator,is_cleanup};
    }
};
export interface Blocks<T> {
    raw:BasicBlockData<T>[];
    indices():{rev():Iterable<BasicBlock>};
    push_with(create:(next:BasicBlock,blocks:readonly BasicBlockData<T>[])=>BasicBlockData<T>):BasicBlock;
}
export interface Body<T>{
    typing_env(tcx:TyCtxt<T>):TypingEnv<T>;
    basic_blocks:{as_mut():Blocks<T>};
    local_decls:LocalDecls<T>;
}
const unreachable={tag:"Unreachable"} as const;
export const UnwindAction={Unreachable:unreachable as typeof unreachable&U};
type AssertData<T>=Omit<Extract<m.TerminatorKind<T>,{tag:"Assert"}>,"tag">;
export class Assert<T>{
    readonly tag="Assert";
    readonly cond;readonly expected;readonly msg;readonly target;readonly unwind;
    constructor(data:AssertData<T>){
      this.cond=data.cond;this.expected=data.expected;this.msg=data.msg;this.target=data.target;this.unwind=data.unwind;
    }
}
export const TerminatorKind={
    Assert<T>(data:AssertData<T>):m.TerminatorKind<T>{return new Assert<T>(data);}
};
export class Terminator<T>{constructor(public source_info:m.SourceInfo,public kind:m.TerminatorKind<T>){}}
export class Location{constructor(public block:BasicBlock,public statement_index:number){}}
`);
  return {api:ctx.relative(s,"api"),langs:lang};
}

export function emptyLocalTypes(){return `type PlaceElem<T>=Elem<T>&{is_indirect():boolean};
function iter<T extends PlaceElem<unknown>>(items:List<T>){
    if(items.length)throw TypeError("expected a local without projections");
    return new Empty<T>();
}
// Empty Rust slice iterator. The guard above rejects forged JavaScript input
// before either consumer, including a request to project a nonempty place.
class Empty<T>{
    any(test:(e:T)=>boolean):boolean{return false;}
    fold<U>(value:U,step:(x:U,e:never)=>U){return value;}
}
function absurd(value:never):never{throw TypeError("nonempty projection");}
type List<T>=readonly T[]&{readonly length:0};
const List={empty<T>():List<T>{return [] as const;}};
class Pair<T>{
    ty:Ty<T>;
    variant_index:Option<VariantIdx>;
    constructor(fields:{ty:Ty<T>;variant_index:Option<VariantIdx>}){
        this.ty=fields.ty;this.variant_index=fields.variant_index;
    }
}
class Root<T>{
    local:Local;
    projection:List<PlaceElem<T>>;
    protected constructor(fields:{local:Local;projection:List<PlaceElem<T>>}){
        this.local=fields.local;this.projection=fields.projection;
    }
}
`;}

// Borrowed projections use the compiler-supplied PlaceTy method. For
// Local -> Place the empty slice requires no external projection.
function pointerTypes(){return `type PlaceElem<T>=Elem<T>&{is_indirect():boolean};
function bug():never{throw TypeError("expected a local without projections or a typed projection");}
function iter<T extends PlaceElem<unknown>>(items:List<T>){
    if(items.length&&typeof items[0].is_indirect!=="function")bug();
    return new Slice(items);
}
class Slice<T>{
    constructor(readonly items:readonly T[]){}
    any(test:(e:T)=>boolean):boolean{return this.items.some(test);}
    fold<U>(value:U,step:(x:U,e:T)=>U){return this.items.reduce(step,value);}
}
type List<T>=readonly T[];
const List={empty<T>():List<T>{return [] as const;}};
class Pair<T>{
    projection_ty(this:PlaceTy<T>,tcx:TyCtxt<T>,elem:PlaceElem<T>):PlaceTy<T>{
        if(!tcx.PlaceTy)throw TypeError("missing PlaceTy.projection_ty");
        return tcx.PlaceTy.projection_ty(this,tcx,elem);
    }
    ty:Ty<T>;
    variant_index:Option<VariantIdx>;
    constructor(fields:{ty:Ty<T>;variant_index:Option<VariantIdx>}){
        this.ty=fields.ty;this.variant_index=fields.variant_index;
    }
}
class Root<T>{
    local:Local;
    projection:List<PlaceElem<T>>;
    constructor(fields:{local:Local;projection:List<PlaceElem<T>>}){
        this.local=fields.local;this.projection=fields.projection;
    }
}
`;}

// Place::from is used by visitors that turn bare Local operands back into
// places. Publish the same implementation used by the pointer-check passes.
export function publishPlaces(ctx:RecordIndex,mir:RecordScope,spec:string){
  const op=mir.child("statement"),syntax=mir.child("syntax"),ty=find(mir,"Ty").owner;
  const ir=ty.find(["ClosureArgs"])?.owner.find(["crate","TyKind"])?.owner;
  need(op&&syntax&&ir?.id==="rustc_type_ir::ty_kind","MIR place types");
  const idx=ctx.typeImport(mir,["rustc_abi","VariantIdx"],true);
  const env=ctx.typeImport(mir,["rustc_middle","ty","TypingEnv"],true);
  signature(op,`pub fn projection_ty<V:Debug>(self,tcx:TyCtxt<'tcx>,elem:ProjectionElem<V,Ty<'tcx>>,) -> PlaceTy<'tcx>`);
  const path="@/rustc_middle/mir/statement/place";
  ctx.provide(op,"place",`import type * as m from "${spec}";
import type {Local,PlaceElem as Elem} from "${spec}";
import type {VariantIdx} from "${idx}";
import type {TypingEnv} from "${env}";
import {None,type Option,type bool} from "@rc2ts/compat";
type TyCtxt<T>=PlaceContextInputs<T>&object;
export interface PlaceContextInputs<T>{
    PlaceTy?:{projection_ty(place:PlaceTy<T>,tcx:TyCtxt<T>,elem:PlaceElem<T>):PlaceTy<T>};
}
${variantTags(ir,"TyKind","ty")}
type Kind<T>={tag:ty.RawPtr;RawPtr:readonly [Ty<T>,m.Mutability]}|
    {tag:ty.Array;Array:readonly [Ty<T>,m.TyConst<T>]}|
    {tag:Exclude<ty,ty.Array|ty.RawPtr>};
export type Ty<T>=m.Ty<T>&{
    kind():Kind<T>;
    is_sized(tcx:TyCtxt<T>,env:TypingEnv<T>):boolean;
};
export type LocalDecl<T>={ty:Ty<T>};
export interface IndexVec<I,V>{
    local_decls():readonly V[];
    push(value:V):I;
}
export type LocalDecls<T> = IndexVec<Local,LocalDecl<T>>;
type HasLocalDecls<T> = {local_decls():readonly LocalDecl<T>[]};
${pointerTypes()}${fromLocal(op,syntax)}`,path);
  return path;
}
