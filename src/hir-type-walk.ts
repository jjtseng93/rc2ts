// A type visitor may stop at any recursive call. Keep the ordered list
// and optional-field macros at the same sites as the visitor they wrap.
import {basename} from "node:path";
import {bind,inside,print,read,type Captures} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {top} from "./fragment";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordScope,RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// The binding names are local to a match arm. Names on the left are
// the fields exposed by the visitor input, in tuple-pattern order.
const cases=[
  ["Slice(ref @ty)","ty"],
  ["Ptr(ref @ty,_)","ty"],
  ["Ref(ref @lifetime,ref @ty,_)","lifetime ty"],
  ["Never",""],
  ["Tup(@tuple_element_types)","tuple_element_types"],
  ["FnPtr(ref @function_declaration)","function_declaration"],
  ["UnsafeBinder(ref @unsafe_binder)","unsafe_binder"],
  ["Path(ref @qpath)","qpath"],
  ["OpaqueDef(@opaque)","opaque"],
  ["TraitAscription(@bounds)","bounds"],
  ["Array(ref @ty,ref @length)","ty length"],
  ["TraitObject(@bounds,ref @lifetime)","bounds lifetime"],
  ["InferDelegation(..)|TyKind::Err(_)",""],
  ["Pat(@ty,@pat)","ty pat"],
  ["FieldOf(@ty,TyFieldPath{@variant,@field})","ty variant field"],
  ["View(@ty,@fields)","ty fields"],
];
const allowed=new Map([
  ["ty","visit_ty_unambig"],["lifetime","visit_lifetime"],["tuple_element_types","visit_ty_unambig"],
  ["function_declaration.generic_params","visit_generic_param"],["function_declaration.decl","visit_fn_decl"],
  ["unsafe_binder.generic_params","visit_generic_param"],["unsafe_binder.inner_ty","visit_ty_unambig"],
  ["qpath","visit_qpath"],["opaque","visit_opaque_ty"],["bounds","visit_param_bound"],["length","visit_const_arg_unambig"],
  ["pat","visit_pattern_type_pattern"],["field","visit_ident"],["variant","visit_ident"],
]);
function visitorArm(group:Row,pattern:Row,b:Captures){
  const spec=cases.find(([pat])=>bind(pattern,"TyKind::"+pat,b));
  need(spec,"unresolved visitor arm");
  const a=read(pattern,"TyKind::"+spec[0],b);
  const keys=spec[1]?spec[1].split(" "):[];
  const used=new Set(keys),names=keys.map(k=>a[k][0]);
  const visitor=a.visitor[0],typ=a.typ[0];
  distinct([...names,visitor,typ,"kind","br","try_visit","walk_list","visit_opt"]);
  const head=pattern[2],test="case TyKind."+head+":"+(pattern.includes("|")?"case TyKind.Err:":"");
  if(!keys.length){read(group,"{}");return test+"break;";}
  const body=group[0]==="{"?inside(group):[...group,";"];
  if(head==="FieldOf")need(a.variant[0]==="variant"&&a.field[0]==="field","field path labels");
  const fields=keys.map((k,i)=>names[i]===k?k:k+":"+names[i]);
  const statements:Row=[];
  const prefix=keys.length===1&&!["FnPtr","UnsafeBinder"].includes(head)?"kind.":"";
  const project=(path:Row,method:string,macro:string)=>{
    const field=keys[names.indexOf(path[0])];
    const member=path.length>1?"."+path[2]:"";
    const key=field+member;
    need(field&&allowed.get(key)===method,"incompatible HIR walk field "+head+"."+key);
    need((path.length===1||path.length===3&&path[1]===".")&&
         (macro==="visit_opt"&&key==="variant"||macro==="walk_list"&&
          (key.endsWith(".generic_params")||key==="tuple_element_types"||key==="bounds"&&head==="TraitAscription")||
          macro==="try_visit"&&key!=="variant"&&key!=="bounds"&&key!=="tuple_element_types"&&!key.endsWith(".generic_params")),
         "incompatible visitor macro");
    used.delete(field);
    return prefix?prefix+key:path.join("");
  };
  const check=(expr:string,last:boolean)=>last?"return "+expr+";":"if(try_visit(br="+expr+"))return br;";
  for(let i=0;i<body.length;){
    if(body[i]==="for"){
      const end=groupEnd(body,i+4);
      const loop=read(body.slice(i,end),"for @item in @list {try_visit!(@visitor.@method(@@@elem));}",a);
      const item=typeName(loop.item[0]),list=loop.list[0],key=keys[names.indexOf(list)];
      const method=loop.method[0];
      need(key==="bounds"&&head==="TraitObject"&&method==="visit_poly_trait_ref"&&bind(loop.elem,"@item",loop)||
           key==="fields"&&method==="visit_ident"&&bind(loop.elem,"*@item",loop),"unexpected list traversal");
      distinct([item,visitor,"try_visit","br"]);
      used.delete(key);
      statements.push("for(let "+item+" of "+list+"){\n                "+check(visitor+"."+method+"("+item+")",false)+"\n            }");
      if(end===body.length)statements.push("break;");
      i=end;continue;
    }
    const end=top(body,";",i),call=read(body.slice(i,end+1),"@macro!@@group;",a);
    const args=inside(call.group,"("),macro=call.macro[0],last=end+1===body.length;
    if(macro==="try_visit"){
      const c=read(args,"@visitor.@method(@@@args)",a),method=c.method[0];
      const path=method==="visit_qpath"?read(c.args,"@qpath,@typ.hir_id,@typ.span",a).qpath:
        method==="visit_ident"?read(c.args,"*@field",a).field:c.args;
      const x=project(path,method,macro)+(method==="visit_qpath"?","+typ+".hir_id,"+typ+".span":"");
      statements.push(check(visitor+"."+method+"("+x+")",last));
    }else{
      const c=read(args,macro==="visit_opt"?"@visitor,@method,*@@@path":"@visitor,@method,@@@path",a);
      const method=c.method[0],x=project(c.path,method,macro);
      statements.push(check(macro+"("+visitor+",(v,x)=>v."+method+"(x),"+x+")",last));
    }
    i=end+1;
  }
  need(!used.size,"unvisited HIR payload");
  if(prefix&&statements.length===1&&group[0]!=="{")return test+statements[0];
  if(!prefix)statements.unshift("let {"+fields.join(",")+"}=kind;");
  return test+"{\n            "+statements.join("\n            ")+"\n        }";
}

