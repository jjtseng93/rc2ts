import {bind} from "./choice-head";
import {definition} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {publishPassGraph} from "./patch-env";
import {find,same} from "./query-contract";
import type {RecordIndex,RecordScope} from "./record-index";
import {typeName} from "./record-fields";
import {unsignedScalar} from "./temp-projections";
import {need} from "./traversal-model";
import type {Directives} from "./use";
import {enumChoices} from "./walk-types";
import {scalarIntervals} from "./wrapping-intervals";

export const callbackSignature=`fn @build<'tcx>(tcx:TyCtxt<'tcx>,pointer:Place<'tcx>,pointee_ty:Ty<'tcx>,@context:PlaceContext,
    local_decls:&mut IndexVec<Local,LocalDecl<'tcx>>,stmts:&mut ThinVec<Statement<'tcx>>,source_info:SourceInfo,
    )->PointerCheck<'tcx> @@body`;

// Rust function items of the same signature occupy distinct slots in a
// statically typed table. The callable passed to the generic utility still
// dispatches the supplied item at each finding. No imports back into clients.
function functionItems(root:RecordScope,checks:RecordScope,scope:RecordScope,key:string){
  const items:string[]=[];
  for(const child of root.children()){
    if(child.id===scope.id){items.push(key);continue;}
    if(!child.source().tokens.includes("PointerCheck")||child.find(["PointerCheck"])?.owner.id!==checks.id)continue;
    for(const {row,start} of child.source().items.values()){
      const hit=bind(row.slice(start),callbackSignature);
      if(hit)items.push(hit.build[0]);
    }
  }
  items.sort();
  need(items.includes(key)&&new Set(items).size===items.length&&items.every(k=>k===typeName(k)&&
    !["constructor","prototype","__proto__"].includes(k)),"ambiguous function item");
  return items;
}

