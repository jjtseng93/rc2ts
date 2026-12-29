import {Builder} from "../output/rustc_mir_build/src/builder/misc";
import {CFG,Const,LocalDecl,IndexVec,type Place} from "../output/rustc_mir_build/src/builder/misc.api";
import {ParamEnv,TypingEnv,type PseudoCanonicalInput} from "../output/rustc_middle/src/ty/mod.queryEnv";

class Size {
  constructor(private width:number){}
  bits(){return this.width;}
  bytes(){return this.width/8;}
  truncate(value:bigint){return BigInt.asUintN(this.width,value);}
}
class Layout{
  constructor(private width:number){}
  unwrap_or_else(f:(reason:string)=>never){
    if(this.width<0)return f("layout 🦀");
    return {size:new Size(this.width)};
  }
}
class Context {
  types={usize:"usize"};
  modes="";
  layout_of(input:PseudoCanonicalInput<string,string>){
    this.modes+=input.typing_env.typing_mode[0]+"/";
    const ty=input.value;
    return new Layout(ty==="usize"?64:ty==="u128"?128:ty==="bool"||ty==="u8"?8:-1);
  }
}
class Inference{
  constructor(private env:ParamEnv<string>){}
  typing_env(env:ParamEnv<string>){return TypingEnv.new(env,"Analysis");}
  type_is_copy_modulo_regions(env:ParamEnv<string>,ty:string){
    if(this.env!==env)throw Error("wrong environment");
    return ty==="usize"||ty==="bool";
  }
}
const info={span:{lo:2,hi:8},scope:9},tcx=new Context(),env=ParamEnv.empty<string>();
const locals=new IndexVec<number,LocalDecl<string>>(),cfg=new CFG<string>();
const b=new Builder<string>(tcx,new Inference(env),env,cfg,locals);
const first=cfg.start_new_block(),span=info.span;
const owned=b.temp("Owned🦀",span);
const wide=b.push_usize(first,info,18446744073709551615n);
const decl=locals.get(wide.local);
if(decl.source_info.scope!==0||decl.source_info.span!==span||decl.user_ty!==null||
  decl.mutability!=="Mut"||decl.local_info.tag!=="Set"||decl.local_info.data.tag!=="Boring")
  throw Error("temporary");
const stmt=cfg.statements(first)[0];
if(stmt.source_info!==info||stmt.kind.tag!=="Assign")throw Error("statement");
const [target,rhs]=stmt.kind.Assign;
if(target!==wide||rhs.tag!=="Use"||rhs.operand.tag!=="Constant"||
   rhs.operand.data.const_.value!=="18446744073709551615"||rhs.operand.data.const_.ty!=="usize")
  throw Error("usize");
const zero=b.zero_literal(span,"bool");
if(zero.tag!=="Constant"||zero.data.user_ty!==null||zero.data.const_.value!=="false")throw Error("zero");
const bits=Const.from_bits(tcx,1n<<124n,TypingEnv.fully_monomorphized<string>(),"u128");
if(bits.cv.data.data!==1n<<124n||bits.cv.data.size.get()!==16)throw Error("lost integer bits");
let calls=0;
const projection:Place<string>={
  local:owned.local,projection:[{tag:"Field",index:0,ty:"bool"}],
  ty(storage,context){
    if(storage!==locals||context!==tcx)throw Error("projection inputs");
    calls++;return {ty:this.projection[0].ty};
  }
};
const moved=b.consume_by_copy_or_move(owned),copied=b.consume_by_copy_or_move(wide);
const field=b.consume_by_copy_or_move(projection);
if(field.tag!=="Copy"||field.data!==projection||calls!==1)throw Error("projection");
console.log(moved.tag,copied.tag,field.tag,tcx.modes);
let errors=0;
try{Const.from_bits(tcx,256n,TypingEnv.fully_monomorphized<string>(),"u8");}catch{errors++;}
try{b.zero_literal(span,"invalid");}catch{errors++;}
if(errors!==2)throw Error("missing layout/width error");
