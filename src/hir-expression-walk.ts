// Borrow only the fields used by the arm. The Rust tuple declaration
// gives their types, and each arm determines the order of its visits.
import {bind,inside,print,read,type Captures} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {top} from "./fragment";
import {parts,type Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {memberName,typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

const fields=new Map([
  ["HirId","HirId"],["&'hir[Pat<'hir>]","readonly Pat[]"],["&'hir[PatField<'hir>]","readonly PatField[]"],
  ["&'hirPat<'hir>","Pat"],["Option<&'hirPat<'hir>>","Pat|null"],["&'hirPatExpr<'hir>","PatExpr"],
  ["Option<&'hirPatExpr<'hir>>","PatExpr|null"],
  ["ConstBlock","ConstBlock"],["&'hir[Expr<'hir>]","readonly Expr[]"],["&'hir[Arm<'hir>]","readonly Arm[]"],
  ["&'hir[Ident]","readonly Ident[]"],["&'hir[ExprField<'hir>]","readonly ExprField[]"],
  ["&'hirExpr<'hir>","Expr"],["Option<&'hirExpr<'hir>>","Expr|null"],["&'hirBlock<'hir>","Block"],
  ["&'hirTy<'hir>","TypeNode"],["Option<&'hirTy<'hir>>","TypeNode|null"],["&'hirConstArg<'hir>","ConstArg"],
  ["&'hirPathSegment<'hir>","PathSegment"],["Ident","Ident"],["Option<Label>","Label|null"],
  ["Destination","Destination"],["&'hirInlineAsm<'hir>","InlineAsm"],["&'hirPlaceExpr<'hir>","PlaceExpr"],
  ["Lit","Lit"],["QPath<'hir>","QPath"],["&'hirQPath<'hir>","QPath"],["StructTailExpr<'hir>","StructTail"],
]);
const methods=new Map([
  ["Pat","pat"],["PatField","pat_field"],["PatExpr","pat_expr"],
  ["ConstBlock","inline_const"],["Expr","expr"],["Arm","arm"],["Ident","ident"],["ExprField","expr_field"],
  ["Block","block"],["TypeNode","ty_unambig"],["ConstArg","const_arg_unambig"],["PathSegment","path_segment"],
  ["Label","label"],["InlineAsm","inline_asm"],["GenericParam","generic_param"],["QPath","qpath"],["Lit","lit"],
]);
const safe=(name:string)=>name==="arguments"?"arguments_":typeName(name);
function payload(fields:Row,params:Row){
  if(!fields.length&&!params.length)return new Map<string,string>();
  const args=parts(inside(params,"(")),types=parts(inside(fields,"(")),active=new Map<string,string>();
  need(args.length===types.length,"tuple arity");
  for(let i=0;i<args.length;i++){
    const arg=args[i],ty=types[i].join("");
    if(bind(arg,"_")||bind(arg,"_kind"))continue;
    if(ty==="&'hirLetExpr<'hir>"){
      read(arg,"LetExpr{span:_,pat,ty,init,recovered:_}");
      active.set("pat","Pat").set("ty","TypeNode|null").set("init","Expr");
    }else if(ty==="&'hirClosure<'hir>"){
      read(arg,`&Closure{def_id,binder:_,bound_generic_params,fn_decl,body,capture_clause:_,fn_decl_span:_,
        fn_arg_span:_,kind:_,constness:_,explicit_captures:_,}`);
      active.set("def_id","LocalDefId").set("bound_generic_params","readonly GenericParam[]").set("fn_decl","FnDecl").set("body","BodyId");
    }else{
      const a=bind(arg,"ref @item")??read(arg,"@item"),type=expressionType(ty);
      const name=memberName(a.item[0]);
      need(!active.has(name),"duplicate expression binding");
      active.set(name,type);
    }
  }
  return active;
}
function expressionType(name:string){
  const value=fields.get(name);
  need(value,"HIR expression field "+name);
  return value;
}

function statements(group:Row,a:Captures,variables:Map<string,string>){
  if(bind(group,"()")&&!variables.size)return [];
  const used=new Map(variables),visitor=a.visitor[0],lines:Row=[];
  const use=(path:Row,type:string)=>{
    const id=path[0];
    need(path.length===1&&used.get(id)===type,"expected "+type+" for "+path.join(""));
    used.delete(id);
    return safe(id);
  };
  const body=group[0]==="{"?inside(group):group;
  for(let i=0;i<body.length;){
    if(body[i]==="match"){
      const end=groupEnd(body,i+2);
      const b=read(body.slice(i,end),`match @tail{
        StructTailExpr::Base(@base)=>try_visit!(@visitor.visit_expr(@base)),
        StructTailExpr::None|StructTailExpr::NoneWithError(_)|StructTailExpr::DefaultFields(_)=>{}
      }`,a);
      const tail=use(b.tail,"StructTail");
      lines.push("switch("+tail+".tag){",
        "    case StructTailExpr.Base:try_visit("+visitor+".visit_expr("+tail+".base));break;",
        "    case StructTailExpr.None:case StructTailExpr.NoneWithError:case StructTailExpr.DefaultFields:break;","}");
      i=end;continue;
    }
    if(body[i]==="for"){
      const b=read(body.slice(i),`for @p in @place.projections{
        match *@p{
          PlaceExprKind::Field(@ident,_)=>try_visit!(@visitor.visit_ident(@ident)),
          PlaceExprKind::Deref(_)=>{}
        }
      }`,a);
      need(variables.get(b.place[0])==="PlaceExpr"&&!used.has(b.place[0]),"unvisited base path");
      distinct([visitor,b.p[0],b.place[0],"PlaceExprKind","try_visit"]);
      lines.push(print(b,"for(let @p of @place.projections){"),
        print(b,"    switch(@p.tag){"),
        print(b,"        case PlaceExprKind.Field:try_visit(@visitor.visit_ident(@p.ident));break;"),
        "        case PlaceExprKind.Deref:break;","    }","}");
      break;
    }
    const end=groupEnd(body,i+2),op=read(body.slice(i,end),"@op!@@args"),args=inside(op.args,"("),macro=op.op[0];
    const direct=macro==="try_visit";
    need(direct||macro==="visit_opt"||macro==="walk_list","visitor macro");
    const b=read(args,direct?"@visitor.@method(@@@values)":"@visitor,@method,@@@values",a);
    const method=typeName(b.method[0]);
    let value:string;
    if(direct&&method==="visit_fn"){
      const c=read(b.values,"FnKind::Closure,@decl,@body,*span,@id");
      value="{tag:FnKind.Closure,generics:null},"+use(c.decl,"FnDecl")+","+use(c.body,"BodyId")+",span,"+use(c.id,"LocalDefId");
    }else if(direct&&method==="visit_qpath"){
      const place=bind(b.values,"&@pe.path,*hir_id,@pe.path_span");
      if(place){
        const pe=use(place.pe,"PlaceExpr");
        value=pe+".path,hir_id,"+pe+".path_span";
      }else value=use(read(b.values,"@qpath,*hir_id,*span").qpath,"QPath")+",hir_id,span";
    }else if(direct&&method==="visit_lit"){
      value="hir_id,"+use(read(b.values,"*hir_id,@lit,false").lit,"Lit")+",false";
    }else if(direct&&method==="visit_inline_asm"){
      value=use(read(b.values,"@asm,*hir_id").asm,"InlineAsm")+",hir_id";
    }else if(macro==="visit_opt"&&method==="visit_label"&&b.values[0]==="&"){
      value=use(read(b.values,"&@destination.label").destination,"Destination")+".label";
    }else{
      const ty=[...methods].find(([,suffix])=>"visit_"+suffix===method)?.[0];
      need(ty,"visitor method "+method);
      const path=macro==="walk_list"&&ty==="Ident"?read(b.values,"@list.iter().copied()").list:b.values;
      value=use(path,direct?ty:macro==="walk_list"?"readonly "+ty+"[]":ty+"|null");
    }
    lines.push(direct?"try_visit("+visitor+"."+method+"("+value+"));":macro+"."+method+"("+visitor+","+value+");");
    need(end===body.length||body[end]===";","expected visit separator");
    i=end+1;
  }
  need(!used.size,"unvisited expression field");
  return lines;
}

// The visitor borrows only the fields read by the selected match arms.
// Reuse the same slot for child expressions and for slices. All other
// fields forwarded untouched to an external walker share one reference.
function slot(type:string){
  const value=type.replace("|null","");
  if(value.startsWith("readonly "))return "list";
  switch(value){
    case "HirId":return "hir_id";
    case "Pat":return "pat";
    case "PatExpr":return "bound";
    case "Expr":return "expr";
    case "Block":return "block";
    case "ConstBlock":return "const_block";
    case "BodyId":return "body";
    case "LocalDefId":return "def_id";
    case "TypeNode":return "ty";
    case "PlaceExpr":return "pe";
    case "StructTail":case "Destination":case "Ident":return "detail";
    case "Label":return "opt_label";
    default:return "data";
  }
}

// Both walks match a discriminant, bind borrowed fields, visit them in
// order and return the visitor's output. Check each alternative against
// the payload declared in the selected HIR enum.
function matchArms(hir:RecordScope,a:Captures,kind:"ExprKind"|"PatKind"){
  const decl=hir.source().items.get(kind);
  need(decl,"expression enum");
  const variants=new Map(parts(inside(read(decl.row.slice(decl.start),"enum "+kind+"<'hir>@@variants").variants))
    .map(variant=>[typeName(variant[0]),variant.slice(1)]));
  const arms=inside(a.arms),lines:Row=[],types:Row=[],ctors:{key:string,args:Row,values:Map<string,string>,tag:string}[]=[];
  const keys=new Set<string>();
  const fixed=[a.visitor[0],a.expr[0],"kind","hir_id","span",kind,"StructTailExpr","PlaceExprKind","FnKind","try_visit","walk_list","visit_opt","Result"];
  for(let i=0;i<arms.length;){
    const pos=top(arms,"=>",i),start=pos+1;
    need(pos<arms.length,"expression arm");
    const end=arms[start]==="{"?groupEnd(arms,start):top(arms,",",start);
    let bindings:Map<string,string>|undefined;
    const tags:Row=[];
    for(let n=i;n<pos;){
      const last=Math.min(pos,top(arms,"|",n)),p=read(arms.slice(n,last),kind+"::@name"+(last===n+3?"":"@@payload"));
      const name=typeName(p.name[0]),fields=variants.get(name);
      need(fields,"unknown or repeated expression "+name);
      variants.delete(name);
      const vars=payload(fields,p.payload??[]);
      if(bindings)need(JSON.stringify([...vars])===JSON.stringify([...bindings]),"inconsistent or-pattern");
      tags.push(kind+"."+name);
      bindings=vars;
      n=last+1;
    }
    need(bindings,"missing expression pattern");
    const names=[...bindings.keys()].map(safe);
    distinct([...fixed,...names]);
    const values=new Map<string,string>(),labels:Row=[];
    const fields=[...bindings].map(([name,ty])=>{
      let key=slot(ty);
      if(key==="expr"&&values.has(key))key=values.has("rhs")?"else_opt":"rhs";
      if(key==="list"&&values.has(key))key="after";
      if(key==="bound"&&values.has(key))key="upper";
      need(!values.has(key),"conflicting HIR payload "+key);
      keys.add(key);
      values.set(key,safe(name));
      labels.push(key===safe(name)?key:key+":"+safe(name));
      return ";"+key+":"+ty;
    });
    const args=[...bindings].map(([name,ty])=>safe(name)+":"+ty);
    for(const tag of tags)ctors.push({key:tag.slice(kind.length+1),values,args,tag});
    types.push("    |{tag:"+tags.join("|")+fields.join("")+"}");
    // A binding's canonical id is used by visitors even though the
    // default walker only visits the pattern id and the identifier.
    if(tags[0]==="PatKind.Binding"){
      need(bindings.get("_hir_id")==="HirId","binding HirId");
      bindings.delete("_hir_id");
    }
    const body=statements(arms.slice(start,end),a,bindings);
    const head=tags.map(tag=>"case "+tag+":").join("");
    if(!names.length&&!body.length)lines.push(head+"break;");
    else lines.push(head+"{","    let {"+labels.join(",")+"}=kind;",...body.map(line=>"    "+line),"    break;","}");
    i=end+(arms[end]===","?1:0);
  }
  need(!variants.size,"incomplete expression match");
  const constructors:Row=[];
  for(const {key,tag,values,args} of ctors){
    const slots=[...keys].map(k=>values.get(k)===k?k:k+":"+(values.get(k)??"null"));
    constructors.push("    "+key+"("+args.join(",")+"){return {tag:"+tag+","+slots.join(",")+"} as const},");
  }
  return {lines,types,constructors};
}

export function walkExpression(hir:RecordScope,row:Row){
  const a=read(row,`pub fn walk_expr<'@v,@V:Visitor<'@v>>(@visitor:&mut @V,@expr:&'@v Expr<'@v>)->@V::Result{
    let Expr{hir_id,kind,span}=@expr;
    try_visit!(@visitor.visit_id(*hir_id));
    match *kind @@arms
    @V::Result::output()
  }`);
  const {lines,types,constructors}=matchArms(hir,a,"ExprKind");
  signature(hir,"pub enum StructTailExpr<'hir>{None,Base(&'hir Expr<'hir>),DefaultFields(Span),NoneWithError(ErrorGuaranteed),}");
  signature(hir,"pub enum PlaceExprKind{Field(Ident,Span),Deref(Span),}");
  signature(hir,"pub struct PlaceExpr<'hir>{pub path:QPath<'hir>,pub path_span:Span,pub projections:&'hir[PlaceExprKind],}");
  signature(hir,"pub struct Destination{pub label:Option<Label>,");
  signature(hir,"pub struct LetExpr<'hir>{pub span:Span,pub pat:&'hir Pat<'hir>,pub ty:Option<&'hir Ty<'hir>>,pub init:&'hir Expr<'hir>,pub recovered:ast::Recovered,}");
  signature(hir,"pub struct Closure<'hir>{pub def_id:LocalDefId,pub binder:ClosureBinder,pub constness:Constness,pub capture_clause:CaptureBy,pub bound_generic_params:&'hir[GenericParam<'hir>],pub fn_decl:&'hir FnDecl<'hir>,pub body:BodyId,");
  signature(hir,"pub kind:ExprKind<'hir>,pub span:Span,");
  const api=`${variantTags(hir,"ExprKind")}
${variantTags(hir,"StructTailExpr")}
${variantTags(hir,"PlaceExprKind")}
export interface Destination{label:Label|null}
export interface PlaceExpr{path:QPath;path_span:Span;projections:readonly ({tag:PlaceExprKind.Field;ident:Ident}|{tag:PlaceExprKind.Deref})[]}
export type StructTail={tag:StructTailExpr.Base;base:Expr}|{tag:StructTailExpr.None|StructTailExpr.NoneWithError|StructTailExpr.DefaultFields};
export class Expr{constructor(readonly hir_id:HirId,readonly kind:Kind,readonly span:Span){}}
export type Kind=
${types.join("\n")};
export const Kind={
${constructors.join("\n")}
};`;
  const code=print(a,`export function walk_expr<v,V extends Visitor<v>>(@visitor:V,@expr:Expr):VResult{
    if(!(@expr instanceof Expr))throw TypeError("HIR expression");
    let {hir_id,kind,span}=@expr;
    try_visit(@visitor.visit_id(hir_id));
    switch(kind.tag){
        ${lines.join("\n        ")}
    }
    return Result.output();
}`);
  return {api,code};
}

export function walkPattern(hir:RecordScope,row:Row){
  const a=read(row,`pub fn walk_pat<'@v,@V:Visitor<'@v>>(@visitor:&mut @V,@expr:&'@v Pat<'@v>)->@V::Result{
    let Pat{hir_id,kind,span,default_binding_modes:_}=@expr;
    try_visit!(@visitor.visit_id(*hir_id));
    match *kind @@arms
    @V::Result::output()
  }`);
  signature(hir,"pub struct Pat<'hir>{#[stable_hash(ignore)] pub hir_id:HirId,pub kind:PatKind<'hir>,pub span:Span,pub default_binding_modes:bool,}");
  signature(hir,"Binding(BindingMode,HirId,Ident,Option<&'hir Pat<'hir>>),");
  const {lines,types,constructors}=matchArms(hir,a,"PatKind");
  const api=`${variantTags(hir,"PatKind")}
export class Pat<v=unknown>{constructor(readonly hir_id:HirId,readonly kind:Kind,readonly span:Span){}}
export type Kind=
${types.join("\n")};
export const Kind={
${constructors.join("\n")}
};`;
  const code=print(a,`export function walk_pat<v,V extends Visitor<v>>(@visitor:V,@expr:Pat<v>):VResult{
    if(!(@expr instanceof Pat))throw TypeError("HIR pattern");
    let {hir_id,kind,span}=@expr;
    try_visit(@visitor.visit_id(hir_id));
    switch(kind.tag){
        ${lines.join("\n        ")}
    }
    return Result.output();
}`);
  return {api,code};
}
