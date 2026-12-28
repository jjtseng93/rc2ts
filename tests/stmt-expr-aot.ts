import {Builder} from "../output/rustc_mir_build/src/builder/expr/stmt";
import type {Frame,Spanned,Target,TailCall} from "../output/rustc_mir_build/src/builder/expr/stmt.api";
import {CFG} from "../output/rustc_mir_build/src/builder/cfg";
import {BlockIndex,type Expr,type ExprId} from "../output/rustc_mir_build/src/builder/expr/as_temp.api";
import {Move,type Scope,type Place as TempPlace,type Operand,type LintLevel} from "../output/rustc_mir_build/src/builder/expr/as_operand.api";
import {AssignOp} from "../output/rustc_middle/src/mir/syntax.AssignOp.enum";
import {BlockAnd} from "../src/host-block";
import {Rvalue,BinOp,WithRetag,type SourceInfo,type Place} from "../src/mir-inputs";
import {Types,hir_id,region_scope,Tables,Locals} from "./temp-state";

type Span=SourceInfo["span"];
class Value{constructor(readonly block:number,readonly value:Rvalue<null>){}}
class TargetPlace{constructor(readonly block:number,readonly value:Place<null>){}}
class Frames{
  readonly stack:Frame[]=[];
  push(frame:Frame){this.stack.push(frame);}
  pop(){if(!this.stack.pop())throw Error("empty stack");}
  currently_in_block_tail(){
    for(let i=this.stack.length-1;i>=0;i--){
      const frame=this.stack[i];
      if("info" in frame)return frame.info;
    }
    return null;
  }
}
export class Statements extends Builder<null>{
  readonly cfg=new CFG<null,TailCall<null>>();
  readonly tcx=new Types();
  readonly thir=new Tables();
  readonly hir_id=hir_id;
  readonly local_decls=new Locals();
  readonly block_context=new Frames();
  readonly fixed_temps=new Map<ExprId,number>();
  readonly fixed_temps_scope=null;
  readonly events:string[]=[];
  local_scope(){return region_scope;}
  typing_env(){return {typing_mode:"PostAnalysis"};}
  source_info(span:Span){return {span,scope:1};}
  as_constant(expr:Expr<null>){return {span:expr.span,user_ty:null,const_:{ty:"()",value:null}};}
  in_scope<R extends number|Operand<null>|void>(region:[Scope,SourceInfo],lint:LintLevel,f:(self:this)=>BlockAnd<R>){
    if(region[0]!==region_scope||lint.data!==hir_id)throw Error("scope");
    this.events.push("enter");
    const v=f(this);
    this.events.push("end");
    return v;
  }
  schedule_drop_storage(span:Span,s:Scope,id:number){this.events.push("storage"+id);}
  schedule_drop_value(span:Span,s:Scope,id:number){this.events.push("value"+id);}
  schedule_backwards_incompatible_drop(span:Span,s:Scope,id:number){this.events.push("edition"+id);}
  expr_into_dest(p:TempPlace<null>,block:number,id:ExprId){
    this.events.push("dest"+Number(p.local)+"."+Number(block)+"."+Number(id));
    return BlockAnd.unit(block);
  }
  as_local_rvalue(block:number,id:ExprId){
    this.events.push("rhs"+Number(id));
    return new Value(block,Rvalue.Use<null>({tag:"Copy",data:{local:id,projection:[]}},WithRetag.Yes));
  }
  as_place(block:number,id:ExprId){
    this.events.push("lhs"+Number(id));return new TargetPlace(block,{local:id,projection:[]});
  }
  build_drop_and_replace(block:number,span:Span,place:Place<null>,value:Rvalue<null>){
    this.events.push("replace");this.cfg.push_assign(block,this.source_info(span),place,value);
    return BlockAnd.unit(block);
  }
  build_binary_op(block:number,op:BinOp,span:Span,ty:Expr<null>["ty"],lhs:{tag:"Copy";data:Place<null>},rhs:Operand<null>){
    if(!(rhs instanceof Move)||rhs.Move.projection.length)throw Error("rhs place");
    this.events.push(op===BinOp.Add?"add":"other");
    return new Value(block,Rvalue.BinaryOp<null>(op,[lhs,{tag:"Move",data:{local:rhs.Move.local,projection:[]}}]));
  }
  break_scope(block:number,value:ExprId|null,target:Target<null>,source:SourceInfo){
    this.events.push(target.tag);
    return BlockAnd.unit(block);
  }
  break_const_continuable_scope(block:number){this.events.push("const");return BlockAnd.unit(block);}
  record_operands_moved(args:readonly Spanned<Operand<null>>[]){this.events.push("moves"+args.length);}
  break_for_tail_call(block:number){this.events.push("tail");return BlockAnd.unit(block);}
}
export function run(){
  const b=new Statements();
  const entry=b.cfg.start_new_block();
  // Keep a fixed payload layout for the mixed THIR arena in this AOT caller.
  const z=b.thir.add({tag:"ZstLiteral",region_scope:undefined,hir_id:undefined,value:undefined,block:undefined,lhs:undefined,rhs:undefined,op:undefined,arg:undefined,user_ty:null});
  const rhs=b.thir.add({tag:"Deref",region_scope:undefined,hir_id:undefined,value:undefined,block:undefined,lhs:undefined,rhs:undefined,op:undefined,arg:z});
  const lhs=b.thir.add({tag:"Deref",region_scope:undefined,hir_id:undefined,value:undefined,block:undefined,lhs:undefined,rhs:undefined,op:undefined,arg:z},false,false);
  const a=b.thir.add({tag:"Assign",region_scope:undefined,hir_id:undefined,value:undefined,block:undefined,lhs,rhs,op:undefined,arg:undefined});
  const d=b.thir.add({tag:"Assign",region_scope:undefined,hir_id:undefined,value:undefined,block:undefined,lhs:rhs,rhs:lhs,op:undefined,arg:undefined});
  const scoped=b.thir.add({tag:"Scope",region_scope,hir_id,value:a,block:undefined,lhs:undefined,rhs:undefined,op:undefined,arg:undefined});
  const op=b.thir.add({tag:"AssignOp",region_scope:undefined,hir_id:undefined,value:undefined,block:undefined,lhs,rhs,op:AssignOp.AddAssign,arg:undefined});
  const ret=b.thir.add({tag:"Return",region_scope:undefined,hir_id:undefined,value:z,block:undefined,lhs:undefined,rhs:undefined,op:undefined,arg:undefined});
  const block=BlockIndex.new(0);b.thir.blocks.set(block,{expr:scoped,targeted_by_break:false});
  const nested=b.thir.add({tag:"Block",region_scope:undefined,hir_id:undefined,value:undefined,block,lhs:undefined,rhs:undefined,op:undefined,arg:undefined});
  b.stmt_expr(entry,scoped,null);
  b.stmt_expr(entry,d,null);
  b.stmt_expr(entry,op,null);
  b.stmt_expr(entry,nested,region_scope);
  b.stmt_expr(entry,ret,null);
  if(b.block_context.stack.length!==0)throw Error("stack");
  return b;
}
if(import.meta.main){
  const b=run();
  console.log(b.events.join(","));
  for(const s of b.cfg.statements(0))console.log(s.kind.tag,s.source_info.span.lo);
  const last=b.local_decls.at(1);
  console.log(last.local_info.value.tag,last.source_info.span.lo);
}
