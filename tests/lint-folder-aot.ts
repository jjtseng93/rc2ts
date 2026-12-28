import {ImproperGpuKernelLint} from "../output/rustc_lint/src/gpukernel_abi";
import {type LateContext,type TypeFolder,type ImproperGpuKernelArg,MissingGpuKernelExportName,Kind,ty,NoMangle,ExportName,ExternAbi} from "../output/rustc_lint/src/gpukernel_abi.imports";
class T {
  constructor(readonly tag:ty,readonly unit=true){}
  kind(){return this;}
  pointee_metadata_ty_or_projection(cx:Cx){return this;}
  is_unit(){return this.unit;}
  fold_with(f:TypeFolder<"_">){return f.fold_ty(this);}
  super_fold_with(f:TypeFolder<"_">){console.log("super",f.cx()===cx);return this;}
}
class Cx implements LateContext<"_">{
  tcx=this;
  fn_sig(){return this;}
  instantiate_identity(){return this;}
  skip_norm_wip(){return this;}
  instantiate_bound_regions_with_erased(sig:unknown){if(sig!==this)throw Error();return this;}
  inputs(){return [new T(ty.Bool),new T(ty.RawPtr),new T(ty.RawPtr,false),new T(ty.Str),new T(ty.Infer),new T(ty.Str)];}
  emit_span_lint(l:{name:string},span:unknown,d:typeof MissingGpuKernelExportName){console.log(l.name,span,d===MissingGpuKernelExportName);}
  emit_node_span_lint(l:{name:string},id:unknown,span:unknown,d:ImproperGpuKernelArg<"_">){console.log(l.name,id,span,d.ty.kind().tag===ty.Str);}
}
class Id{
  attr=0;
  get_attrs(){return this.attr?[{tag:0 as const,v0:{tag:this.attr}}]:[];}
}
const pass=new ImproperGpuKernelLint(),cx=new Cx(),id=new Id();
const header={abi:ExternAbi.GpuKernel};
class FunctionKind<K extends Kind>{
  sig={header};
  header=header;
  constructor(readonly tag:K){}
}
const item=new FunctionKind(Kind.ItemFn),method=new FunctionKind(Kind.Method);
const inputs:{hir_id:number;span:number}[]=[];
for(let i=1;i<=5;i++)inputs.push({hir_id:i,span:i+10});
const decl={inputs};
pass.check_fn(cx,item,decl,{},1,id);
id.attr=NoMangle;
pass.check_fn(cx,method,decl,{},2,id);
id.attr=ExportName;
pass.check_fn(cx,item,decl,{},3,id);
header.abi=ExternAbi.Rust;
pass.check_fn(cx,item,decl,{},4,id);
pass.check_fn(cx,new FunctionKind(Kind.Closure),decl,{},5,id);
