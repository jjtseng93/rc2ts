import {BindingPat} from "./hir";
import type {Expr,LetStmt,Pat,Ty as HirTy,QPath} from "../output/rustc_hir/src/hir.partial";
import type {HirId} from "./lowering-hir";
import {DUMMY_SP,type Span} from "./parse-compat";
import {Binding,Definition,Primitive} from "./lowering";
import {UnOp,BinOpKind,bin_as_str,Mutability} from "./typeck-ast";
import type {Res} from "./hir";
import sysroot from "../output/@deps/sysroot-std/macros.data";
import {Scalar} from "./ast";
import {ByteSymbol} from "./format-bytes";
export type {HirId,Span};
export {Scalar};
export function byte_str(value:ByteSymbol){
  if(!(value instanceof ByteSymbol))throw TypeError("expected byte string");
  return value.bytes;
}

export * as hir from "./typeck-ast";
export {type Option,type bool,None,Some,arms} from "./compat";
export {DUMMY_SP};
export {ExprKind} from "./typeck-ast";
export * as ast from "./typeck-ast";
export enum AllowTwoPhase { Yes, No }
export const E0061="E0061";
export class Expectation {
  static get NoExpectation():Expectation{return NoExpectation;}
  static rvalue_hint(_fcx:Inference,ty:Ty){return ExpectHasType(ty);}
  only_has_type(fcx:Inference){return this.to_option(fcx);}
  constructor(private readonly ty:Ty|null){}
  to_option(_fcx:Inference){return this.ty?.root()??null;}
  coercion_target_type(fcx:Inference,span:Span){return this.to_option(fcx)??fcx.next_ty_var(span);}
}
export const NoExpectation=new Expectation(null);
export function ExpectHasType(ty:Ty){return new Expectation(ty);}
export class Declaration {
  readonly span:Span;
  readonly hir_id:HirId;
  readonly init:Expr<unknown>|null;
  readonly pat:Pat<unknown>;
  readonly ty:HirTy<unknown>|null;
  constructor(readonly origin:LetStmt<unknown>){
    this.span=origin.span;
    this.hir_id=origin.hir_id;
    this.pat=origin.pat;
    this.init=origin.init;
    this.ty=origin.ty;
  }
}
export class GatherLocalsVisitor {
  static gather_from_local(fcx:Inference,local:LetStmt<unknown>){
    const ty=local.ty?fcx.lower_ty(local.ty):fcx.next_ty_var(local.pat.span);
    if(local.ty){
      fcx.write_ty(local.ty.hir_id,ty);
      fcx.user_provided_types().set(local.ty.hir_id,ty.name());
    }
    fcx.write_ty(local.hir_id,ty);
  }
}
// Until break expressions are supported a block has just one coercion site.
export class CoerceMany {
  private constructor(private readonly target:Ty){}
  static new(target:Ty){return new CoerceMany(target);}
  coerce_inner(fcx:Inference,span:Span,_expr:Expr<unknown>|null,ty:Ty){
    fcx.demand_suptype(span,this.target,ty);
  }
  coerce_forced_unit(fcx:Inference,span:Span){fcx.demand_suptype(span,this.target,fcx.tcx.types.unit);}
  complete(_fcx:Inference){return this.target.root();}
}
export type {Expr};

function integral(name:string){
  return name==="{integer}" || /^(i|u)(8|16|32|64|128|size)$/.test(name);
}
function floating(name:string){return name==="{float}" || name==="f32" || name==="f64";}
export function error(span:Span,code:string,message:string):never{
  throw SyntaxError(code+": "+message+" at byte "+span.lo);
}

