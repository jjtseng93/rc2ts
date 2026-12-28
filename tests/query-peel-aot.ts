import {peel_casts,std_or_core} from '../output/rustc_lint/src/utils';
import {sym,NoCore,NoStd} from '../output/rustc_lint/src/utils.imports';
class Kind {
  Cast:{expr:H;ty:unknown}|null=null;
  MethodCall:{segment:unknown;expr:H;args:H[];span:unknown}|null=null;
  Call:{path:H;args:H[]}|null=null;
  Path:{qpath:string}|null=null;
}
class H {
  readonly kind=new Kind();
  constructor(readonly hir_id:number,readonly init:H|null=null,readonly inner:H|null=null){}
  peel_blocks():H{return this.inner??this}
}
class Ctx {
  tcx=this;
  constructor(readonly attrs:{tag:0;v0:number}[]){}
  hir_krate_attrs(){return this.attrs;}
  get_diagnostic_name(id:string){return id}
  typeck_results(){return this}
  type_dependent_def_id(id:number){return id===3?sym.ptr_cast:null}
  qpath_res(path:string,id:number){return new Res(path)}
  expr_or_init(e:H){return e.init??e}
}
class Res{
  constructor(public id:string){}
  opt_def_id(){return this.id}
}
const base=new H(1),cast=new H(2),method=new H(3),call=new H(4),path=new H(5);
cast.kind.Cast={expr:base,ty:0};
method.kind.MethodCall={segment:0,expr:cast,args:[],span:0};
path.kind.Path={qpath:sym.transmute};
call.kind.Call={path,args:[method]};
const cx=new Ctx([]);
console.log(peel_casts(cx,new H(7,null,new H(6,call))).hir_id,std_or_core(cx),std_or_core(new Ctx([{tag:0,v0:NoStd}])),std_or_core(new Ctx([{tag:0,v0:NoCore}])));
method.kind.MethodCall.args.push(base);
console.log(peel_casts(cx,call).hir_id);
method.kind.MethodCall.args.pop();
path.kind.Path.qpath="🦀";
console.log(peel_casts(cx,call).hir_id);
call.kind.Call.args.push(base);
path.kind.Path.qpath=sym.ptr_from_ref;
console.log(peel_casts(cx,call).hir_id);
