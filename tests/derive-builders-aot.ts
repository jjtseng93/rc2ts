import {expand_derive_copy} from "../output/rustc_builtin_macros/src/deriving/copy";
import {expand_derive_const_param_ty} from "../output/rustc_builtin_macros/src/deriving/const_param_ty";
import {expand_derive_eq} from "../output/rustc_builtin_macros/src/deriving/eq";
import {expand_derive_hash} from "../output/rustc_builtin_macros/src/deriving/hash";
import type * as Marker from "../output/rustc_builtin_macros/src/deriving/copy.inputs";
import type * as Eq from "../output/rustc_builtin_macros/src/deriving/eq.inputs";
import type * as Hash from "../output/rustc_builtin_macros/src/deriving/hash.inputs";
import {Mutability} from "../output/rustc_builtin_macros/src/deriving/hash.inputs";

function need(ok:boolean,where:string){if(!ok)throw Error(where);}
type Span=Marker.Span;
export function exercise(){
  const paths:string[]=[],symbols:string[]=[],attrs:string[]=[],outputs:number[]=[];
  const span:Span={lo:8,hi:12};
  const push=(item:Marker.ast.Item)=>{outputs.push(item.span.lo);};
  const std_path=(pos:Span,components:string[])=>{
    paths.push(components.join("::"));
    return {span:pos};
  };
  let expanded=0;
  function expand<C,I extends Marker.ast.Item>(cx:C,item:I,emit:(it:I)=>void){
    need(!!cx&&item.span===span,"expand conformance");
    expanded++;emit(item);
  }
  const markers:Marker.TraitFields[]=[];
  const simple:Marker.ExtCtxt={
    std_path,
    TraitDef(fields){markers.push(fields);return {...fields,expand};}
  };
  expand_derive_copy(simple,span,{span},push,false);
  expand_derive_const_param_ty(simple,span,{span},push,true);
  need(markers.length===2&&markers[0].supports_unions&&!markers[1].supports_unions,"unions");
  need(!markers[0].is_const&&markers[1].is_const&&markers[1].additional_bounds.length===1,"const bounds");
  for(const f of markers){
    need(f.path.span===span&&!f.needs_copy_as_bound_if_packed&&!f.skip_path_as_bound,"flags");
    need(f.safety.tag==="Default"&&f.document&&f.methods.length===0,"trait defaults");
  }
  need(paths.join(",")==="marker::Copy,marker::ConstParamTy_,cmp::Eq","marker paths");
  const defs:Eq.TraitFields[]=[],clones:number[]=[];
  const eq:Eq.ExtCtxt={
    std_path,
    TraitDef(fields){defs.push(fields);return {...fields,expand};},
    param_self_ref(pos){return {span:pos};},
    generated_attr(pos,tag){attrs.push(tag);return {span:pos};},
    with_def_site_ctxt(pos){return {lo:pos.lo+1,hi:pos.hi};},
    empty_generics(pos){return {span:pos,params:[],where_clause:{has_where_token:false,span:pos,predicates:[]}};},
    ty_unit(pos){return {span:pos};},
    std_path_all(pos,parts,args){
      need(args.length===1&&args[0].tag==="Type"&&args[0].ty.span.lo===pos.lo-1,"cloned bounds");
      return std_path(pos,parts);
    },
    ty_path(path){return path;},
    stmt_let_type_only(pos,ty){need(pos===ty.span,"assertion span");return {span:pos};}
  };
  function field(name:string|null,n:number){
    const pos={lo:n,hi:n+1};
    return {span:pos,ty:{span:pos,clone(){clones.push(n);return {span:pos};},kind:{is_simple_path(){return name;}}}};
  }
  function variant(entries:ReturnType<typeof field>[]){return {fields(){return entries;}};}
  const left=variant([field("型別🦀",2),field(null,3)]);
  const right=variant([field("型別🦀",4),field(null,5),field("T",6)]);
  expand_derive_eq(eq,span,{span,kind:{tag:"Enum",vdata:null,enum_def:{variants:[{data:left},{data:right}]}}},push,true);
  expand_derive_eq(eq,span,{span,kind:{tag:"Union",vdata:left,enum_def:null}},push,false);
  expand_derive_eq(eq,span,{span,kind:{tag:"Struct",vdata:right,enum_def:null}},push,false);
  need(clones.join(",")==="2,3,5,6,2,3,4,5,6","only simple names are deduplicated across a single enum");
  let checks=0;
  for(const path of paths)if(path==="cmp::AssertParamIsEq")checks++;
  need(defs[0].span.lo===9&&checks===9,"assertion paths");
  need(attrs.slice(0,3).join(",")==="Inline,DocHidden,CoverageOff","attribute order");
  const check=defs[0].direct_methods[0];
  need(check.name==="assert_fields_are_eq"&&check.direct_body.tag==="Directly","eq method");
  need(check.direct_body.body[0].length===4&&check.direct_body.body[1]===null,"eq statements");

  const hashing:Hash.TraitFields[]=[],calls:number[]=[];
  const hash:Hash.ExtCtxt={
    std_path,
    TraitDef(fields){hashing.push(fields);return {...fields,expand};},
    generated_attr:eq.generated_attr,
    param_self_ref:eq.param_self_ref,
    ty_unit:eq.ty_unit,
    ty_name(pos,name){
      need(name==="__H","type variable");
      return {span:pos,clone(){return {span:pos};}};
    },
    trait_bound(path,is_const){need(!is_const,"trait bound");return path;},
    typaram(ident,bounds,initial){
      need(bounds.length===1&&initial===null,"generic argument");
      return ident;
    },
    param(pos,name,ty){need(name==="state"&&ty.span===pos,"state parameter");return ty;},
    ty_ref(pos,ty,lifetime,m){
      need(lifetime===null&&m===Mutability.Mut&&ty.span===pos,"state reference");
      return ty;
    },
    expr_path(path){return path;},
    expr_call(pos,fn,args){
      need(args.length===2&&pos===fn.span&&args[1].span===pos,"hash call");
      calls.push(args[0].span.lo);return fn;
    },
    expr_name(pos,name){symbols.push(name);return {span:pos};},
    expr_ref(pos,e){need(e.span===pos,"discriminant ref");return e;},
    expr_call_intrinsic(pos,name,args){
      need(name==="discriminant_value"&&args.length===1&&args[0].span===pos,"discriminant intrinsic");
      return args[0];
    },
    stmt_expr(e){return e;}
  };
  expand_derive_hash(hash,span,{span},push,false);
  const trait=hashing[0],method=trait.field_methods[0],body=method.field_body;
  need(!trait.supports_unions&&trait.needs_copy_as_bound_if_packed,"packed flag");
  need(method.name==="hash"&&method.args.length===2&&method.generics.params.length===1,"hash parameters");
  need(body.strategy==="Unify"&&!body.has_other_selflike_arg,"hash dispatch");
  const first={span,self_expr:{span:{lo:1,hi:2}}},second={span,self_expr:{span:{lo:3,hi:4}}};
  const pieces=body.body_func(hash,span,{tag:"Struct",fields:[first,second],match_expr:null});
  need(pieces[0].length===2&&pieces[1]===null,"struct hash");
  const matching=body.body_func(hash,span,{tag:"EnumMatching",fields:[second],match_expr:null});
  need(matching[0].length===1,"variant hash");
  const expr={span},mixed=body.body_func(hash,span,{tag:"EnumDiscr",fields:null,match_expr:expr});
  need(mixed[0].length===1&&mixed[1]===expr,"match expression");
  need(calls.join(",")==="1,3,3,8"&&symbols.join(",")==="state,state,state,self,state","source order");
  need(paths.slice(-6).join(",")==="hash::Hash,hash::Hasher,"+Array(4).fill("hash::Hash::hash").join(","),"hash paths");
  need(expanded===6&&outputs.join(",")==="8,8,8,8,8,8","push delivery");
}
exercise();
