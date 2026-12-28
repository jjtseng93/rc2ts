import {DropForgetUseless} from "../output/rustc_lint/src/drop_forget_useless";
import {ExprKind,Node,StmtKind,sym,ty,with_no_trimmed_paths,type Expr,type LateContext,type Ty} from "../output/rustc_lint/src/drop_forget_useless.imports";
import {NoCore,NoStd} from "../output/rustc_lint/src/utils.imports";
import {with_reduced_queries} from "../output/rustc_middle/src/ty/print/pretty.thread_flags";

class Span {
  constructor(readonly lo:number,readonly hi:number){}
  shrink_to_lo(){return new Span(this.lo,this.lo);}
  shrink_to_hi(){return new Span(this.hi,this.hi);}
  until(other:Span){return new Span(this.lo,other.lo);}
  find_ancestor_inside_same_ctxt(outer:Span){return this.hi<=outer.hi?this:null;}
}
class Kind<K extends ty,T,A>{
  constructor(readonly tag:K,readonly ty:T,readonly adt:A,readonly node=0){}
}
class Adt {is_manually_drop(){return true;}}
class Type {
  constructor(readonly data:ReturnType<Ty["kind"]>,readonly ref=false,readonly copy=false){}
  kind(){return this.data;}
  is_ref(){return this.ref;}
}
const ref=new Type(new Kind(ty.Int,null,null),true,true),copy=new Type(new Kind(ty.Bool,null,null),false,true);
const manual=new Type(new Kind(ty.Adt,null,new Adt()));
function ptr(t:Type){return new Type(new Kind(ty.RawPtr,t,null));}
class HKind<K extends ExprKind,P,A>{
  constructor(readonly tag:K,readonly path:P,readonly arg:A,readonly args:H[]=[],readonly qpath="",readonly node=0){}
}
let id=0;
class H {
  readonly hir_id=++id;
  constructor(readonly kind:Expr<unknown>["kind"],readonly span:Span,readonly data=ref,readonly effect=false){}
  can_have_side_effects(){return this.effect;}
}
class Res {
  constructor(readonly id:string){}
  opt_def_id(){return this.id;}
}
type Diagnostic=Parameters<LateContext<unknown>["emit_span_lint"]>[2];
class Context {
  tcx=this;
  name="";
  attr=-1;
  current:H|null=null;
  calls=0;
  fail=false;
  typeck_results(){return this;}
  type_dependent_def_id(){return this.name;}
  qpath_res(p:string){return new Res(p);}
  expr_ty(e:H){return e.data;}
  get_diagnostic_name(id:string){return id;}
  def_path_str(id:string){
    if(!with_no_trimmed_paths.get())throw Error("missing guard");
    if(this.fail)throw Error("printer failed");
    return "模組🦀::"+id;
  }
  type_is_copy_modulo_regions(t:Type){return t.copy;}
  hir_krate_attrs():{tag:0;v0:number}[]{return this.attr<0?[]:[{tag:0,v0:this.attr}];}
  parent_hir_node():{tag:Node.Arm;arm:{body:H}}{return {tag:Node.Arm,arm:{body:this.current!}};}
  hir_parent_iter(){return this;}
  nth(n:number):[number,{tag:Node.Stmt;stmt:{kind:{tag:StmtKind.Semi;e:H}}}]|null{
    this.calls++;
    return n===0?[0,{tag:Node.Stmt,stmt:{kind:{tag:StmtKind.Semi,e:this.current!}}}]:null;
  }
  emit_span_lint(lint:{name:string},span:Span,diag:Diagnostic){
    if("krate" in diag)console.log(lint.name,diag.krate);
    else console.log(lint.name,diag.fn_path,diag.sugg.tag,"from_fn" in diag?diag.from_fn:"-");
  }
}
const cx=new Context(),pass=new DropForgetUseless();
function probe(name:string,t:Type,method=false,effect=false){
  cx.name=name;
  const span=new Span(0,17),arg=new H(new HKind(ExprKind.Lit,null,null),new Span(5,11),t,effect);
  const path=new H(new HKind(ExprKind.Path,null,null,[],name),span);
  const expr=new H(method?new HKind(ExprKind.MethodCall,null,arg):new HKind(ExprKind.Call,path,null,[arg]),span);
  cx.current=expr;
  pass.check_expr(cx,expr);
}
probe(sym.mem_drop,ref);
probe(sym.mem_drop,ref,false,true);
probe(sym.mem_drop,copy);
probe(sym.mem_forget,ref);
probe(sym.mem_forget,copy);
probe(sym.ptr_drop_in_place,ptr(ref));
probe(sym.ptr_drop_in_place_self,ptr(copy),true);
probe(sym.mem_drop,manual);
cx.attr=NoStd;
probe(sym.ptr_drop_in_place,ptr(manual));
cx.attr=NoCore;
probe(sym.mem_drop,manual);
console.log(cx.calls,with_no_trimmed_paths.get());
cx.fail=true;
try{probe(sym.mem_drop,copy);}catch(e){console.log(String(e),with_no_trimmed_paths.get());}
const outer=with_no_trimmed_paths.new();
const inner=with_no_trimmed_paths.new();
inner.drop();
console.log(with_no_trimmed_paths.get(),with_reduced_queries.get());
outer.drop();
console.log(with_no_trimmed_paths.get());
