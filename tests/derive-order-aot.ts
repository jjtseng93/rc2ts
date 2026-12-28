import {expand_derive_ord} from "../output/rustc_builtin_macros/src/deriving/ord";
import {expand_derive_partial_ord,discr_data_order} from "../output/rustc_builtin_macros/src/deriving/partial_ord";
import {expand_derive_partial_eq} from "../output/rustc_builtin_macros/src/deriving/partial_eq";
import type * as Ord from "../output/rustc_builtin_macros/src/deriving/partial_ord.inputs";
import type * as Eq from "../output/rustc_builtin_macros/src/deriving/partial_eq.inputs";
import {BorrowKind,Mutability,BinOpKind} from "../output/rustc_builtin_macros/src/deriving/partial_eq.inputs";

const span={lo:11,hi:17};
function need(ok:boolean,reason:string){if(!ok)throw Error(reason);}
function at(n:number){return {lo:n,hi:n+1};}
function item(data:boolean[]):Ord.ast.Item {
  const variants=data.map(present=>({data:variant(present)}));
  return {span,kind:{data:null,tag:"Enum",enum_def:{variants},generics:{params:[]}}};
}
function variant(present:boolean):Ord.ast.VariantData{
  return {tag:present?"Tuple":"Unit",fields(){return present?[span]:[];}};
}
class AstNode<K>{
  constructor(readonly kind:K,readonly span:Ord.Span){}
  clone():AstNode<K>{return new AstNode(this.kind,this.span);}
}
function orderExpr(n:number,kind:Ord.Expr["kind"]={tag:"Other",borrow:null,mutability:null,inner:null,arms:null}):Ord.Expr {
  return new AstNode(kind,at(n));
}
function path(s:Ord.Span):Ord.ast.Path{return new AstNode({tag:"Path",borrow:null,mutability:null,inner:null,arms:null},s);;}
function expr(n:number,kind:Eq.Expr["kind"]={tag:"Other",borrow:null,mutability:null,inner:null,arms:null}):Eq.Expr {
  return new AstNode(kind,at(n));
}
function ref(n:number,inner:Eq.Expr,borrow=BorrowKind.Ref,mutability=Mutability.Not){
  return expr(n,{tag:"AddrOf",borrow,mutability,inner,arms:null});
}

