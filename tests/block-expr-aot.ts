import {StmtIndex} from "../output/rustc_mir_build/src/builder/block.api";
import {BlockIndex} from "../output/rustc_mir_build/src/builder/expr/as_temp.api";
import {ItemLocalId} from "../src/hir-id";
import {Destination,Statements,run} from "./stmt-expr-aot";
import {hir_id,region_scope} from "./temp-state";

class Pattern{constructor(readonly kind:{tag:"Binding"|"Wild"}){}}
class Range{constructor(readonly lo:number,readonly hi:number){}}
class Region {
    readonly data={tag:"Node"} as const;
    readonly local_id:ItemLocalId;
    constructor(private index:number){this.local_id=new ItemLocalId(index);}
    span(){return new Range(this.index,this.index+1);}
}
class Sample{
    constructor(readonly s:Statements,readonly body:ReturnType<typeof BlockIndex.new>,readonly els:ReturnType<typeof BlockIndex.new>,readonly span:{lo:number;hi:number}){}
}
export function sample(){
    const s=new Statements(),t=s.thir;
    const body=BlockIndex.new(0),els=BlockIndex.new(1),span=new Range(2,5);
    const id=t.add({tag:"ZstLiteral",region_scope:undefined,hir_id:undefined,value:undefined,block:undefined,lhs:undefined,rhs:undefined,op:undefined,arg:undefined,user_ty:null});
    const assign=t.add({tag:"Assign",region_scope:undefined,hir_id:undefined,value:undefined,block:undefined,lhs:id,rhs:id,op:undefined,arg:undefined});
    const init_scope=new Region(2);
    t.put(0,{tag:"Expr",Expr:{scope:region_scope,expr:assign}});
    t.put(1,{tag:"Let",Let:{remainder_scope:new Region(3),init_scope,pattern:new Pattern({tag:"Binding"}),initializer:null,hir_id,else_block:null,span}});
    t.put(2,{tag:"Let",Let:{remainder_scope:new Region(4),init_scope,pattern:new Pattern({tag:"Wild"}),initializer:id,hir_id,else_block:null,span}});
    t.put(3,{tag:"Let",Let:{remainder_scope:new Region(5),init_scope,pattern:new Pattern({tag:"Binding"}),initializer:id,hir_id,else_block:els,span}});
    t.blocks.set(body,{region_scope,span,expr:id,targeted_by_break:true,stmts:[StmtIndex.new(0),StmtIndex.new(1),StmtIndex.new(2),StmtIndex.new(3)]});
    t.blocks.set(els,{region_scope,span,expr:null,targeted_by_break:false,stmts:[]});
    return new Sample(s,body,els,span);
}
export function execute(){
    const e=sample(),s=e.s,body=e.body,els=e.els,si=s.source_info(s.thir.block(body).span);
    const entry=s.cfg.start_new_block();
    const end=s.ast_block(new Destination(0),entry,body,si);
    if(end.block!==entry||s.source_scope!==1||s.block_context.stack.length)throw Error("bad stack");
    const stop=s.cfg.assert_terminator(1).kind,fail=s.cfg.assert_terminator(2).kind;
    if(stop.tag!=="Unreachable"||fail.tag!=="Goto")throw Error("bad failure path");
    const m=s.cfg.statements(0);
    if(m.length!==1||m[0].kind.tag!=="Assign")throw Error("missing assignment");
    s.ast_block(new Destination(1,"Unit"),0,els,si);
    s.ast_block(new Destination(2,"Alias"),0,els,si);
    if(s.cfg.statements(0).length!==3)throw Error("unit and opaque assignments");
    return s;
}
if(import.meta.main){run();const s=execute();console.log(s.events.join(","));console.log(JSON.stringify(s.cfg.assert_terminator(2).kind));}
