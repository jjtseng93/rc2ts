import {Builder} from "../output/rustc_mir_build/src/builder/block";
import type {FrameData,Block,Pattern,Stmt,DeclareLetBindings,ForGuard,ScheduleDrops,LintLevel} from "../output/rustc_mir_build/src/builder/block.api";
import type {Spanned,Target,TailCall} from "../output/rustc_mir_build/src/builder/expr/stmt.api";
import {CFG} from "../output/rustc_mir_build/src/builder/cfg";
import {BlockIndex,type Expr,type ExprId} from "../output/rustc_mir_build/src/builder/expr/as_temp.api";
import {Move,type Scope,type Place as TempPlace,type Operand} from "../output/rustc_mir_build/src/builder/expr/as_operand.api";
import {AssignOp} from "../output/rustc_middle/src/mir/syntax.AssignOp.enum";
import {BlockAnd} from "../src/host-block";
import {Rvalue,BinOp,WithRetag,type SourceInfo,type Place} from "../src/mir-inputs";
import {Type,Types,hir_id,region_scope,Tables,Locals} from "./temp-state";

type Span=SourceInfo["span"];
class Value{constructor(readonly block:number,readonly value:Rvalue<null>){}}
class TargetPlace{constructor(readonly block:number,readonly value:Place<null>){}}
class Stored{
  readonly tag;
  readonly ignores;
  readonly info;
  constructor(frame:FrameData){
    this.tag=frame.tag;
    this.info=frame.tag==="TailExpr"?frame.info:null;
    this.ignores=frame.tag==="Statement"?frame.ignores_expr_result:this.info!==null&&this.info.tail_result_is_ignored;
  }
}
class View{
  constructor(readonly tag:string){}
  is_tail_expr(){return this.tag==="TailExpr";}
  is_statement(){return this.tag==="Statement";}
}
class Frames{
  readonly stack:Stored[]=[];
  push(frame:FrameData){this.stack.push(new Stored(frame));}
  pop(){if(!this.stack.length)throw Error("empty frame");const v=this.stack[this.stack.length-1];this.stack.pop();return new View(v.tag);}
  currently_ignores_tail_results(){
    if(!this.stack.length)return false;
    const frame=this.stack[this.stack.length-1];
    return frame.ignores;
  }
  currently_in_block_tail(){
    for(let i=this.stack.length-1;i>=0;i--){
      const frame=this.stack[i];
      if(frame.info!==null)return frame.info;
    }
    return null;
  }
}
class Element<T>{constructor(readonly kind:T){}}
class Thir extends Tables{
  override readonly blocks=new Map<number,Block>();
  readonly stmts=new Map<number,Element<Stmt<null>["kind"]>>()
  put(id:number,kind:Stmt<null>["kind"]){this.stmts.set(id,new Element(kind));};
  override block(id:number){const b=this.blocks.get(id);if(!b)throw RangeError("block");return b;}
  stmt(id:number){const v=this.stmts.get(id);if(!v||id<0)throw RangeError("stmt");return v;}
}
class Source{readonly span:Span;constructor(range:Span,readonly scope:number){this.span=range;}}
class TypeTable{readonly unit="()";readonly never=new Type(true);}
class Context extends Types{readonly types=new TypeTable();}
class Alias{readonly kind={tag:"Opaque"} as const;}
export class Destination{
  readonly projection:never[]=[];
  constructor(readonly local:number,private name="Never"){}
  ty(){return {ty:this};}
  is_unit(){return this.name==="Unit";}
  kind(){
    if(this.name==="Alias")return {tag:"Alias",alias:new Alias()} as const;
    return {tag:"Never",alias:undefined} as const;
  }
}
export class Statements extends Builder<null>{
  readonly cfg=new CFG<null,TailCall<null>>();
  readonly tcx=new Context();
  readonly thir=new Thir();
  readonly hir_id=hir_id;
  readonly local_decls=new Locals();
  readonly block_context=new Frames();
  readonly fixed_temps=new Map<ExprId,number>();
  readonly fixed_temps_scope=null;
  readonly events:string[]=[];
  source_scope=1;
  readonly region_scope_tree={};
  in_breakable_scope(loop:number|null,destination:Place<null>,span:Span,fn:(self:this)=>BlockAnd<void>|null){
    this.events.push("breakable");
    const r=fn(this);
    if(!r)throw Error("no return");
    return r;
  }
  in_if_then_scope(scope:Scope,span:Span,fn:(self:this)=>BlockAnd<void>):[number,number]{
    this.events.push("if"+scope.local_id.index());
    const r=fn(this);
    return [r.block,this.cfg.start_new_block()];
  }
  push_scope(scope:Scope){this.events.push("push"+scope.local_id.index());}
  pop_scope(scope:Scope,block:number){this.events.push("pop"+scope.local_id.index());return BlockAnd.unit(block);}
  new_source_scope(span:Span){this.events.push("new"+span.lo);return span.lo;}
  temp(ty:Type,span:Span){if(!ty.is_never())throw Error("temp");return new Destination(7);}
  declare_bindings(visible:number|null,span:Span,p:Pattern,guard:ExprId|null,opt:[Place<null>|null,Span]|null){
    this.events.push(p.kind.tag+(opt?opt[0]?"?":"=":""));return visible;
  }
  expr_into_pattern(block:number,p:Pattern,id:ExprId){this.events.push("init"+Number(id));return BlockAnd.unit(block);}
  lower_fallible_let(block:number,p:Pattern,id:ExprId,source:number|null,span:Span,declare:DeclareLetBindings){
    this.events.push("fallible"+declare);return BlockAnd.unit(block);
  }
  visit_primary_bindings(p:Pattern,fn:(self:this,node:typeof hir_id,span:Span)=>void){
    if(p.kind.tag==="Binding")fn(this,hir_id,{lo:2,hi:3});
  }
  storage_live_binding(block:number,node:typeof hir_id,span:Span,shorthand:boolean,guard:ForGuard,drop:ScheduleDrops){
    this.events.push("storage"+guard+drop);return new Destination(3);
  }
  schedule_drop_for_binding(){this.events.push("drop");}
  local_scope(){return region_scope;}
  typing_env(){return {typing_mode:"PostAnalysis"};}
  source_info(span:Span):SourceInfo{return new Source(span,this.source_scope);}
  as_constant(expr:Expr<null>){return {span:expr.span,user_ty:null,const_:{ty:"()",value:null}};}
  in_scope<R extends number|Operand<null>|void>(region:[Scope,SourceInfo],lint:LintLevel,f:(self:this)=>BlockAnd<R>){
    if(lint.tag==="Explicit"&&!("data" in lint))throw Error("scope");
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
  const block=BlockIndex.new(0);b.thir.blocks.set(block,{expr:scoped,targeted_by_break:false,region_scope,span:{lo:1,hi:3},stmts:[]});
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
