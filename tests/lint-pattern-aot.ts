import {LetUnderscore} from "../output/rustc_lint/src/let_underscore";
import {hir, sym,type NonBindingLet, type Span as S,type Lint} from "../output/rustc_lint/src/let_underscore.imports";
interface Span extends S{}
class Span{
  constructor(readonly pos:number){}
  until(other:Span){return this}
  shrink_to_hi(){return this}
  find_ancestor_inside(s:Span){return this}
}
class Ty{
  constructor(readonly id:string,readonly inner:Ty|null=null){}
  did(){return this.id}
  kind(){return {adt:this,args:this}}
  type_at(i:number):Ty{return this.inner??this}
  needs_drop(){return this.id!=="trivial"}
}
class Pat{
  readonly span=new Span(1);
  readonly kind={tag:hir.PatKind.Wild};
  constructor(readonly ty:Ty,readonly children:Pat[]=[]){}
  walk_always(f:(p:Pat)=>void){f(this);for(const child of this.children)child.walk_always(f)}
}
class Cx{
  tcx=this;
  is_diagnostic_item(name:string,id:string){return name===id}
  typing_env(){return null}
  typeck_results(){return this}
  pat_ty(pat:Pat){return pat.ty}
  emit_span_lint(l:Lint,s:unknown,d:NonBindingLet){console.log(l.name,d.tag,d.sub.drop_fn_start_end?.length??0,d.sub.is_assign_desugar)}
}
const visitor=new LetUnderscore(),cx=new Cx(),span=new Span(2);
const p=new Pat(new Ty("x"),[new Pat(new Ty(sym.DropGuard)),new Pat(new Ty(sym.Result,new Ty(sym.MutexGuard)))]);
visitor.check_local(cx,{source:hir.LocalSource.Normal,span,pat:p,init:{span}});
visitor.check_local(cx,{source:hir.LocalSource.AsyncFn,span,pat:p,init:{span}});
visitor.check_local(cx,{source:hir.LocalSource.Normal,span,pat:new Pat(new Ty("trivial")),init:{span}});
visitor.check_local(cx,{source:hir.LocalSource.Normal,span,pat:new Pat(new Ty("ordinary")),init:null});
visitor.check_local(cx,{source:hir.LocalSource.AssignDesugar,span,pat:new Pat(new Ty(sym.RwLockWriteGuard)),init:null});
