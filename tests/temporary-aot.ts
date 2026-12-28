import {Builder} from "../output/rustc_mir_build/src/builder/expr/as_temp";
import {ExprIndex,BlockIndex,Mutability,type Expr,type ExprId,type LocalDecl,type Block} from "../output/rustc_mir_build/src/builder/expr/as_temp.api";
import {Move,NeedsTemporary,type Scope,type Place,type Operand,type LintLevel} from "../output/rustc_mir_build/src/builder/expr/as_operand.api";
import {BlockAnd} from "../src/host-block";
import type {SourceInfo} from "../src/mir-inputs";
import {ItemLocalId} from "../src/hir-id";
import {Graph,Types,hir_id} from "./temp-state";

type Span=SourceInfo["span"];
function scope(tag:"IfThenRescope"|"Node",i=4){return {local_id:new ItemLocalId(i),data:{tag}};}
const region_scope=scope("IfThenRescope");
class Type{
  constructor(readonly never=false){}
  is_never(){return this.never;}
  needs_drop(){return true;}
  is_sized(){return true;}
}
class Tables{
  readonly blocks=new Map<number,Block>();
  readonly exprs=new Map<number,Expr<null>>();
  at(id:number){const v=this.exprs.get(id);if(!v)throw RangeError("id");return v;}
  block(id:number){const b=this.blocks.get(id);if(!b)throw RangeError("block");return b;}
  add<K extends Expr<null>["kind"]>(kind:K,never=false){
    const lo=this.exprs.size,ty=new Type(never);
    this.exprs.set(lo,{kind,ty,temp_scope_id:hir_id.local_id,span:{lo,hi:lo+1}});return ExprIndex.new(lo);
  }
}
class Locals{
  readonly rows=new Map<number,LocalDecl<null>>();
  at(id:number){const v=this.rows.get(id);if(!v)throw RangeError("local");return v;}
  push(v:LocalDecl<null>){const n=this.rows.size;this.rows.set(n,v);return n;}
}
class BlockContext{
  tail=false;
  currently_in_block_tail(){return this.tail?{tail_result_is_ignored:true,span:{lo:24,hi:25}}:null;}
}
export class Temps extends Builder<null>{
  readonly cfg=new Graph();
  readonly tcx=new Types();
  readonly thir=new Tables();
  readonly hir_id=hir_id;
  readonly local_decls=new Locals();
  readonly block_context=new BlockContext();
  readonly fixed_temps=new Map<ExprId,number>();
  fixed_temps_scope:Scope|null=scope("IfThenRescope");
  readonly events:string[]=[];
  local_scope(){return region_scope;}
  typing_env(){return {typing_mode:"PostAnalysis"};}
  source_info(span:Span){return {span,scope:1};}
  as_constant(expr:Expr<null>){return {span:expr.span,user_ty:null,const_:{ty:"()",value:null}};}
  in_scope<R extends number|Operand<null>>(region:[Scope,SourceInfo],lint:LintLevel,f:(self:this)=>BlockAnd<R>){
    if(region[0]!==region_scope||lint.data!==hir_id)throw Error("scope");
    this.events.push("enter");
    const v=f(this);
    this.events.push("end");
    return v;
  }
  schedule_drop_storage(span:Span,s:Scope,id:number){this.events.push("storage"+id);}
  schedule_drop_value(span:Span,s:Scope,id:number){this.events.push("value"+id);}
  schedule_backwards_incompatible_drop(span:Span,s:Scope,id:number){this.events.push("edition"+id);}
  expr_into_dest(p:Place<null>,block:number,id:ExprId){
    this.events.push("dest"+Number(p.local)+"."+Number(block)+"."+Number(id));
    return BlockAnd.unit(this.cfg.start_new_block());
  }
}
export function run(){
  const t=new Temps();
  const literal=t.thir.add({tag:"ZstLiteral",region_scope:undefined,hir_id:undefined,value:undefined,block:undefined,user_ty:null});
  const scoped=t.thir.add({tag:"Scope",region_scope,hir_id,value:literal,block:undefined});
  const ret=t.thir.add({tag:"Return",region_scope:undefined,hir_id:undefined,value:null,block:undefined});
  const block=BlockIndex.new(0);t.thir.blocks.set(block,{expr:null,targeted_by_break:false});
  const never=t.thir.add({tag:"Block",region_scope:undefined,hir_id:undefined,value:undefined,block},true);
  const life={temp_lifetime:region_scope,backwards_incompatible:scope("Node")};
  const first=t.as_temp(0,life,scoped,Mutability.Not);
  const local=t.local_decls.at(first.value);
  if(local.mutability!==Mutability.Not||local.source_info.scope!==0||local.local_info.value.tag!=="IfThenRescopeTemp")throw Error("local metadata");
  const again=t.as_temp(first.block,life,literal,Mutability.Mut);
  if(!Object.is(again.value,first.value)||t.fixed_temps.size!==1||t.local_decls.rows.size!==1)throw Error("deduplication");
  t.block_context.tail=true;
  const next=t.as_temp(again.block,life,ret,Mutability.Mut);
  t.block_context.tail=false;
  const end=t.as_temp(next.block,life,never,Mutability.Mut);
  t.thir.block(block).targeted_by_break=true;
  const second=t.as_temp(end.block,{temp_lifetime:null,backwards_incompatible:null},never,Mutability.Not);
  const out=t.as_operand(second.block,t.local_temp_lifetime(),scoped,{tag:"AggregateTemp"},NeedsTemporary.Maybe);
  if(!(out.value instanceof Move))throw Error("expected temp");
  return t;
}
if(import.meta.main){
  const t=run();
  console.log(t.events.join(","));
  for(let i=0;i<t.local_decls.rows.size;i++)console.log(t.local_decls.at(i).local_info.value.tag);
  for(const row of t.cfg.rows)for(const s of row)console.log(s.kind.tag,s.source_info.span.lo);
}
