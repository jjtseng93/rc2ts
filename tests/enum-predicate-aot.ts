import {DiffActivity as A,DiffMode as M,valid_input_activity,valid_ret_activity,valid_ty_for_activity} from "../output/rustc_ast/src/expand/autodiff_attrs";
import {TyKind,type fmt} from "../output/rustc_ast/src/expand/autodiff_attrs.imports";

class AstTy { constructor(readonly kind:TyKind){} }
class Writer {
  text="";
  readonly error=new Error("formatter stopped");
  constructor(private readonly limit=100){}
  write_str(s:string):fmt.Result{
    if(this.text.length>=this.limit)return {ok:false,error:this.error};
    this.text+=s;
    return {ok:true,value:undefined};
  }
}
if(M.all_modes().join()!=="Source,Forward,Reverse"||M.all_modes()!==M.all_modes())throw Error("modes");
if(A.all_activities().join()!=="None,Active,ActiveOnly,Const,Dual,Dualv,DualOnly,DualvOnly,Duplicated,DuplicatedOnly")throw Error("activities");
for(const str of ["","reverse","Forward🦀","FakeActivitySize","FakeActivitySize(None)","Dual\0"])
  if(M.from_str(str).ok||A.from_str(str).ok)throw Error(str);
let count=0;
for(const label of ["Error",...M.all_modes()]){
  const parsed=M.from_str(label);
  if(!parsed.ok)throw Error(label);
  const m=parsed.value,mode=new Writer();
  if(!m.fmt(mode).ok||mode.text!==label||m.is_fwd()!==(label==="Forward")||m.is_rev()!==(label==="Reverse"))throw Error(label);
  for(const key of A.all_activities()){
    const activity=A.from_str(key);
    if(!activity.ok)throw Error(key);
    const a=activity.value,text=new Writer();
    if(!a.fmt(text).ok||text.text!==key)throw Error(key);
    const dual=key.startsWith("Dual")||key==="Const",active=key.startsWith("Active"),dup=key.startsWith("Duplicated");
    if(a.is_dual_or_const()!==dual)throw Error(key);
    const ret=m.is_fwd()?dual:m.is_rev()&&(active||key==="Const");
    if(valid_ret_activity(m,a)!==(key==="None"||ret)||valid_input_activity(m,a)!==(ret||m.is_rev()&&dup))throw Error(label+key);
    for(const kind of [TyKind.Ptr,TyKind.Ref,TyKind.PinnedRef,TyKind.Infer]){
      const pointer=kind===TyKind.Ptr||kind===TyKind.Ref;
      if(valid_ty_for_activity(new AstTy(kind),a)!==(dual||active||dup&&pointer))throw Error(key+kind);
    }
    count++;
  }
}
for(const width of [null,0,4294967295]){
  const a=A.FakeActivitySize(width),out=new Writer(),fail=new Writer(1);
  if(a.is_dual_or_const()||valid_ty_for_activity(new AstTy(TyKind.Ref),a)||valid_input_activity(M.Reverse,a))throw Error("tuple");
  if(!a.fmt(out).ok||out.text!=="FakeActivitySize("+(width===null?"None":"Some("+width+")")+")")throw Error(out.text);
  const result=a.fmt(fail);
  if(result.ok||result.error!==fail.error||fail.text!=="FakeActivitySize(")throw Error("writer");
}
console.log(count);
