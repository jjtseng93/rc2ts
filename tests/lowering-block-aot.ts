import {LoweringContext} from "../output/rustc_ast_lowering/src/block";
import {AstTarget,Statement,BlockCheckMode,ImplTraitContext,ImplTraitPosition,LocalKind,StmtKind,UnsafeSource,hir,
    type Block,type Local,type Expr,type Item,type Ty,type Pat,type Attribute,type Span,type Stmt,type MacCallStmt} from "../output/rustc_ast_lowering/src/block.api";
import {Features} from "../output/rustc_feature/src/unstable";
import type {Span as SourceSpan} from "../output/rustc_ast_lowering/src/stability.api";
import {ItemLocalId} from "../src/hir-id";
const span={lo:0,hi:7},features=Features.default(),item={} as Item,e={span} as Expr,p={} as Pat,ty={} as Ty;
const attrs=[{} as Attribute],log:string[]=[];
const value={hir_id:id(98),span} as hir.Expr<void>;
const pattern={} as hir.Pat<void>,dtype={} as hir.Ty<void>;
function id(n:number):hir.HirId{return {owner:{def_id:{local_def_index:8}},local_id:new ItemLocalId(n)}}
class Lower extends LoweringContext<void>{
    readonly arena={alloc<T>(value:T){return value},alloc_from_iter<T>(items:T[]){return items}};
    readonly tcx={features(){return features}};
    lower_node_id(n:number){log.push("id"+n);return id(n)}
    lower_span(s:Span){return {lo:s.lo+1,hi:s.hi+1}}
    lower_expr(v:Expr){if(v!==e)throw Error("expr");log.push("expr");return value}
    lower_pat(v:Pat){if(v!==p)throw Error("pat");log.push("pat");return pattern}
    lower_item_ref(i:Item){if(i!==item)throw Error("item");log.push("item");return {owner_id:id(101).owner}}
    lower_ty_alloc(t:Ty,ct:ImplTraitContext){
        if(t!==ty)throw Error("ty");
        if(ct.tag===3&&(ct.position!==ImplTraitPosition.Variable||ct.symbol!=="impl_trait_in_bindings"))throw Error("gate");
        log.push("ty"+ct.tag);
        return dtype;
    }
    lower_unsafe_source(u:UnsafeSource){return u===UnsafeSource.UserProvided?hir.UnsafeSource.UserProvided:hir.UnsafeSource.CompilerGenerated}
    alias_attrs(i:hir.HirId,t:hir.HirId){log.push(i.local_id.index()+"->"+t.local_id.index())}
    lower_attrs(i:hir.HirId,a:readonly Attribute[],s:Span,target:AstTarget){
        if(a!==attrs||s!==span||target.stmt.kind.tag!==StmtKind.Let)throw Error("attrs");
        log.push("attrs"+i.local_id.index()+"@"+target.stmt.id);
        return [];
    }
}
const ctx=new Lower();
const tail:Stmt={id:22,span,kind:Statement.Expr(e)};
const empty:Stmt={id:23,span,kind:Statement.Empty()};
const other:Block={id:11,stmts:[tail],rules:{tag:BlockCheckMode.Default},span};
class Initial<K extends LocalKind,V extends Expr|null,B extends Block|null>{
    constructor(readonly tag:K, readonly initial:V,readonly otherwise:B){}
    init(){return this.initial}
}
const local:Local={id:2,super_:span,kind:new Initial(LocalKind.InitElse,e,other),span,pat:p,ty,attrs};
const declared:Local={id:5,super_:null,kind:new Initial(LocalKind.Decl,null,null),span,pat:p,ty:null,attrs};
const initialized:Local={id:6,super_:null,kind:new Initial(LocalKind.Init,e,null),span,pat:p,ty:null,attrs};
const stmts:Stmt[]=[
  {id:1,span,kind:Statement.Let(local)},{id:3,span,kind:Statement.Item(item)},
  tail,{id:4,span,kind:Statement.Semi(e)},empty,tail,
];
const block:Block={id:0,stmts,rules:{tag:BlockCheckMode.Unsafe,field:UnsafeSource.UserProvided},span};
const result=ctx.lower_block(block,true);
console.log(log.join(","));
if(result.expr!==value||!result.targeted_by_break||result.rules.tag!==1||result.rules.u!==1||result.stmts.length!==4)throw Error("block");
let kinds="";
for(const s of result.stmts){
    if(s.span.hi!==8)throw Error("span");
    kinds+=s.kind.tag;
    if(s.kind.tag===0){
        const l=s.kind.local;
        if(l.pat!==pattern||l.ty!==dtype||l.init!==value||l.super_?.lo!==1||l.source!==0||
            l.els?.targeted_by_break!==false||l.els.expr!==value||l.els.rules.tag!==0)throw Error("let");
    }else if(s.kind.tag===1){
        if(s.kind.item_id.owner_id.def_id.local_def_index!==8)throw Error("item");
    }else if(s.kind.expr!==value)throw Error("expression");
}
console.log(kinds);
log.length=0;
features.set_enabled_lang_feature({gate_name:"impl_trait_in_bindings",attr_sp:{} as SourceSpan,stable_since:null});
ctx.lower_block(block,false);
if(log[2]!=="ty2")throw Error("enabled");
const {stmts:last,expr}=ctx.lower_stmts([{id:8,span,kind:Statement.Let(declared)},{id:9,span,kind:Statement.Let(initialized)},tail,empty]);
const a=last[0].kind,b=last[1].kind;
console.log(a.tag===0&&a.local.init===null,b.tag===0&&b.local.init===value,last.length,expr===null);
try{ctx.lower_stmts([{id:10,span,kind:Statement.MacCall({} as MacCallStmt)}])}
catch(error){console.log(String(error))}
