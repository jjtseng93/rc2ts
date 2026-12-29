import {LoweringContext} from "../output/rustc_ast_lowering/src/contract";
import {Ident,LangItem,crate,rustc_hir,rustc_span,sym} from "../output/rustc_ast_lowering/src/contract.api";
import {type Expr,type Span,hir,Statement} from "../output/rustc_ast_lowering/src/block.api";
import {ItemLocalId} from "../src/hir-id";
import {Features} from "../output/rustc_feature/src/unstable";
type E=hir.Expr<void>;
type S=hir.Stmt<void>;
const base={lo:7,hi:11},gate=Features.default();
const requires={span:{lo:1,hi:4}} as Expr,ensures={span:{lo:4,hi:7}} as Expr;
const declarations=[{id:8,span:base,kind:Statement.Expr({span:base} as Expr)}];
function id(n:number):hir.HirId{return {owner:{def_id:{local_def_index:0}},local_id:new ItemLocalId(n)}}
let enabled=true;
class Builder extends LoweringContext<void>{
    n=0;
    readonly events:string[]=[];
    readonly arena={alloc<T>(v:T){return v},alloc_from_iter<T>(items:T[]){return items}};
    readonly tcx={features(){return gate},sess:{contract_checks(){return enabled}}};
    lower_node_id(n:number){return id(n)}
    lower_span(span:Span){return span}
    lower_item_ref():never{throw Error("unexpected item")}
    lower_pat():never{throw Error("unexpected pattern")}
    lower_ty_alloc():never{throw Error("unexpected type")}
    lower_unsafe_source():never{throw Error("unexpected unsafe block")}
    alias_attrs():never{throw Error("unexpected attributes")}
    lower_attrs():never{throw Error("unexpected attributes")}
    make(span:Span):E{return {span,hir_id:id(++this.n)} as E}
    lower_expr(e:Expr){this.events.push("declaration");return this.make(e.span)}
    lower_expr_mut(e:Expr){this.events.push(e===requires?"requires":"ensures");return this.make(e.span)}
    expr_unit(span:Span){this.events.push("unit");return this.make(span)}
    mark_span_with_reason(reason:typeof rustc_span.DesugaringKind.Contract,span:Span,allow:readonly string[]|null){
        if(reason!==9||allow!==crate.ALLOW_CONTRACTS||allow[0]!=="contracts_internals")throw Error("desugaring");
        return span;
    }
    pat_ident_binding_mode_mut(span:Span,ident:Ident,mode:typeof rustc_hir.BindingMode.NONE){
        if(mode.by_ref!==1||mode.mutability!==0||ident.span!==span)throw Error("binding");
        this.events.push(ident.name);
        return {pat:{} as hir.Pat<void>,id:id(++this.n)};
    }
    stmt_let_pat(_:null,span:Span,init:E|null,pat:hir.Pat<void>,source:hir.LocalSource):S{
        if(init===null||source!==hir.LocalSource.Contract)throw Error("implicit let");
        const hir_id=id(++this.n);
        return new hir.Stmt(hir_id,hir.StmtKind.Let({hir_id,pat,span,super_:null,ty:null,init,els:null,source}),span);
    }
    stmt_expr(span:Span,e:E):S{return new hir.Stmt(id(++this.n),hir.StmtKind.Expr(e),span)}
    block_all(span:Span,stmts:readonly S[],expr:E|null):hir.Block<void>{
        this.events.push("b"+stmts.length);
        return {span,hir_id:id(++this.n),stmts,expr,rules:hir.BlockCheckMode.DefaultBlock,targeted_by_break:false};
    }
    block_expr(e:E){return this.block_all(e.span,[],e)}
    block_expr_block(e:E){return this.expr_block(this.block_expr(e))}
    expr_block(block:hir.Block<void>){return this.make(block.span)}
    expr_ident(span:Span,ident:Ident,binding:hir.HirId){
        if(binding.local_id.index()===0)throw Error("unbound");
        this.events.push(ident.name===sym.__ret?"r":"c");
        return this.make(span);
    }
    expr_bool_literal(span:Span,val:boolean){if(val!==enabled)throw Error("session flag");return this.make(span)}
    expr(span:Span,kind:rustc_hir.ExprKind<void>){
        if(kind.tag!==13)throw Error("if");
        this.events.push(kind.alternative?"ifelse":"if");
        return this.make(span);
    }
    expr_call_lang_item_fn(span:Span,item:LangItem,args:readonly E[]){
        if(item!==LangItem.ContractBuildCheckEnsures||args.length!==1)throw Error("builder");
        this.events.push("build");return this.make(span);
    }
    expr_call_lang_item_fn_mut(span:Span,item:LangItem,args:readonly E[]){
        if(item===LangItem.ContractCheckRequires&&args.length===1)this.events.push("pre");
        else if(item===LangItem.ContractCheckEnsures&&args.length===2)this.events.push("post");
        else throw Error("call");
        return this.make(span);
    }
    expr_enum_variant_lang_item(span:Span,item:LangItem,args:readonly E[]){
        if(item===LangItem.OptionSome&&args.length===1)this.events.push("Some");
        else if(item===LangItem.OptionNone&&args.length===0)this.events.push("None");
        else throw Error("option");
        return this.make(span);
    }
}

function body(cx:Builder){
    cx.events.push("body");
    const operand=enabled?null:cx.make(base);
    const ret=cx.checked_return(operand);
    if(ret.tag!==26||(!cx.contract_ensures?ret.value!==operand:ret.value===operand||!ret.value))throw Error("return");
    return cx.make(base);
}
for(let mask=0;mask<8;mask++){
    enabled=mask<4;
    const cx=new Builder();
    const expected=!!(mask&2);
    cx.lower_contract(body,{requires:mask&1?requires:null,ensures:expected?ensures:null,declarations});
    console.log(cx.events.join(","));
}
