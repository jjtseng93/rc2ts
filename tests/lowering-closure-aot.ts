import {ItemLocalId} from "../src/hir-id"
import {LoweringContext} from "../output/rustc_ast_lowering/src/expr/closure"
import {Attribute,Closure,Expr,AstTarget,NodeId,Const,CoroutineKind,ClosureBinder,CaptureBy,FnRetTy,FnDecl,GenericParam,
    Movability,Span,HirId,hir,Option,Coroutine,MoveExprState,Diagnostic} from "../output/rustc_ast_lowering/src/expr/closure.api"
function id(i:number):HirId{return {owner:{def_id:{local_def_index:1}},local_id:new ItemLocalId(i)}}
class Range{constructor(readonly lo:number,readonly hi:number){}}
const spans=new Range(1,5)
const errors:string[]=[]
class Lower extends LoweringContext{
    readonly arena={alloc<T>(value:T){return value},alloc_from_iter<T>(items:T[]){return items}}
    readonly move_expr_bindings:Option<MoveExprState>[]=[]
    coroutine_kind:Option<hir.CoroutineKind>=null
    lower_node_id(id_:NodeId){return id(id_)}
    lower_span(span:Span){return new Range(span.lo+4,span.hi+4)}
    attrs:Attribute[]=[]
    lower_attrs(i:HirId,a:readonly {id:number}[],s:Span,t:{tag:typeof AstTarget.Closure,v0:Closure}){
        if(i.local_id.index()!==8||a.length||s!==spans||t.v0!==c)throw Error("attributes")
        return this.attrs
    }
    with_move_expr_bindings<T>(state:Option<MoveExprState>,f:(cx:this)=>T):{result:T,state:Option<MoveExprState>}{
        this.move_expr_bindings.push(state)
        let result=f(this)
        return {result,state:this.move_expr_bindings.pop()!}
    }
    lower_expr_with_move_exprs(expr:hir.Expr,state:MoveExprState,body:Expr,span:Span){
        if(state.occurrences.length!==1||body.id!==24||span!==spans)throw Error("capture")
        const stmts=state.occurrences.map(m=>({hir_id:m.binding,span}))
        const block:hir.Block={hir_id:id(40),stmts,expr,span}
        return new hir.Expr(id(41),new WrappingBlock(block),span)
    }
    local_def_id(id:NodeId){return {local_def_index:id}}
    with_new_scopes<T>(span:Span,f:(cx:this)=>T):T{
        let old=this.coroutine_kind
        this.coroutine_kind=null
        let result=f(this)
        this.coroutine_kind=old
        return result
    }
    lower_fn_body(decl:FnDecl,contract:null,f:(cx:this)=>hir.Expr):hir.BodyId{return new hir.BodyId(f(this).hir_id)}
    lower_expr_mut(body:Expr):hir.Expr{
        this.move_expr_bindings[this.move_expr_bindings.length-1]!.occurrences.push({binding:id(11),id:2,pat:{hir_id:id(3)}})
        return new hir.Expr(id(body.id),{tag:hir.ExprKind.Tup,items:[]},spans)
    }
    lower_lifetime_binder(i:NodeId,params:readonly GenericParam[]){return params.map(x=>({hir_id:id(x.id)}))}
    lower_fn_decl(decl:FnDecl){return {inputs:decl.inputs.map(x=>({hir_id:id(x.id)}))}}
    lower_capture_clause(capture_clause:CaptureBy){return capture_clause}
    lower_constness(attrs:readonly Attribute[],c:Const):hir.Constness{return c.tag===0?{tag:0,always:false}:{tag:1}}
    dcx(){return this}
    emit_err(diag:Diagnostic){errors.push(diag.code)}
    span_err(span:Span,msg:string){errors.push(msg)}
    lower_body(f:(cx:this)=>{parameters:readonly hir.Param[],expr:hir.Expr}){return new hir.BodyId(f(this).expr.hir_id)}
    lower_coroutine_body_with_moved_arguments(decl:FnDecl,f:(cx:this)=>hir.Expr):{parameters:readonly hir.Param[],expr:hir.Expr}{return {parameters:[],expr:f(this)}}
    maybe_forward_track_caller(outer:HirId,inner:HirId){if(inner.local_id.index()!==24)throw Error("track")}
}
class WrappingBlock {
    readonly tag=hir.ExprKind.Block
    readonly label=null
    constructor(readonly block:hir.Block){}
}
const cx=new Lower()
const arg={id:5,span:spans}
const body:Expr={id:24,attrs:[],span:spans}
const c:Closure={
    binder:ClosureBinder.NotPresent,capture_clause:{tag:1},constness:{tag:1},coroutine_marker:null,
    movability:Movability.Static,fn_decl:{inputs:[arg,arg],output:FnRetTy.Default(spans)},body,fn_decl_span:spans,fn_arg_span:spans
}
function run(){
    const outer=cx.lower_expr_closure_expr({id:8,attrs:[],span:spans},c).kind
    if(outer.tag!==hir.ExprKind.Block)throw Error("wrapper")
    const {expr,stmts}=outer.block
    if(stmts.length!==1)throw Error("wrapper statements")
    const kind=expr!.kind
    if(kind.tag!==hir.ExprKind.Closure)throw Error("closure")
    const {kind:k,body,explicit_captures,bound_generic_params}=kind.closure
    if(cx.move_expr_bindings.length||cx.coroutine_kind!==null)throw Error("scope not restored")
    console.log(k.tag,body.hir_id.local_id.index(),explicit_captures[0]!.var_hir_id.local_id.index(),bound_generic_params.length,k.desugaring)
}
run()
cx.attrs=[{tag:0,v0:Coroutine}]
c.binder=ClosureBinder.For(spans,[arg])
run()
c.coroutine_marker={kind:CoroutineKind.Async,span:spans,closure_id:4,return_impl_trait_id:5}
c.constness={tag:0,span:spans}
run()
c.coroutine_marker.kind=CoroutineKind.Gen
run()
console.log(errors.join(","))
