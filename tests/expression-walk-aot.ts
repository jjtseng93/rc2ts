import {StmtKind as S,FnKind as F,StructTailExpr as Tail,PlaceExprKind as Place,Visitor,Kind,type BodyId} from "../output/rustc_hir/src/intravisit.bodies";
import {TyKind} from "../output/rustc_hir/src/intravisit.walk";
import {Node,span} from "./hir-nodes";
import {Bodies,local,expr,lambda,constant,statement,block,hir} from "./nested-bodies-aot";

export class Reader extends Visitor<number>{
    readonly tcx=new Bodies();
    visit_nested_body(id:BodyId){this.tcx.log.push(String(id.hir_id.owner.def_id.local_def_index))}
    visit_name(){this.tcx.log.push("name")}
    visit_lit(){this.tcx.log.push("lit")}
}
export function cases(){
    const a=constant(1),b=constant(2),c=constant(3),typ=new Node({tag:TyKind.Never}),ident={name:{}};
    const label={ident},destination={label},qpath={};
    const inner=block([statement({tag:S.Expr,_0:a})],b);
    const pairs:{kind:Kind;expected:string}[]=[
        {kind:a.kind,expected:"1"},
        {kind:Kind.Array([a,b]),expected:"1 2"},
        {kind:Kind.Call(a,[b,c]),expected:"1 2 3"},
        {kind:Kind.MethodCall({},a,[b,c]),expected:"segment 1 2 3"},
        {kind:Kind.Use(a),expected:"1"},
        {kind:Kind.Tup([b,a]),expected:"2 1"},
        {kind:Kind.Binary(a,b),expected:"1 2"},
        {kind:Kind.Unary(a),expected:"1"},
        {kind:Kind.Lit({}),expected:"lit"},
        {kind:Kind.Cast(a,typ),expected:"1 type"},
        {kind:Kind.Type(a,typ),expected:"1 type"},
        {kind:Kind.DropTemps(a),expected:"1"},
        {kind:Kind.Let({},typ,a),expected:"1 pat type"},
        {kind:Kind.If(a,b,c),expected:"1 2 3"},
        {kind:Kind.Loop(inner,label),expected:"name 1 2"},
        {kind:Kind.Match(a,[{hir_id:hir(0),pat:{},guard:b,body:c}]),expected:"1 pat 2 3"},
        {kind:lambda(7).kind,expected:"generic decl 7"},
        {kind:Kind.Block(inner,null),expected:"1 2"},
        {kind:Kind.Assign(a,b),expected:"2 1"},
        {kind:Kind.AssignOp(a,b),expected:"2 1"},
        {kind:Kind.Field(a,ident),expected:"1 name"},
        {kind:Kind.Index(a,b),expected:"1 2"},
        {kind:Kind.Path(qpath),expected:"path"},
        {kind:Kind.AddrOf(a),expected:"1"},
        {kind:Kind.Break(destination,a),expected:"name 1"},
        {kind:Kind.Continue(destination),expected:"name"},
        {kind:Kind.Ret(a),expected:"1"},
        {kind:Kind.Become(a),expected:"1"},
        {kind:Kind.InlineAsm({}),expected:"asm"},
        {kind:Kind.OffsetOf(typ,[ident,ident]),expected:"type name name"},
        {kind:Kind.RawHandle({path:qpath,path_span:span,projections:[{tag:Place.Field,ident},{tag:Place.Deref}]}),expected:"path name"},
        {kind:Kind.Struct(qpath,[{hir_id:hir(0),ident,expr:a}],{tag:Tail.Base,base:b}),expected:"path name 1 2"},
        {kind:Kind.Repeat(a,{}),expected:"1 count"},
        {kind:Kind.Yield(a),expected:"1"},
        {kind:Kind.UnsafeBinderCast(a,typ),expected:"1 type"},
        {kind:Kind.Err(),expected:""},
    ];
    return pairs;
}
export function invoke(reader:Reader){
    reader.visit_fn({tag:F.ItemFn,generics:{}},{inputs:[]},{hir_id:hir(4)},span,local(4));
    reader.visit_fn({tag:F.Method,generics:null},{inputs:[]},{hir_id:hir(5)},span,local(5));
}
if(import.meta.main){
    for(let entry of cases()){
        let kind=entry.kind,expected=entry.expected;
        const reader=new Reader();
        reader.visit_expr(expr(kind));
        const actual=reader.tcx.log.join(" ");
        if(actual!==expected)throw Error(kind.tag+" "+actual);
    }
    const reader=new Reader();
    invoke(reader);
    console.log(reader.tcx.log.join(" "));
}