function typeWalker(v:RecordScope){
  const decl=v.source().items.get("walk_ty");
  need(decl,"missing HIR type traversal");
  const a=read(decl.row,`pub fn walk_ty<'@v,@V:Visitor<'@v>>(@visitor:&mut @V,@typ:&'@v Ty<'@v,AmbigArg>)->@V::Result{
    let Ty{hir_id,span:_,kind}=@typ;
    try_visit!(@visitor.visit_id(*hir_id));
    match *kind @@arms
    @V::Result::output()
  }`);
  distinct([a.visitor[0],a.typ[0],"kind","hir_id","br","TyKind","try_visit","Result","T"]);
  const arms=inside(a.arms),tags=new Set<string>(),lines:Row=[];
  for(let i=0;i<arms.length;){
    const match=top(arms,"=>",i),start=match+1;
    const end=arms[start]==="{"?groupEnd(arms,start):top(arms,",",start);
    const tag=arms[i+2];
    need(match<arms.length&&!tags.has(tag),"duplicate HIR type arm");
    tags.add(tag);
    lines.push(visitorArm(arms.slice(start,end),arms.slice(i,match),a));
    i=end+(arms[end]===","?1:0);
  }
  need(tags.size===cases.length,"incomplete HIR type arms");
  const stem=basename(v.file,".rs");
  const code=print(a,`import {Ty,Visitor,TyKind,Result,try_visit,walk_list,visit_opt} from "./${stem}.walk";
export function walk_ty<T extends {}|null>(@visitor:Visitor<T>,@typ:Ty):Result<T>{
    let {hir_id,kind}=@typ;
    let br:Result<T>;
    if(try_visit(br=@visitor.visit_id(hir_id)))return br;
    switch(kind.tag){
        ${lines.join("\n        ")}
    }
    return Result.output();
}
`);
  checkSimilarity(v.id+"::walk_ty",decl.row.join(" "),code);
  return code;
}