export function builderInputs(ctx:RecordIndex,d:Directives,mode:string,steps:Row,key:string){
  const s=ctx.scope,root=s.parent?.(),owner=find(s,"check_pointers").owner;
  const path=owner.id.replace(/^[^:]+/,"crate");
  const names=new Set(["rustc_attr_ir::lang_items::LangItem","rustc_data_structures::thin_vec::ThinVec",
    "rustc_index::IndexVec","rustc_middle::mir::visit::PlaceContext","rustc_middle::mir::*","rustc_middle::ty::Ty",
    "rustc_middle::ty::TyCtxt","crate::PassPolicy",...["PointerCheck","BorrowedFieldProjectionMode","check_pointers"].map(k=>path+"::"+k)]);
  for(const k of ["MutatingUseContext","NonMutatingUseContext"])if(steps.includes(k))names.add("rustc_middle::mir::visit::"+k);
  if(steps.includes("Scalar")){
    names.add("rustc_middle::mir::interpret::Scalar");
    names.add("rustc_abi::Align");
  }
  for(const u of d.uses){
    const p=u.path.join("::")+(u.glob?"::*":"");
    need(!u.vis&&!u.extern&&names.delete(p)&&(u.glob||u.local===u.path.at(-1)),"pointer builder import "+p);
  }
  need(root&&owner.parent?.()===root&&!names.size&&!d.modules.length&&s.prelude("Box")&&s.prelude("None"),"pointer builder imports");
  const pass=find(s,"crate::MirPass").owner;
  same(root,"PassPolicy",find(s,"PassPolicy"));
  signature(pass,"fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>);");
  signature(pass,"fn policy(&self,ctx:&PassCtx<'_>)->PassPolicy;");
  same(owner,"PointerCheck",find(s,"PointerCheck"));
  same(owner,"BorrowedFieldProjectionMode",find(s,"BorrowedFieldProjectionMode"));
  need(enumChoices(find(s,"BorrowedFieldProjectionMode")).has(mode),"field mode");
  const mir=definition(s,"Body","struct","rustc_middle::mir"),co=find(mir,"Const").owner;
  for(const k of ["Body","Local","Place","Rvalue","Operand","Statement","SourceInfo","AssertKind","StatementKind",
    "LocalDecl","ConstOperand","Const","ConstValue","CastKind","BinOp","UnOp","Ty","TyCtxt"])same(s,k,find(mir,k));
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const ty=tcx.parent?.(),session=find(tcx,"Session").owner;
  signature(session,"pub fn ub_checks(&self)->bool");
  signature(find(session,"Target").owner,"pub fn max_reliable_alignment(&self)->Align");
  signature(ty?.child("sty"),"pub fn new_imm_ptr(tcx:TyCtxt<'tcx>,ty:Ty<'tcx>)->Ty<'tcx>");
  signature(tcx,"pub fn mk_args(self,args:&[GenericArg<'tcx>])->ty::GenericArgs<'tcx>");
  signature(mir.parent?.()?.child("middle")?.child("lang_items"),"pub fn require_lang_item(self,lang_item:LangItem,span:Span)->DefId");
  signature(co,"pub fn from_bool(tcx:TyCtxt<'tcx>,v:bool)->Self");
  for(const src of [co,find(co,"Scalar").owner])signature(src,"pub fn from_target_usize(i:u64,cx:&impl HasDataLayout)->Self");
  signature(mir.child("statement"),`pub fn unevaluated_constant(tcx:TyCtxt<'tcx>,def_id:DefId,args:GenericArgs<'tcx>,span:Span,)->Self`);
  signature(mir,`pub fn with_source_info(ty:Ty<'tcx>,source_info:SourceInfo)->Self{
    LocalDecl{mutability:Mutability::Mut,local_info:ClearCrossCrate::Set(Box::new(LocalInfo::Boring)),ty,user_ty:None,source_info,}}`);
  signature(mir.child("statement"),`pub fn new(source_info:SourceInfo,kind:StatementKind<'tcx>)->Self{
    Statement{source_info,kind,debuginfos:StmtDebugInfos::default()}}`);
  const syntax=find(mir,"AssertKind").owner;
  signature(syntax,"MisalignedPointerDereference {required:O,found:O}, NullPointerDereference, NullReferenceConstructed,");
  for(const [ty,...variants] of [["CastKind","PtrToPtr","Transmute"],["UnOp","Not"],["BinOp","Ne","Eq","Sub","BitAnd"]]){
    const arms=enumChoices(find(mir,ty));
    for(const key of variants){
      const item=arms.get(key);
      need(item&&!item.fields&&!item.tuple,"expected unit "+ty+"::"+key);
    }
  }
  const langOwner=find(s,"LangItem").owner,lang=ctx.link(langOwner);
  const items=ctx.load(langOwner);
  need(items?.includes("SizeOf: sym(")&&items.includes("AlignOf: sym(")&&items.includes('"'+lang+'/@LangItem"'),"size/alignment language items");
  need(ctx.load(owner)?.includes("export function check_pointers<tcx,C extends TyCtxt<tcx>"),"pointer visitor provider");
  ctx.link(owner);
  const bin=ctx.typeImport(s,["rustc_middle","mir","BinOp"]),un=ctx.typeImport(s,["rustc_middle","mir","UnOp"]);
  const {scalarPath}=unsignedScalar(ctx,co);
  scalarIntervals({...ctx,scope:find(co,"Scalar").owner});
  publishPassGraph(ctx,root);
  const api=ctx.relative(owner,"checks"),base=ctx.relative(root,"api",true),checks=ctx.relative(owner);
  const functions=functionItems(root,owner,s,key);
  ctx.provide(owner,"checks",`import type {PassCtx} from "${base}";
import type {TyCtxt as Root} from "./@pass_manager";
import type * as m from "@/rustc_middle/mir/walk";
import type {Ty,TyCtxt as Queries,Place,SourceInfo} from "${checks}.api";
import type {CastKind as CastTag,BinOp as Binary,UnOp as Unary} from "types/rustc_middle/mir/syntax";
import type {ConstValue as Value} from "types/rustc_middle/mir";
import type {DefId} from "${lang}";
import {BinOp as Bin} from "${bin}";
import {UnOp as Un} from "${un}";
import type {Scalar as ScalarValue} from "${scalarPath}";
type Integer=ReturnType<typeof ScalarValue.from_uint>;
import {Align} from "@/rustc_abi/scalars";
import {LangItem} from "${lang}/@LangItem";
export {Align,LangItem};
export {type IndexVec,type ThinVec,type SourceInfo,type Local,type PlaceContext,type Ty,type Body,Place,MutatingUseContext,NonMutatingUseContext} from "${checks}.api";
export {type PointerCheck} from "${checks}";
export {None} from "@rc2ts/compat";
export type Decl<T>=import("${checks}.api").LocalDecl<T>;
export type LocalDecl<T>=Decl<T>;
export type Statement<T>=import("${checks}.api").Statement<T>;
export type Checked<S>={deref():{ub_checks():boolean}}&PassCtx<S>;
export type TyCtxt<T>=Root<T>&Queries<T>&{
    readonly sess:Root<T>["sess"]&{target:{max_reliable_alignment():Align}};
    readonly types:{bool:Ty<T>,usize:Ty<T>,unit:Ty<T>,i8:Ty<T>,u8:Ty<T>};
    readonly Ty:{new_imm_ptr(cx:TyCtxt<T>,ty:Ty<T>):Ty<T>};
    readonly Scalar:{from_target_usize(n:bigint,cx:TyCtxt<T>):Integer};
    readonly ConstValue:{from_target_usize(n:bigint,cx:TyCtxt<T>):Value,Scalar(scalar:Integer):Value};
    readonly Const:{Val(v:Value,ty:Ty<T>):m.Const<T>;from_bool(cx:TyCtxt<T>,v:boolean):m.Const<T>};
    readonly Operand:{unevaluated_constant(cx:TyCtxt<T>,id:DefId,args:m.GenericArgs<T>,span:m.Span):Constant<T>};
    require_lang_item(item:LangItem,span:m.Span):DefId;
    mk_args(args:readonly {tag:"Type",data:Ty<T>}[]):m.GenericArgs<T>;
};
export function into<T>(data:Ty<T>){return {tag:"Type" as const,data};}
export const LocalDecl={
    with_source_info<T>(ty:Ty<T>,source_info:SourceInfo){
        return {mutability:{tag:"Mut"},local_info:{tag:"Set",data:{tag:"Boring"}},ty,user_ty:null,source_info};
    }
};
export class Constant<T>{
    readonly tag="Constant";
    constructor(readonly payload:m.ConstOperand<T>){}
    clone():Constant<T>{
        return new Constant({span:this.payload.span,user_ty:this.payload.user_ty,const_:this.payload.const_});
    }
}
export class Copy<T>{
    readonly tag="Copy";
    constructor(readonly payload:Place<T>){}
}
export type Operand<T>=Copy<T>|Constant<T>;
export const Operand={
    Copy<T>(p:Place<T>){return new Copy(p);},
    Constant<T>(c:m.ConstOperand<T>){return new Constant(c);}
};
const cast={PtrToPtr:{tag:"PtrToPtr"},Transmute:{tag:"Transmute"}} as const;
export const CastKind=cast as typeof cast & {[K in keyof typeof cast]:CastTag};
export const BinOp=Bin as typeof Bin & {[K in keyof typeof Bin]:Binary};
export const UnOp=Un as typeof Un & {[K in keyof typeof Un]:Unary};
type ValueOf<T>=
    {kind:"Cast",Cast:[CastTag,Operand<T>,Ty<T>]}|
    {kind:"UnaryOp",UnaryOp:[Unary,Operand<T>]}|
    {kind:"BinaryOp",BinaryOp:[Binary,[Operand<T>,Operand<T>]]};
export class ValueRow<K extends string,C,B,U,R,D>{
    constructor(readonly kind:K,readonly Cast:C,readonly BinaryOp:B,readonly UnaryOp:U,readonly Ref:R,readonly Discriminant:D){}
}
export class Pair<P,R>{constructor(readonly lhs:P,readonly rvalue:R){}}
export const Rvalue={
    Cast<T>(tag:CastTag,op:Operand<T>,ty:Ty<T>):ValueOf<T>{return new ValueRow("Cast",[tag,op,ty] satisfies [CastTag,Operand<T>,Ty<T>],undefined,undefined,undefined,undefined);},
    UnaryOp<T>(op:Unary,value:Operand<T>):ValueOf<T>{return new ValueRow("UnaryOp",undefined,undefined,[op,value] satisfies [Unary,Operand<T>],undefined,undefined);},
    BinaryOp<T>(op:Binary,args:[Operand<T>,Operand<T>]):ValueOf<T>{return new ValueRow("BinaryOp",undefined,[op,args] satisfies [Binary,[Operand<T>,Operand<T>]],undefined,undefined,undefined);}
};
export class TempStatement<K>{
    readonly debuginfos=[];
    constructor(readonly source_info:SourceInfo,readonly kind:K){}
}
export class Assignment<R>{
    readonly kind="Assign";
    constructor(readonly Assign:R){}
}
type Write<T>={kind:"Assign",Assign:{lhs:Place<T>,rvalue:ValueOf<T>}};
export const StatementKind={
    Assign<T>(pair:Pair<Place<T>,ValueOf<T>>):Write<T>{return new Assignment(pair);}
};
export const Statement={
    new<T>(source_info:SourceInfo,kind:Write<T>):Statement<T>{return new TempStatement(source_info,kind);}
};
export class Reason<K extends string,R,F>{constructor(readonly tag:K,readonly required:R,readonly found:F){}}
export const AssertKind={
    NullPointerDereference:new Reason("NullPointerDereference",undefined,undefined),
    NullReferenceConstructed:new Reason("NullReferenceConstructed",undefined,undefined),
    MisalignedPointerDereference<T>(d:{required:Operand<T>,found:Operand<T>}){
        return new Reason("MisalignedPointerDereference",d.required,d.found);
    }
};
`);
  ctx.provide(owner,"callbacks",`import type {TyCtxt,Place,Ty,PlaceContext,IndexVec,LocalDecl,Local,ThinVec,Statement,SourceInfo,PointerCheck} from "${api}";
type Callback=<tcx>(
    tcx:TyCtxt<tcx>,pointer:Place<tcx>,pointee_ty:Ty<tcx>,context:PlaceContext,
    local_decls:IndexVec<Local,LocalDecl<tcx>>,stmts:ThinVec<Statement<tcx>>,source_info:SourceInfo,
)=>PointerCheck<tcx>;
class Items{
${functions.map(k=>"    "+k+"?:Callback;").join("\n")}
}
export const Callbacks=new Items();
export function builder(code:${functions.map(k=>JSON.stringify(k)).join("|")}){
    return function <tcx>(
        tcx:TyCtxt<tcx>,pointer:Place<tcx>,pointee_ty:Ty<tcx>,context:PlaceContext,
        local_decls:IndexVec<Local,LocalDecl<tcx>>,stmts:ThinVec<Statement<tcx>>,source_info:SourceInfo,
    ):PointerCheck<tcx>{
${functions.map(k=>"        if(code===\""+k+"\"&&Callbacks."+k+")return Callbacks."+k+
    "(tcx,pointer,pointee_ty,context,local_decls,stmts,source_info);").join("\n")}
        throw TypeError("missing pointer callback");
    }
}
`);
  return {api,base,checks,callbacks:ctx.relative(owner,"callbacks")};
}
