import {PtrNullChecks} from "../output/rustc_lint/src/ptr_nulls";
import {BinOpKind,LitKind,MiddleTy,TyKind,sym,LintNeverReturnsNullPtr,type UselessPtrNullChecksDiag,type InvalidNullArgumentsDiag} from "../output/rustc_lint/src/ptr_nulls.imports";

class Span {
  constructor(public lo:number,public hi=lo+1){}
  contains(x:Span){return this.lo<=x.lo&&x.hi<=this.hi;}
}
class Kind {
  Cast:{expr:H;ty:{kind:TyKind}}|null=null;
  MethodCall:{segment:number;expr:H;args:H[];span:Span}|null=null;
  Call:{path:H;args:H[]}|null=null;
  Path:{qpath:Id}|null=null;
  Binary:{op:{node:BinOpKind};left:H;right:H}|null=null;
  Lit:{spanned:{node:{tag:LitKind.Int;v:bigint}}}|null=null;
}
class Id {
  constructor(readonly name:string,readonly marked=false){}
  get_attrs():{tag:0;v0:number}[]{return this.marked?[{tag:0,v0:LintNeverReturnsNullPtr}]:[];}
  opt_def_id(){return this;}
}
class Ty {
  constructor(readonly n:number){}
  kind():{tag:MiddleTy.RawPtr;ty:Ty}{return {tag:MiddleTy.RawPtr,ty:this};}
  is_fn(){return this.n===1;}
  is_ref(){return this.n===2;}
  is_1zst(){return this.n===3;}
  is_ok_and(test:(l:Ty)=>boolean){return this.n!==4&&test(this);}
}
let next=0;
class H {
  readonly kind=new Kind();
  readonly hir_id=++next;
  readonly ty:Ty;
  readonly span:Span;
  constructor(n=0,readonly init:H|null=null){
    this.ty=new Ty(n);
    this.span=new Span(this.hir_id);
  }
  peel_blocks(){return this;}
}
class Context {
  readonly tcx=this;
  readonly methods=new Map<number,Id>();
  layouts=0;
  typeck_results(){return this;}
  typing_env(){return this;}
  as_query_input(t:Ty){return t;}
  layout_of(t:Ty){this.layouts++;return t;}
  expr_ty(e:H){return e.ty;}
  expr_ty_opt(e:H){return e.ty;}
  expr_or_init(e:H){return e.init??e;}
  type_dependent_def_id(id:number){return this.methods.get(id)??null;}
  qpath_res(p:Id){return p;}
  opt_item_ident(id:Id){return id.name;}
  get_diagnostic_name(id:Id){return id.name;}
  emit_span_lint(lint:{name:string},span:Span,diag:UselessPtrNullChecksDiag<unknown>|InvalidNullArgumentsDiag){
    console.log(lint.name,diag.tag,"fn_name" in diag?diag.fn_name:"-");
  }
}
const p=new PtrNullChecks(),cx=new Context();
function call(name:string,args:H[],marked=false){
  const path=new H(),e=new H();
  path.kind.Path={qpath:new Id(name,marked)};
  e.kind.Call={path,args};
  return e;
}
function method(name:string,expr:H,marked=false){
  const e=new H();
  e.kind.MethodCall={segment:0,expr,args:[],span:e.span};
  cx.methods.set(e.hir_id,new Id(name,marked));
  return e;
}
function cast(expr:H){
  const e=new H();
  e.kind.Cast={expr,ty:{kind:TyKind.Ptr}};
  return e;
}
class Spanned { constructor(readonly node:{tag:LitKind.Int;v:bigint}){} }
function lit(v:bigint,n:number){
  const e=new H(n);
  e.kind.Lit={spanned:new Spanned({tag:LitKind.Int,v})};
  return e;
}
class Op { constructor(readonly node:BinOpKind){} }
function binary(left:H,right:H,node:BinOpKind):H{
  const e=new H();
  e.kind.Binary={left,right,op:{node}};
  return e;
}
const nil=lit(0n,0),zst=lit(0n,3),ref=cast(new H(2)),fn=method(sym.ptr_cast_mut,new H(1));
p.check_expr(cx,call(sym.ptr_const_is_null,[fn]));
p.check_expr(cx,method(sym.ptr_is_null,ref));
p.check_expr(cx,method(sym.ptr_is_null,method("方法🦀",nil,true)));
p.check_expr(cx,call(sym.ptr_is_null,[call("函式🌳",[nil],true)]));
p.check_expr(cx,call(sym.ptr_copy,[nil,new H(0,call(sym.ptr_null_mut,[]))]));
p.check_expr(cx,call(sym.ptr_swap,[zst,nil]));
p.check_expr(cx,call(sym.slice_from_raw_parts_mut,[zst]));
p.check_expr(cx,call(sym.ptr_read,[lit(0n,4)]));
p.check_expr(cx,call(sym.ptr_read,[lit(1n<<100n,0)]));
p.check_expr(cx,call(sym.ptr_write,[]));
p.check_expr(cx,binary(ref,cast(nil),BinOpKind.Eq));
p.check_expr(cx,binary(call(sym.ptr_null,[]),fn,BinOpKind.Eq));
p.check_expr(cx,binary(ref,cast(nil),BinOpKind.Ne));
console.log(cx.layouts);
