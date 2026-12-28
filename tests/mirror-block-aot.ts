import {ThirBuildCx} from "../output/rustc_mir_build/src/thir/cx/block";
import {BlockIndex,ExprIndex,StmtIndex,hir,type Span,type Block,type Stmt} from "../output/rustc_mir_build/src/thir/cx/block.api";
import {ItemLocalId} from "../src/hir-id";
export type Names={expr:{text:string};pat:{binding:string};ty:{name:string};pattern:{binding:string,ty:string|null}};
export function key(i:number){return {owner:{def_id:{local_def_index:1}},local_id:new ItemLocalId(i)};}
export class Location implements Span{
  constructor(readonly lo:number,readonly end:number,readonly context=0,readonly parent:Location|null=null){}
  hi(){return this.end;}
  with_hi(end:number){return new Location(this.lo,end,this.context,this.parent);}
  find_ancestor_inside_same_ctxt(outer:Span){
    if(!(outer instanceof Location))throw Error("span");
    let current:Location|null=this;
    while(current&&(current.context!==outer.context||outer.lo>current.lo||outer.end<current.end))current=current.parent;
    return current;
  }
}
class Blocks{
  readonly list:Block[]=[];
  push(block:Block){return BlockIndex.new(this.list.push(block)-1);}
}
class Statements{
  readonly list:Stmt<Names>[]=[];
  push(stmt:Stmt<Names>){return StmtIndex.new(this.list.push(stmt)-1);}
}
export class Mirror extends ThirBuildCx<Names>{
  readonly thir={blocks:new Blocks(),stmts:new Statements()};
  readonly exprs:string[]=[];
  readonly steps:string[]=[];
  mirror_expr(expr:hir.Expr<Names>){
    this.steps.push(expr.text);
    return ExprIndex.new(this.exprs.push(expr.text)-1);
  }
  pattern_from_hir_with_annotation(pat:Names["pat"],ty:Names["ty"]|null){
    this.steps.push("pat:"+pat.binding);
    return {binding:pat.binding,ty:ty?.name??null};
  }
}
export function run(){
  const m=new Mirror(),span=new Location(0,36);
  const nested:hir.Block<Names>={targeted_by_break:true,span,hir_id:key(0),stmts:[],expr:{text:"else",span},
    rules:{tag:"UnsafeBlock",source:hir.UnsafeSource.CompilerGenerated}};
  const local:hir.LetStmt<Names>={pat:{binding:"值"},ty:{name:"u32"},init:{text:"🦀",span:new Location(2,31,2,new Location(3,29))},
    els:nested,hir_id:key(7),span};
  const lines:hir.Stmt<Names>[]=[
    {span,hir_id:key(2),kind:{tag:"Item",item:{id:3}}},
    {span,hir_id:key(3),kind:{tag:"Expr",statement:{text:"first",span}}},
    {span,hir_id:key(4),kind:{tag:"Let",local}},
    {span,hir_id:key(5),kind:{tag:"Semi",statement:{text:"next",span}}},
  ];
  const b:hir.Block<Names>={targeted_by_break:false,span,hir_id:key(1),stmts:lines,expr:{text:"tail",span},
    rules:{tag:"UnsafeBlock",source:hir.UnsafeSource.UserProvided}};
  const id=m.mirror_block(b);
  if(id!==1)throw Error("child order");
  m.mirror_block({...nested,expr:null,rules:hir.BlockCheckMode.DefaultBlock});
  return m;
}
if(import.meta.main){
  const m=run();
  console.log(m.steps.join(","));
  for(const b of m.thir.blocks.list)console.log(b.safety_mode.tag,b.expr,b.stmts.length);
  for(const {kind} of m.thir.stmts.list){
    if("Let" in kind){
      const v=kind.Let;
      const rem=v.remainder_scope.data;
      if(!("data" in rem))throw Error("remainder");
      console.log(kind.tag,rem.data,v.span.hi(),v.initializer,v.else_block);
    }else if("Expr" in kind)console.log(kind.tag,kind.Expr.expr);
  }
}
