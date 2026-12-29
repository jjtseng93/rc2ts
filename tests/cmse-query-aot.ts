import {validate_cmse_abi} from "../output/rustc_hir_analysis/src/hir_ty_lowering/cmse"
import {ExternAbi,hir,ty,Inputs,LayoutError,type Span,type TyCtxt,type Ty,type TyAndLayout,type LayoutCx,type DiagCtxtHandle} from "../output/rustc_hir_analysis/src/hir_ty_lowering/cmse.inputs"

const errors:string[]=[]
const span=(lo:number)=>({lo,hi:lo+1})
const dcx:DiagCtxtHandle={
  struct_span_err(span:Span,message:string){
    return {with_code(code:number){return {emit(){errors.push(code+":"+span.lo+":"+message)}}}}
  },
  emit_err({spans,message,code}){errors.push(code+":"+spans.map(s=>s.lo).join(",")+":"+message)}
}
class Data implements TyAndLayout,Ty {
  constructor(readonly size_:bigint,readonly tag:number=ty.Bool,readonly value=0,readonly inference=false,readonly opaque=false,readonly wrapper:Data|null=null){}
  has_infer_types(){return this.inference}
  has_opaque_types(){return this.opaque}
  kind(){return this}
  get ty(){return this}
  get layout(){return this}
  peel_transparent_wrappers_from_non_1zst(cx:LayoutCx):TyAndLayout{
    if(cx.calc.cx!==tcx)throw Error("cx")
    return this.wrapper??this
  }
  align(){return {bytes(){return 4n}}}
  size(){return this}
  bytes(){return this.size_}
}
let variadic=false
const decl={inputs:[{span:span(1)},{span:span(2)},{span:span(3)},{span:span(4)},{span:span(5)},{span:span(6)}],output:{span(){return span(7)}},c_variadic(){return variadic}}
let active=true,foreign=true
function fn_sig(){return active?{decl}:null}
const tcx:TyCtxt={
  hir_node(){
    return active?{tag:hir.Node.Ty,ty:{kind:{tag:hir.TyKind.FnPtr,ptr:{decl}}},fn_sig}:{tag:hir.Node.Expr,fn_sig}
  },
  parent_hir_node(){return {tag:hir.Node.Item,item:{kind:foreign?hir.ItemKind.ForeignMod:hir.ItemKind.Const,span:span(8)},fn_sig}},
  hir_span(){return span(9)},
  arena:{alloc(err){return err}},
  instantiate_bound_regions_with_erased(sig){return sig.skip_binder()},
  erase_and_anonymize_regions(sig){return sig},
  layout_of({typing_env,value}){
    if(typing_env.typing_mode[0]!=="Codegen"||typing_env.param_env.caller_bounds.length!==0||!(value instanceof Data))throw Error("layout")
    if(value.size_===-1n)return {value:null,err:{tag:LayoutError.TooGeneric,ty:value}}
    if(value.size_===-2n)return {value:null,err:{tag:LayoutError.SizeOverflow,ty:value}}
    return {err:null,value}
  }
}
const entry=ExternAbi.CmseNonSecureEntry,call=ExternAbi.CmseNonSecureCall
function check(abi:ExternAbi,args:Data[],ret:Data){
  validate_cmse_abi(tcx,dcx,{owner:0,local_id:0},abi,{bound_vars(){return []},skip_binder(){return {inputs(){return new Inputs(args)},output(){return ret}}}})
}
const word=new Data(4n),bad=new Data(8n),ok=new Data(8n,ty.Int,ty.IntTy.I64),opaque=new Data(-1n,ty.Bool,0,false,true),generic=new Data(-1n),unknown=new Data(-2n),inf=new Data(1n,ty.Bool,0,true)
check("C",[bad],bad)
check(entry,[word,word,word,word,word,word],bad)
check(call,[bad,bad],ok)
check(call,[generic],generic)
check(call,[opaque],opaque)
check(entry,[opaque],opaque)
check(entry,[unknown],unknown)
check(call,[inf],inf)
check(entry,[],new Data(8n,ty.Bool,0,false,false,ok))
check(call,[],new Data(8n,ty.Uint,ty.UintTy.U64))
check(call,[],new Data(8n,ty.Float,ty.FloatTy.F64))
check(call,[],new Data(9n))
check(entry,[],word)
variadic=true
check(entry,[bad],bad)
active=false
check(entry,[],bad)
check(call,[],bad)
foreign=false
check(call,[],bad)
console.log(errors.join("\n"))
