import {builderBindings} from "./operand-inputs";
import {signature} from "./lint-handler";
import {choices} from "./filtered-records";
import {verifyEvent} from "./linked-schema";
import {find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import type {Captures} from "./choice-head";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// The same Builder owns both sides of the recursive operand / temporary
// calls. The input supplies expression evaluation and schedules the drops.
export function temporaryInputs(ctx:RecordIndex,d:Directives,a:Captures){
  const names=new Set(["HirId","Scope","ScopeData","TempLifetime","Builder","BlockAnd","BlockAndExtension","LintLevel"]);
  const s=builderBindings(ctx,d,names);
  verifyEvent(s,"debug",[a.fmt[0],",",a.local_decl[0],",","this",".","block_context"]);
  verifyEvent(s,"debug",["?",a.temp[0]]);
  const b=find(s,"Builder").owner,scope=find(s,"LintLevel").owner;
  const expr=b.child("expr"),operand=expr?.child("as_operand"),mut=find(s,"Mutability").owner;
  need(operand&&ctx.load(operand)?.includes("this.as_temp(")&&ctx.load(mut)?.includes("is_not(self: Mutability)"),"builder dependency");
  for(const k of ["Builder","BlockAnd","BlockAndExtension","LintLevel","ExprId","Local","TempLifetime","Mutability","Place"])
    same(operand,k,find(s,k));
  signature(b,"fn into_block(self)->BasicBlock{let Self(block,())=self;block}");
  signature(b,"fn currently_in_block_tail(&self)->Option<BlockTailInfo>{");
  signature(b,"fixed_temps:FxHashMap<ExprId,Local>,");
  signature(b,"fixed_temps_scope:Option<region::Scope>,");
  for(const k of ["schedule_drop_storage","schedule_drop_value","schedule_backwards_incompatible_drop"])
    signature(scope,"pub(crate) fn "+k+"(&mut self,span:Span,region_scope:region::Scope,local:Local,){");
  signature(expr?.child("into"),"pub(crate) fn expr_into_dest(&mut self,destination:Place<'tcx>,mut block:BasicBlock,expr_id:ExprId,)->BlockAnd<()>{");
  const ty=find(b,"TyCtxt").owner.parent?.();
  signature(ty?.child("sty"),"pub fn is_never(self)->bool{");
  signature(ty?.child("util"),"pub fn is_thread_local_static(self,def_id:DefId)->bool{");
  const region=find(s,"Scope").owner;
  for(const k of ["Scope","ScopeData"])need(region.source().items.get(k)?.attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq")),"scope equality");
  const mir=find(s,"LocalDecl").owner,stmt=find(s,"Statement").owner;
  signature(find(s,"StatementKind").owner,"StorageLive(Local),");
  signature(mir,"pub struct BlockTailInfo{pub tail_result_is_ignored:bool,pub span:Span,}");
  signature(mir,"StaticRef{def_id:DefId,is_thread_local:bool},");
  signature(mir,"ConstRef{def_id:DefId},");
  signature(mir,"BlockTailTemp(BlockTailInfo),");
  signature(mir,"IfThenRescopeTemp{if_then:HirId},");
  // These constructors only wrap data. Recheck their complete initializers.
  signature(mir,"pub fn new(ty:Ty<'tcx>,span:Span)->Self{Self::with_source_info(ty,SourceInfo::outermost(span))}");
  signature(mir,"pub fn outermost(span:Span)->Self{SourceInfo{span,scope:OUTERMOST_SOURCE_SCOPE}}");
  signature(mir,"pub struct SourceScope{const OUTERMOST_SOURCE_SCOPE=0;");
  signature(mir,"pub fn with_source_info(ty:Ty<'tcx>,source_info:SourceInfo)->Self{LocalDecl{mutability:Mutability::Mut,local_info:ClearCrossCrate::Set(Box::new(LocalInfo::Boring)),ty,user_ty:None,source_info,}}");
  signature(mir,"pub fn immutable(mut self)->Self{self.mutability=Mutability::Not;self}");
  const thir=find(s,"ExprKind").owner,block=find(s,"BlockId"),def=find(mir,"DefId");
  same(thir,"DefId",def);same(thir,"BlockId",block);
  signature(thir,"pub targeted_by_break:bool,");
  signature(thir,"pub expr:Option<ExprId>,");
  const kinds=choices(find(s,"ExprKind"));
  for(const k of ["StaticRef","NamedConst","ConstParam"])
    need(kinds.get(k)?.fields?.get("def_id")?.type.join()==="DefId","definition key");
  signature(thir,"ThreadLocalRef(DefId),");
  need(block.indexType&&block.indexMax&&kinds.get("Block")?.fields?.get("block")?.type.join()==="BlockId","block index");
  ctx.provide(s,"api",`import {Builder} from "${ctx.relative(operand)}";
import type {Scope as Region, Local, Expr as BaseExpr, Ty as BaseTy, TyCtxt as BaseContext, Operand, LocalInfo as Info, LintLevel as Lint, Place as Target} from "${ctx.relative(operand,"api")}";
export {ExprIndex, ExprKind, LintLevel, Place, assert, type BasicBlock, type ExprId, type Local, type TempLifetime} from "${ctx.relative(operand,"api")}";
import type {ExprId} from "${ctx.relative(operand,"api")}";
import type {SourceInfo, BlockAnd} from "@rc2ts/mir";
import type {HirId as Key} from "@rc2ts/collections";
import {newtype_index} from "@rc2ts/collections";
import type {BlockId} from "${ctx.relative(thir,"types")}";
import type {DefId} from "${ctx.relative(def.owner,"types")}";
import {Mutability} from "${ctx.relative(mut)}";
export {Mutability,MutabilityImpl} from "${ctx.relative(mut)}";
export {Statement} from "${ctx.relative(stmt,"marker")}";
export const StatementKind={StorageLive(StorageLive:number){return {tag:"StorageLive",StorageLive} as const;}};
export const BlockIndex=newtype_index<BlockId>(${block.indexMax});
export function HirId(data:Key){return data;}
export const ScopeData={IfThenRescope:"IfThenRescope"} as const;
export const Scope={eq(a:Region,b:Region|null){
    return b!==null&&a.local_id.index()===b.local_id.index()&&a.data.tag===b.data.tag&&
        (a.data.tag!=="Remainder"||b.data.tag==="Remainder"&&a.data.data===b.data.data);
}};
type Span=SourceInfo["span"];
export type BlockTailInfo={tail_result_is_ignored:boolean;span:Span};
export const LocalInfo={
    StaticRef({def_id,is_thread_local}:{def_id:DefId;is_thread_local:boolean}){return {tag:"StaticRef",def_id,is_thread_local} as const;},
    ConstRef({def_id}:{def_id:DefId}){return {tag:"ConstRef",def_id} as const;},
    BlockTailTemp(data:BlockTailInfo){return {tag:"BlockTailTemp",data} as const;},
    IfThenRescopeTemp({if_then}:{if_then:Key}){return {tag:"IfThenRescopeTemp",if_then} as const;},
    Boring:{tag:"Boring"} as const,
};
class SetInfo<T>{
    value:Info<T>=LocalInfo.Boring;
    as_mut(){return this;}
    unwrap_crate_local(){return this;}
}
class Source{constructor(public span:Span,readonly scope:number){}}
export class LocalDecl<T> {
    mutability=Mutability.Mut;
    readonly local_info=new SetInfo<T>();
    readonly user_ty=null;
    private constructor(readonly ty:Ty<T>,readonly source_info:SourceInfo){}
    static new<T>(ty:Ty<T>,span:Span){return new LocalDecl(ty, new Source(span,0));}
    immutable(){this.mutability=Mutability.Not;return this;}
}
export interface Ty<T> extends BaseTy<T>{is_never():boolean}
export interface Expr<T> extends BaseExpr<T>{readonly ty:Ty<T>}
export interface Block{expr:ExprId|null;targeted_by_break:boolean}
export abstract class BuilderState<T> extends Builder<T>{
    abstract readonly tcx:BaseContext<T> & {is_thread_local_static(def_id:DefId):boolean};
    abstract readonly local_decls:{at(id:Local): LocalDecl<T>;push(decl:LocalDecl<T>): Local};
    abstract readonly thir:{at(id:number): Expr<T>;block(id:BlockId):Block};
    abstract readonly fixed_temps_scope: Region|null;
    abstract readonly fixed_temps:Map<ExprId,Local>;
    abstract readonly block_context:{currently_in_block_tail():BlockTailInfo|null};
    abstract in_scope<R extends Local|Operand<T>>(region:[Region,SourceInfo], lint:Lint, fn:(self:this)=>BlockAnd<R>):BlockAnd<R>;
    abstract expr_into_dest(place:Target<T>,block:number,id:ExprId):BlockAnd<void>;
    abstract schedule_drop_storage(span:Span,scope:Region,temp:Local):void;
    abstract schedule_drop_value(span:Span,scope:Region,temp:Local):void;
    abstract schedule_backwards_incompatible_drop(span:Span,scope:Region,temp:Local):void;
}
`);
  return ctx.relative(s,"api");
}