// Inference variables share their representative. A later constraint from
// another use of a local refines all earlier nodes, including its initializer.
export class Ty {
  private parent:Ty|null=null;
  readonly spelling:string;
  constructor(spelling:string,readonly span:Span=DUMMY_SP){
    if(typeof spelling!=="string")throw TypeError("type name");
    this.spelling=spelling;
  }
  root():Ty{
    let t:Ty=this;
    while(t.parent)t=t.parent;
    if(this!==t)this.parent=t;
    return t;
  }
  name(){return this.root().spelling;}
  is_integral(){return integral(this.name());}
  is_floating_point(){return floating(this.name());}
  is_numeric(){return this.is_integral() || this.is_floating_point();}
  is_bool(){return this.name()==="bool";}
  is_scalar(){return this.is_bool() || this.is_integral() || this.is_floating_point();}
  is_ty_var(){return this.name()==="_";}
  references_error(){return false;}
  unify(span:Span,other:Ty){
    const a=this.root(),b=other.root();
    const x=a.spelling,y=b.spelling;
    if(a===b)return;
    if(x==="_" || x==="{integer}" && integral(y) || x==="{float}" && floating(y)){
      a.parent=b;
    }else if(y==="_" || y==="{integer}" && integral(x) || y==="{float}" && floating(x)){
      b.parent=a;
    }else if(x!==y){
      error(span,"E0308","mismatched types, expected `"+x+"`, found `"+y+"`");
    }
  }
  static new_tup_from_iter(tcx:Context,fields:Ty[]){
    return fields.length?tcx.types.tuple:tcx.types.unit;
  }
  static require(ty:Ty){if(!(ty instanceof Ty))throw TypeError("expected type");return ty;}
  static new_int(_tcx:Context,name:string){return new Ty(name);}
  static new_uint(_tcx:Context,name:string){return new Ty(name);}
  static new_float(_tcx:Context,name:string){
    if(!floating(name))throw SyntaxError("E0658: the type "+name+" is unstable");
    return new Ty(name);
  }
  static new_imm_ref(_tcx:Context,_lifetime:string,element:Ty){return new Ty("&"+element.name());}
  static new_array(_tcx:Context,element:Ty,len:number){if(typeof len!=="number")throw TypeError();return new Ty("["+element.name()+"; "+len+"]");}
  static new_static_str(tcx:Context){return tcx.types.str_;}
  static new_int_var(_tcx:Context,vid:Ty){return vid;}
  static new_float_var(_tcx:Context,vid:Ty){return vid;}
}
export class CallArgs {
  constructor(readonly expr:Expr<unknown>,readonly args:readonly Expr<unknown>[]){}
}
export class CallStep {
  private constructor(readonly callee_ty:Ty){}
  static Builtin(ty:Ty){return new CallStep(ty);}
}
export class FnSig {
  constructor(private readonly args:Ty[],private readonly result:Ty){}
  inputs(){return this.args;}
  output(){return this.result;}
}
class Context {
  readonly lifetimes={re_static:"static"};
  readonly types={
    unit:new Ty("()"), bool:new Ty("bool"), i32:new Ty("i32"),
    f32:new Ty("f32"), f64:new Ty("f64"), str_:new Ty("&str"), u8:new Ty("u8"),
    arguments:new Ty("core::fmt::Arguments"), tuple:new Ty("tuple")
  };
  readonly functions=new Map<string,FnSig>();
  constructor(){
    const t=this.types;
    this.functions.set("core::fmt::Arguments::from_str",new FnSig([t.str_],t.arguments));
    this.functions.set("core::fmt::Arguments::new",new FnSig([new Ty("&[u8]"),t.tuple],t.arguments));
    for(const entry of sysroot.paths){
      if(entry.kind==="Fn" && (entry.path==="io::_print" || entry.path==="io::_eprint")){
        this.functions.set(entry.id,new FnSig([t.arguments],t.unit));
      }
    }
  }
  is_fn_def(ty:Ty){return this.functions.has(ty.name());}
  fn_sig(def_id:string,span:Span){
    const sig=this.functions.get(def_id);
    if(!sig)return error(span,"E0618","unknown function "+String(def_id));
    return sig;
  }
}
export class Local {
  constructor(readonly ty:Ty,readonly name:string,readonly mutable:boolean,public initialized:boolean){}
}
export class Variables {
  readonly unresolved_ty:Ty[]=[];
  readonly unresolved_int:Ty[]=[];
  readonly unresolved_float:Ty[]=[];
}
export class Inference {
  readonly warnings:string[]=[];
  readonly tcx=new Context();
  private readonly variables:Ty[]=[];
  private readonly binding_modes=new Map<HirId,Mutability>();
  private readonly user_types=new Map<HirId,string>();
  pat_binding_modes(){return this.binding_modes;}
  user_provided_types(){return this.user_types;}
  private readonly types=new Map<number,Ty>();
  private readonly negations:{ty:Ty,span:Span}[]=[];
  protected readonly locals=new Map<number,Local>();
  private variable(name:string,span:Span){
    const ty=new Ty(name,span);
    this.variables.push(ty);
    return ty;
  }
  next_int_var(){return this.variable("{integer}",DUMMY_SP);}
  next_float_var(span:Span,_id:HirId|null){return this.variable("{float}",span);}
  next_ty_var(span:Span){return this.variable("_",span);}
  unresolved_root_variables(){
    const result=new Variables();
    for(const ty of this.variables){
      if(ty.root()!==ty)continue;
      switch(ty.spelling){
        case "_":result.unresolved_ty.push(ty);break;
        case "{integer}":result.unresolved_int.push(ty);break;
        case "{float}":result.unresolved_float.push(ty);break;
      }
    }
    return result;
  }
  type_must_be_known_at_this_point(span:Span,_ty:Ty):never{
    return error(span,"E0282","type annotations needed");
  }
  report_invalid_callee(_expr:Expr<unknown>,callee:Expr<unknown>,ty:Ty,_args:readonly Expr<unknown>[]):never{
    return error(callee.span,"E0618","expected function, found "+ty.name());
  }
  check_user_unop(expr:Expr<unknown>,ty:Ty,op:UnOp,_expectation:Expectation){
    if(op===UnOp.Not && (ty.is_integral() || ty.is_bool()))return ty;
    if(op===UnOp.Neg && ty.is_numeric()){
      this.negations.push({ty,span:expr.span});
      return ty;
    }
    return error(expr.span,"E0600","cannot apply unary operator to type "+ty.name());
  }
  select_obligations_where_possible(){
    for(const {ty,span} of this.negations){
      if(ty.name().startsWith("u"))error(span,"E0600","cannot apply unary operator `-` to type `"+ty.name()+"`");
    }
    for(const ty of this.unresolved_root_variables().unresolved_ty){
      this.type_must_be_known_at_this_point(ty.span,ty);
    }
  }
  float_var_origin(vid:Ty){if(!(vid instanceof Ty))throw TypeError();return vid;}
  deeply_resolve_ignoring_regions_with_obligations(ty:Ty){return ty.root();}
  deeply_resolve_ignoring_regions(ty:Ty){return ty.root();}
  coerce(expr:Expr<unknown>,checked:Ty,expected:Ty,_phase:AllowTwoPhase,_cause:null){
    if(expected.name()==="&[u8]" && checked.name().startsWith("&[u8; "))return;
    this.demand_suptype(expr.span,expected,checked);
  }
  report_arg_errors(minimum:number,args:readonly Expr<unknown>[],code:string,span:Span,_expr:Expr<unknown>){
    error(span,code,"expected "+minimum+" arguments, found "+args.length);
  }
  demand_eqtype(span:Span,expected:Ty,actual:Ty){expected.unify(span,actual);}
  demand_suptype(span:Span,expected:Ty,actual:Ty){expected.unify(span,actual);}
  write_ty(id:HirId,ty:Ty){this.types.set(id.local_id.index(),ty);}
  node_ty(id:HirId){
    const ty=this.types.get(id.local_id.index());
    if(!ty)throw Error("unknown node type "+id.local_id.index());
    return ty;
  }
  node_type(id:HirId){return this.node_ty(id).name();}
  expr_ty(expr:Expr<unknown>){return this.node_type(expr.hir_id);}
  local_ty(_span:Span,id:HirId){return this.node_ty(id);}
  lower_ty(ty:HirTy<unknown>){
    const kind=ty.kind;
    if(kind.tag==="Infer")return this.next_ty_var(ty.span);
    if(kind.tag==="Path" && kind.path.tag==="Resolved"){
      const res=kind.path.resolved.res;
      if(res instanceof Primitive){
        if(res.name==="str")error(ty.span,"E0277","the size for values of type `str` cannot be known");
        if(res.name==="char")throw SyntaxError("unsupported local type char");
        return new Ty(res.name);
      }
    }
    throw SyntaxError("unsupported type annotation");
  }
  check_pat_top(pat:Pat<unknown>,ty:Ty,_ty_span:Span|null,_origin_expr:Expr<unknown>|null,origin:LetStmt<unknown>|null){
    this.write_ty(pat.hir_id,ty);
    const k=pat.kind;
    if(k instanceof BindingPat){
      this.binding_modes.set(pat.hir_id,k.annotation);
      this.locals.set(k.binding_id.local_id.index(),new Local(ty,k.ident.name,k.annotation===Mutability.Mut,origin===null || origin.init!==null));
    }
  }
  qpath_res(path:QPath<unknown>,id:HirId):Res{
    if(path.tag==="Resolved"){
      const res=path.resolved.res;
      if(res instanceof Binding)return res;
      if(res instanceof Definition){
        if(res.id.startsWith("$") || this.tcx.functions.has(res.id))return res;
        for(const entry of sysroot.paths)if(entry.kind==="Fn" && entry.id===res.id)return res;
      }
    }else if(path.ty.kind.tag==="Path"){
      const base=path.ty.kind.path,name=path.segment.ident.name;
      if(base.tag==="Resolved" && base.resolved.res instanceof Definition &&
         base.resolved.res.id==="format_arguments" && (name==="from_str" || name==="new")){
        return new Definition("AssocFn","core::fmt::Arguments::"+name);
      }
    }
    throw SyntaxError("unresolved THIR path "+id.local_id.index());
  }
  local(res:Res,span:Span){
    if(!(res instanceof Binding))return error(span,"E0070","invalid left-hand side of assignment");
    const id=res.id;
    if(typeof id!=="object")throw Error("invalid local");
    const local=this.locals.get(id.local_id.index());
    if(!local)throw Error("unregistered local");
    return local;
  }
  check_qpath(qpath:QPath<unknown>,id:HirId,span:Span,_expr:Expr<unknown>|null,_call:CallArgs|null){
    const res=this.qpath_res(qpath,id);
    if(res instanceof Definition)return new Ty(res.id);
    const local=this.local(res,span);
    if(!local.initialized)error(span,"E0381","used binding `"+local.name+"` is possibly-uninitialized");
    return local.ty;
  }
  assignment_target(lhs:Expr<unknown>,code:string,span:Span){
    if(lhs.kind.tag!=="Path")return error(span,code,"invalid left-hand side of assignment");
    const local=this.local(this.qpath_res(lhs.kind.path,lhs.hir_id),span);
    this.write_ty(lhs.hir_id,local.ty);
    return local;
  }
  check_lhs_assignable(lhs:Expr<unknown>,code:string,span:Span){
    const local=this.assignment_target(lhs,code,span);
    if(local.initialized && !local.mutable)error(span,"E0384","cannot assign twice to immutable variable `"+local.name+"`");
    local.initialized=true;
  }
  invalid_binop(span:Span,op:BinOpKind,lhs:Ty,rhs:Ty):never{
    return error(span,"E0277","cannot apply `"+bin_as_str(op)+"` to `"+lhs.name()+"` and `"+rhs.name()+"`");
  }
  check_place_expr_if_unsized(ty:Ty,expr:Expr<unknown>){
    if(ty.name()==="str")error(expr.span,"E0277","unsized expression");
  }
  get_expr_coercion_span(expr:Expr<unknown>){return expr.span;}
}
export abstract class Base extends Inference {
  abstract check_expr_with_expectation_and_args(expr:Expr<unknown>,expected:Expectation,call:CallArgs|null):Ty;
  abstract check_expr(expr:Expr<unknown>):Ty;
  abstract check_expr_with_expectation(expr:Expr<unknown>,expected:Expectation):Ty;
  abstract check_expr_coercible_to_type(expr:Expr<unknown>,expected:Ty,cause:Expr<unknown>|null):Ty;
  abstract check_expr_has_type_or_error(expr:Expr<unknown>,expected:Ty):Ty;
  expr_assign_expected_bool_error(expr:Expr<unknown>,_lhs:Expr<unknown>,_rhs:Expr<unknown>,_span:Span):never{
    return error(expr.span,"E0308","expected bool, found assignment, use == to compare");
  }
  demand_coerce_diag(rhs:Expr<unknown>,actual:Ty,expected:Ty,_lhs:Expr<unknown>|null,_phase:AllowTwoPhase){
    this.demand_suptype(rhs.span,expected,actual);
  }
  check_expr_with_needs(expr:Expr<unknown>,_needs:Needs){
    return this.assignment_target(expr,"E0070",expr.span).ty;
  }
}
export {cases} from "./compat";
export const E0067="E0067",E0070="E0070";
export enum Needs { MutPlace }