function expand<C,I>(cx:C,item:I,emit:(it:I)=>void){emit(item);}
export function exercise(){
  const defs:Ord.TraitFields[]=[],events:string[]=[],seen:number[]=[];
  let is_ord=true,emitted=0;
  const common={
    empty_generics(){return {params:[]};},
    param_self_ref(){return {span};},
    param(s:Ord.Span,id:string){need(id==="other","second argument");return {span:s};},
    generated_attr(s:Ord.Span,tag:string){need(tag==="Inline","inline");return {span:s};},
    ty_self_ref(){return {span};},
    std_path(s:Ord.Span,names:string[]){events.push(names.join("::"));return path(s);},
  };
  const cx:Ord.ExtCtxt={
    ...common,
    current_expansion:{id:{expn_data(){return {parent:{expect_local(){return 91;}}};}}},
    resolver:{has_derive_ord(id){need(id===91,"container");return is_ord;}},
    TraitDef(fields){defs.push(fields);return {...fields,expand};},
    ty_path(p){return p;},
    std_path_all(s,names,args){
      need(args.length===1&&args[0].tag==="Type"&&names.join("::")==="option::Option","return type");
      return path(s);
    },
    expr_name(_,name){events.push(name);return orderExpr(8);},
    expr_self(){return orderExpr(7);},
    expr_some(_,e){events.push("Some");return e;},
    expr_call_global(s,p,args){need(args.length===2&&p.span===s,"global call");seen.push(s.lo);return orderExpr(s.lo);},
    expr_path(){events.push("Equal");return orderExpr(12);},
    expr_ref(_,e){return e;},
    expr_call_intrinsic(_,name,args){need(name==="discriminant_value","intrinsic");return args[0];},
    pat_path(){return {kind:{tag:"Other"}};},
    pat_some(_,pat){events.push("SomePat");return pat;},
    pat_name(){return {kind:{tag:"Other"}};},
    arm(_,pat,body){return {pat,body};},
    expr_match(s,_,arms){return orderExpr(s.lo,{tag:"Match",borrow:null,mutability:null,inner:null,arms});}
  };
  const emit=()=>{emitted++;};
  const empty=item([]),one=item([false]),simple=item([true]);
  const unit:Ord.ast.Item={span,kind:{enum_def:null,tag:"Struct",data:variant(false),generics:{params:[]}}};
  const generic:Ord.ast.Item={span,kind:{enum_def:null,tag:"Struct",data:variant(true),generics:{params:[{kind:{tag:"Type"}}]}}};
  need(discr_data_order(empty)&&discr_data_order(one)&&!discr_data_order(simple)&&discr_data_order(generic),"zero or non-enum");
  need(!discr_data_order(item([true,false,false,true])),"two populated");
  need(!discr_data_order(item([true,false,true,true,false,false,false])),"ignore trailing gap");
  need(discr_data_order(item([true,false,false,true,true])),"interior gap");
  for(const it of [empty,one,unit,generic,simple])expand_derive_partial_ord(cx,span,it,emit,false);
  is_ord=false;
  expand_derive_partial_ord(cx,span,simple,emit,true);
  expand_derive_ord(cx,span,simple,emit,true);
  need(defs.length===7&&emitted===7&&events.includes("cmp::Ord::cmp"),"derive outputs");
  for(let i=0;i<defs.length;i++){
    const method=defs[i].methods[0];
    need(method.name===(i===6?"cmp":"partial_cmp")&&method.args.length===2&&defs[i].is_const===(i>=5),"method descriptor");
    need((defs[i].methods[0].body.tag==="Directly")===(i===4),"direct only for nontrivial, concrete Ord");
  }
  const partial=defs[5].methods[0].body.body_func,total=defs[6].methods[0].body.body_func;
  if(!partial||!total)throw Error("callback");
  const fields:Ord.FieldInfo[]=[];
  for(let n=1;n<=3;n++)fields.push({span:at(n),self_expr:orderExpr(n),other_selflike_expr:orderExpr(n+1),def:definition(false)});
  events.length=0;seen.length=0;
  const result=partial(cx,span,{tag:"Struct",fields,match_expr:null})[1];
  need(result?.kind.tag==="Match"&&seen.join(",")==="3,2,1"&&events.includes("SomePat"),"partial rfold");
  events.length=0;
  need(total(cx,span,{tag:"Struct",fields:[],match_expr:null})[1]?.span.lo===12&&!events.includes("Some"),"empty order");
  partial(cx,span,{tag:"EnumMatching",fields:[],match_expr:null});
  need(events.includes("Some"),"optional equality");
  const wildcard:Ord.Arm={pat:{kind:{tag:"Wild"}},body:null};
  const prior=orderExpr(3,{tag:"Match",borrow:null,mutability:null,inner:null,arms:[wildcard]});
  const check=total(cx,span,{tag:"EnumDiscr",fields:null,match_expr:prior})[1];
  need(check===prior&&wildcard.body?.span.lo===span.lo,"reuse wildcard");
  const plain=orderExpr(4);
  const fresh=partial(cx,span,{tag:"EnumDiscr",fields:null,match_expr:plain})[1];
  need(fresh?.kind.tag==="Match"&&fresh.kind.arms[0].body===plain&&events.includes("SomePat"),"wrap ordinary match");
  need(total(cx,span,{tag:"EnumDiscr",fields:null,match_expr:null})[1]?.span.lo===span.lo,"discriminant only");
  const equals:Eq.TraitFields[]=[],order:number[]=[];
  const eq:Eq.ExtCtxt={
    ...common,
    TraitDef(fields){equals.push(fields);return {...fields,expand};},
    ty_name(s,name){need(name==="bool","boolean result");return new AstNode({tag:"Type",borrow:null,mutability:null,inner:null,arms:null},s);;},
    expr_name(_,name){return expr(name==="self"?101:102);},
    expr_call_intrinsic(_,name,args){need(name==="discriminant_value","equality discriminant");return args[0];},
    expr_bool(_,value){return expr(value?10:0);},
    expr_paren(_,e){return expr(e.span.lo+1);},
    expr_binary(_s,op,lhs,rhs){
      if(op===BinOpKind.Eq)order.push(lhs.span.lo,rhs.span.lo);
      else need(op===BinOpKind.And,"short circuit conjunction");
      return expr(lhs.span.lo+rhs.span.lo);
    }
  };
  expand_derive_partial_eq(eq,span,{span},emit,true);
  need(emitted===9&&equals[0].supports_unions&&equals[0].skip_path_as_bound&&!equals[0].is_const&&
    equals[0].additional_bounds.length===1&&equals[0].methods.length===0&&equals[1].is_const,"structural marker");
  const cb=equals[1].methods[0].body;
  function definition(scalar:boolean){
    return {ty:{peel_refs(){return {kind:{maybe_scalar(){return scalar;}}};}}};
  }
  function field(scalar:boolean,left:Eq.Expr,right:Eq.Expr):Eq.FieldInfo{
    return {span,self_expr:left,other_selflike_expr:right,
      def:definition(scalar)};
  }
  const comparisons=[
    field(false,ref(21,expr(9),BorrowKind.Raw),ref(22,expr(9),BorrowKind.Ref,Mutability.Mut)),
    field(true,ref(29,ref(8,expr(5,{tag:"Block",borrow:null,mutability:null,inner:null,arms:null}))),ref(30,expr(7))),
  ];
  const combined=cb.eq_func(eq,span,{tag:"Struct",fields:comparisons,match_expr:null})[1];
  need(order.join(",")==="6,7,21,22"&&combined?.span.lo===56,"scalar before compound, peel shared refs only");
  need(cb.eq_func(eq,span,{tag:"EnumMatching",fields:[],match_expr:null})[1]?.span.lo===10,"empty fields");
  need(cb.eq_func(eq,span,{tag:"EnumDiscr",fields:null,match_expr:null})[1]?.span.lo===203,"tag equality");
  need(cb.eq_func(eq,span,{tag:"EnumDiscr",fields:null,match_expr:expr(3)})[1]?.span.lo===206,"tag and fields");
}
if(import.meta.main)exercise();