export function hirTypeWalk(ctx:RecordIndex,v:RecordScope,hir:RecordScope){
  const ast=definition(v,"VisitorResult","trait","rustc_ast_ir::visit");
  for(const name of ["visit_opt","try_visit","walk_list"])need(v.macro([name])?.owner.id===ast.id,"visitor macro "+name);
  const lib=ctx.link(ast);
  definition(v,"Ty","struct",hir.id);
  definition(v,"TyKind","enum",hir.id);
  const id=definition(v,"HirId","struct","rustc_hir_id");
  signature(id,"pub struct HirId{pub owner:OwnerId,pub local_id:ItemLocalId,}");
  signature(id,"pub struct OwnerId{pub def_id:LocalDefId,}");
  need(id.find(["ItemLocalId"])?.indexType,"HIR local index");
  signature(hir,"pub enum AmbigArg{}");
  signature(hir,"pub fn is_async(self)->bool");
  signature(hir,"pub fn span(&self)->Span");
  signature(hir,"pub fn try_as_ambig_ty(&self)->Option<&Ty<'hir,AmbigArg>>{if let TyKind::Infer(())=self.kind{return None;}");
  signature(hir,"pub fn as_unambig_ty(&self)->&Ty<'hir>{");
  signature(hir,"pub enum TyKind<'hir,Unambig=()>{InferDelegation(InferDelegation<'hir>),Slice(&'hir Ty<'hir>),"+
    "Array(&'hir Ty<'hir>,&'hir ConstArg<'hir>),Ptr(&'hir Ty<'hir>,Mutability),Ref(&'hir Lifetime,&'hir Ty<'hir>,Mutability),"+
    "FnPtr(&'hir FnPtrTy<'hir>),UnsafeBinder(&'hir UnsafeBinderTy<'hir>),Never,Tup(&'hir [Ty<'hir>]),Path(QPath<'hir>),"+
    "OpaqueDef(&'hir OpaqueTy<'hir>),TraitAscription(GenericBounds<'hir>),TraitObject(&'hir [PolyTraitRef<'hir>],TaggedRef<'hir,Lifetime,TraitObjectSyntax>),"+
    "Err(rustc_span::ErrorGuaranteed),Pat(&'hir Ty<'hir>,&'hir TyPat<'hir>),FieldOf(&'hir Ty<'hir>,&'hir TyFieldPath),View(&'hir Ty<'hir>,&'hir [Ident]),Infer(Unambig),}");
  signature(v,"final fn visit_ty_unambig(&mut self,t:&'v Ty<'v>)->Self::Result{walk_unambig_ty(self,t)}");
  signature(v,"match typ.try_as_ambig_ty(){Some(ambig_ty)=>visitor.visit_ty(ambig_ty),None=>{let Ty{hir_id,span,kind:_}=typ;visitor.visit_infer(*hir_id,*span,InferKind::Ty(typ))}}");
  signature(v,"fn visit_infer(&mut self,inf_id:HirId,inf_span:Span,kind:InferKind<'v>)->Self::Result{self.visit_id(inf_id)}");
  signature(v,"fn visit_id(&mut self,_hir_id:HirId)->Self::Result{Self::Result::output()}");
  signature(v,"fn visit_name(&mut self,_name:Symbol)->Self::Result{Self::Result::output()}");
  signature(v,"fn visit_ident(&mut self,ident:Ident)->Self::Result{walk_ident(self,ident)}");
  signature(v,"fn visit_lifetime(&mut self,lifetime:&'v Lifetime)->Self::Result{walk_lifetime(self,lifetime)}");
  signature(v,"let Lifetime{hir_id,ident,kind:_,source:_,syntax:_}=lifetime;try_visit!(visitor.visit_id(*hir_id));visitor.visit_ident(*ident)");
  signature(v,"pub fn walk_ident<'v,V:Visitor<'v>>(visitor:&mut V,ident:Ident)->V::Result{visitor.visit_name(ident.name)}");
  signature(v,"fn visit_qpath(&mut self,qpath:&'v QPath<'v>,id:HirId,_span:Span)->Self::Result{walk_qpath(self,qpath,id)}");
  const borrowed=[
    ["generic_param","p","GenericParam","generic_param"],
    ["fn_decl","fd","FnDecl","fn_decl"],
    ["opaque_ty","opaque","OpaqueTy","opaque_ty"],
    ["param_bound","bounds","GenericBound","param_bound"],
    ["poly_trait_ref","t","PolyTraitRef","poly_trait_ref"],
    ["pattern_type_pattern","p","TyPat","ty_pat"],
  ];
  for(const [name,id,ty,method] of borrowed){
    signature(v,`fn visit_${name}(&mut self,${id}:&'v ${ty}<'v>)->Self::Result{walk_${method}(self,${id})}`);
  }
  signature(v,"final fn visit_const_arg_unambig(&mut self,c:&'v ConstArg<'v>)->Self::Result{walk_unambig_const_arg(self,c)}");
  signature(hir,"pub fn trait_def_id(&self)->Option<DefId>");
  signature(hir,"pub trait_ref:TraitRef<'hir>,pub span:Span,");
  signature(hir,"pub enum LifetimeKind{Param(LocalDefId),ImplicitObjectLifetimeDefault,Error(ErrorGuaranteed),Infer,Static,}");
  const tags=variantTags(hir,"TyKind")+"\n"+variantTags(hir,"LifetimeKind");
  const source=typeWalker(v);
  const api=ctx.provide(v,"walk",`import {VisitorResultForControlFlow} from "${lib}";
import {ControlFlow} from "@rc2ts/compat";
interface HirId{owner:{def_id:{local_def_index:number}};local_id:{index():number}}
import type {Span} from "${ctx.typeImport(v,["rustc_span","Span"],true)}";
export {ControlFlow,type Span,type HirId};

export type Result<T extends {}|null>=ControlFlow<T>;
export const Result=VisitorResultForControlFlow<never>();
const ops=VisitorResultForControlFlow<{}|null>();
export function try_visit<T extends {}|null>(e:Result<T>){return ops.branch(e)!==undefined}
export function walk_list<T extends {}|null,X>(visitor:Visitor<T>,method:(v:Visitor<T>,x:X)=>Result<T>,list:readonly X[]):Result<T>{
    for(const elem of list){
        const flow=method(visitor,elem);
        if(try_visit(flow))return flow;
    }
    return Result.output();
}
export function visit_opt<T extends {}|null,X>(visitor:Visitor<T>,method:(v:Visitor<T>,x:X)=>Result<T>,value:X|null):Result<T>{
    return value===null?Result.output():method(visitor,value);
}

${tags}
export interface Ident{name:object}
export interface Lifetime{hir_id:HirId;ident:Ident}
export interface FnDecl{inputs:readonly TypeNode[]}
export interface FnSig{decl:FnDecl&{output:{span():Span}};header:{is_async():boolean}}
export type TraitSpan=Span&{shrink_to_hi():Span};
export interface TraitId{index:number;krate:number}
export interface PolyTraitRef{
    bound_generic_params:readonly GenericParam[];
    trait_ref:{trait_def_id():TraitId|null};
    span:TraitSpan;
}
export type GenericParam=object;
export type GenericBound=object;
export type TyPat=object;
export type OpaqueTy=object;
export type ConstArg=object;
export type QPath=object;
export type Kind=
    |{tag:TyKind.Slice|TyKind.Ptr;ty:TypeNode}
    |{tag:TyKind.Ref;lifetime:Lifetime;ty:TypeNode}
    |{tag:TyKind.Never|TyKind.InferDelegation|TyKind.Err}
    |{tag:TyKind.Tup;tuple_element_types:readonly TypeNode[]}
    |{tag:TyKind.FnPtr;function_declaration:{generic_params:readonly GenericParam[];decl:FnDecl}}
    |{tag:TyKind.UnsafeBinder;unsafe_binder:{generic_params:readonly GenericParam[];inner_ty:TypeNode}}
    |{tag:TyKind.Path;qpath:QPath}
    |{tag:TyKind.OpaqueDef;opaque:OpaqueTy}
    |{tag:TyKind.TraitAscription;bounds:readonly GenericBound[]}
    |{tag:TyKind.Array;ty:TypeNode;length:ConstArg}
    |{tag:TyKind.TraitObject;bounds:readonly PolyTraitRef[];lifetime:Lifetime&{kind:LifetimeKind}}
    |{tag:TyKind.Pat;ty:TypeNode;pat:TyPat}
    |{tag:TyKind.FieldOf;ty:TypeNode;variant:Ident|null;field:Ident}
    |{tag:TyKind.View;ty:TypeNode;fields:readonly Ident[]};
export interface Ty{hir_id:HirId;span:Span;kind:Kind;as_unambig_ty():TypeNode}
export interface TypeNode{hir_id:HirId;span:Span;kind:Kind|{tag:TyKind.Infer};try_as_ambig_ty():Ty|null}
export interface Walk{
${borrowed.map(([,,ty,method])=>"    walk_"+method+"<T extends {}|null>(visitor:Visitor<T>,value:"+ty+"):Result<T>;").join("\n")}
    walk_qpath<T extends {}|null>(visitor:Visitor<T>,qpath:QPath,id:HirId):Result<T>;
    walk_unambig_const_arg<T extends {}|null>(visitor:Visitor<T>,value:ConstArg):Result<T>;
}
// The default Result of a visitor without a break value is (). Keep
// its callback separate from methods returning ControlFlow.
export class VisitTyUnit {
    constructor(readonly visit_ty_unit:(t:Ty)=>void){}
}
export abstract class Visitor<T extends {}|null>{
    abstract readonly tcx:{intravisit:Walk};
    abstract maybe_tcx():{intravisit:Walk};
    abstract readonly visits:
        |VisitTyUnit
        |{visit_ty:(t:Ty)=>Result<T>}
        |{lifetimes:{visit_ty:(t:Ty)=>Result<T>;visit_lifetime:(lt:Lifetime)=>Result<T>}};
    visit_ty_unambig(t:TypeNode):Result<T>{
        const ambig_ty=t.try_as_ambig_ty();
        if(ambig_ty===null)return this.visit_infer(t.hir_id,t.span,t);
        return this.visit_ty(ambig_ty);
    }
    visit_ty(ambig_ty:Ty):Result<T>{
        const methods=this.visits;
        if(methods instanceof VisitTyUnit){methods.visit_ty_unit(ambig_ty);return Result.output()}
        return "lifetimes" in methods?methods.lifetimes.visit_ty(ambig_ty):methods.visit_ty(ambig_ty);
    }
    visit_id(_hir_id:HirId):Result<T>{return Result.output()}
    visit_name(_name:object):Result<T>{return Result.output()}
    visit_infer(inf_id:HirId,_span:Span,_ty:TypeNode):Result<T>{return this.visit_id(inf_id)}
    visit_ident(ident:Ident):Result<T>{return this.visit_name(ident.name)}
    visit_lifetime(lifetime:Lifetime):Result<T>{
        const methods=this.visits;
        if("lifetimes" in methods)return methods.lifetimes.visit_lifetime(lifetime);
        const flow=this.visit_id(lifetime.hir_id);
        return try_visit(flow)?flow:this.visit_ident(lifetime.ident);
    }
    visit_qpath(qpath:QPath,id:HirId,_span:Span){return this.tcx.intravisit.walk_qpath(this,qpath,id)}
    visit_const_arg_unambig(c:ConstArg){return this.tcx.intravisit.walk_unambig_const_arg(this,c)}
${borrowed.map(([name,id,ty,method])=>`    visit_${name}(${id}:${ty}){return this.tcx.intravisit.walk_${method}(this,${id})}`).join("\n")}
}
`);
  return {api,walk:ctx.provide(v,"walk_ty",source)};
}
