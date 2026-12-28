// Walk a signature with caller-provided VisitorResult. An expanded
// try_visit returns from the current Rust function or closure. Each call
// branches once, preserving the residual even for false and zero.
import {bind,inside,print,read,type Captures} from "./choice-head";
import {matchArms,parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {spannedInputs} from "./spanned-inputs";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

const quote=(x:string)=>JSON.stringify(x);
type Inputs=ReturnType<typeof spannedInputs>;
type Notes=(level:number,...words:string[])=>string;
const clauses=`for(@clause,@span)in @tcx.explicit_clauses_of(@id).instantiate_identity(@tcx){
    try_visit!(@visitor.@visit(@span,@clause.skip_norm_wip()));
}`;
const visitType="@tcx.type_of(@id).instantiate_identity().skip_norm_wip()";
function identifiers(a:Captures,locals:string){
  const names=("tcx visitor id kind alias walk trait visit "+locals).trim().split(" ").map(k=>typeName(a[k][0]));
  const reserved=["DefKind","Option","VisitorResult","Span","LocalDefId","TypeVisitable","TyCtxt","Context","try_visit",
    "trace","instrument","span_bug","result","exit","k","next","it","slice","bound","inputs","RangeError","Result"];
  need(names.length===new Set(names).size&&names.every(n=>!reserved.includes(n)),"spanned visitor shadow");
}
function grammar(row:Row){
  const f=read(row,`
    pub trait @trait<'tcx>{
      type Result:VisitorResult=();
      fn @visit(&mut self,@location:Span,@value:impl TypeVisitable<TyCtxt<'tcx>>)->Self::Result;
    }
    #[instrument(level="trace",skip(@tcx,@visitor))]
    pub fn @walk<'tcx,@v:@trait<'tcx>>(@tcx:TyCtxt<'tcx>,@id:LocalDefId,@visitor:&mut @v,)->@v::Result{
      let @kind=@tcx.def_kind(@id);
      trace!(?@kind);
      let mut @alias=||@@aliasBody;
      match @kind @@arms
      @v::Result::output()
    }`);
  const a=read(f.aliasBody,`{
    if let Some(@ty)=@tcx.hir_node_by_def_id(@id).ty(){
      if @ty.is_suggestable_infer_ty(){return @v::Result::output();}
      try_visit!(@visitor.@visit(@ty.span,${visitType}));
    }
    ${clauses}
    @v::Result::output()
  }`,f);
  identifiers(a,"ty clause span");identifiers(a,"location value");
  return {a,arms:matchArms(inside(a.arms))};
}
function emitClauses(a:Captures){
  return print(a,`for (let [@clause, @span] of @tcx.explicit_clauses_of(@id).instantiate_identity(@tcx)) {
    if (try_visit(@visitor.@visit(@span, @clause.skip_norm_wip()))) return result;
}`);
}
function diagnostic(a:Captures,badTy:boolean){
  const s=stringToken(a.text[0]),key="{"+a.kind[0]+":?}";
  need(s&&s.includes(key),"diagnostic discriminator");
  const terms=s.replace(key,"").split("{:#?}");
  need(terms.length===(badTy?2:1)&&terms.every(t=>!/[{}]/.test(t)),"diagnostic arguments");
  return s.split(/(\{[^}]*\})/).filter(Boolean).map(t=>t===key?print(a,"@kind.debug()"):
    t==="{:#?}"?print(a,"@ty.kind().debug(true)"):quote(t)).join(" + ");
}
function renderBody(t:Row,a:Captures,impl:boolean,notes:Notes){
  if(bind(t,"{}",a))return "";
  if(bind(t,"return @alias()",a)||bind(t,"{return @alias();}",a))return print(a,"return @alias();");
  const c=bind(t,"{"+clauses+"}",a);
  if(c)return emitClauses(c);
  const diag=bind(t,"{span_bug!(@tcx.def_span(@id),@@text)}",a);
  if(diag)return print(a,"return span_bug(@tcx.def_span(@id), ")+diagnostic(diag,false)+");";
  const bounds=bind(t,`{
    for(@pred,@span)in @tcx.explicit_item_bounds(@id).iter_identity_copied().map(Unnormalized::skip_norm_wip){
      try_visit!(@visitor.@visit(@span,@pred));
    }
  }`,a);
  if(bounds){
    identifiers(bounds,"pred span");
    return print(bounds,`for (let bound of @tcx.explicit_item_bounds(@id).iter_identity_copied()) {
    let [@pred, @span] = bound.skip_norm_wip();
    if (try_visit(@visitor.@visit(@span, @pred))) return result;
}`);
  }
  const fn=bind(t,`{
    let @hirSig=@tcx.hir_node_by_def_id(@id).fn_decl().unwrap();
    if @hirSig.output.is_suggestable_infer_ty().is_some(){return @v::Result::output();}
    let @tySig=@tcx.fn_sig(@id).instantiate_identity().skip_norm_wip();
    try_visit!(@visitor.@visit(@hirSig.output.span(),@tySig.output()));
    for(@hir,@ty)in @hirSig.inputs.iter().zip(@tySig.inputs().iter()){
      try_visit!(@visitor.@visit(@hir.span,@ty.map_bound(|@x|*@x)));
    }
    ${clauses}
  }`,a);
  if(fn){
    identifiers(fn,"hirSig tySig hir ty x span clause");
    return print(fn,"let @hirSig = @tcx.hir_node_by_def_id(@id).fn_decl().unwrap();\n")+notes(0,"if")+
      print(fn,`if (@hirSig.output.is_suggestable_infer_ty().is_some()) {
    return @visitor.Result.output();
}
let @tySig = @tcx.fn_sig(@id).instantiate_identity().skip_norm_wip();
`)+notes(0,"try_visit")+print(fn,`if (try_visit(@visitor.@visit(@hirSig.output.span(), @tySig.output()))) return result;
let inputs = @hirSig.inputs;
let it = @tySig.inputs().iter();
for (let @hir of inputs) {
    let next = it.next();
    if (next.done) break;
    let @ty = next.value;
    if (try_visit(@visitor.@visit(@hir.span, @ty.map_bound(@x => @x)))) return result;
}
`)+emitClauses(fn);
  }
  const fields=bind(t,`{
    let @span=@tcx.def_ident_span(@id).unwrap();
    let @ty=${visitType};
    try_visit!(@visitor.@visit(@span,@ty));
    let ty::Adt(@def,@args)=@ty.kind()else{span_bug!(@span,@@text,@ty.kind())};
    for @field in @def.all_fields(){
      let @span=@tcx.def_ident_span(@field.did).unwrap();
      let @ty=@field.ty(@tcx,@args);
      try_visit!(@visitor.@visit(@span,@ty));
    }
    ${clauses}
  }`,a);
  if(fields){
    identifiers(fields,"span ty def args field clause");
    return print(fields,`let @span = @tcx.def_ident_span(@id).unwrap();
let @ty = @tcx.type_of(@id).instantiate_identity().skip_norm_wip();
if (try_visit(@visitor.@visit(@span, @ty))) return result;
let k = @ty.kind();
if (k.tag !== "Adt") {
    return span_bug(@span, `)+diagnostic(fields,true)+print(fields,`);
}
let {def: @def, args: @args} = k;
for (let @field of @def.all_fields()) {
    let @span = @tcx.def_ident_span(@field.did).unwrap();
    let @ty = @field.ty(@tcx, @args);
    if (try_visit(@visitor.@visit(@span, @ty))) return result;
}
`)+emitClauses(fields);
  }
  need(impl,"unexpected definition arm");
  const v=read(t,`{
    if of_trait{
      let @span=@tcx.hir_node_by_def_id(@id).expect_item().expect_impl().of_trait.unwrap().trait_ref.path.span;
      let @args=@tcx.impl_trait_ref(@id).instantiate_identity().skip_norm_wip().args;
      let @args=&@args.as_slice()[1..];
      try_visit!(@visitor.@visit(@span,@args));
    }
    let @span=match @tcx.hir_node_by_def_id(@id).ty(){Some(@ty)=>@ty.span,_=>@tcx.def_span(@id),};
    try_visit!(@visitor.@visit(@span,${visitType}));
    ${clauses}
  }`,a);
  identifiers(v,"args span clause");
  return print(v,`if (@kind.of_trait) {
    let @span = @tcx.hir_node_by_def_id(@id).expect_item().expect_impl().of_trait.unwrap().trait_ref.path.span;
    let @args = @tcx.impl_trait_ref(@id).instantiate_identity().skip_norm_wip().args;
    let slice = @args.as_slice();
    if (slice.len() < 1) throw RangeError("slice start out of bounds");
    if (try_visit(@visitor.@visit(@span, slice.slice(1)))) return result;
}
let @span = @tcx.hir_node_by_def_id(@id).ty()?.span ?? @tcx.def_span(@id);
if (try_visit(@visitor.@visit(@span, @tcx.type_of(@id).instantiate_identity().skip_norm_wip()))) return result;
`)+emitClauses(v);
}

function renderArms(arms:ReturnType<typeof matchArms>,a:Captures,inputs:Inputs,notes:Notes){
  const left=new Set(inputs.kinds.keys()),lines:string[]=[],guards=new Map<string,string>();
  for(const {pattern,value} of arms){
    const pos=top(pattern,"if");
    const tags=parts(pattern.slice(0,pos),"|").map(t=>{
      const p=bind(t,"DefKind::@name")??bind(t,"DefKind::@name@@fields");
      need(p&&left.has(p.name[0]),"unreachable definition variant");
      const name=p.name[0],v=inputs.kinds.get(name)!;
      if(!p.fields)need(!v.tuple&&!v.fields,"expected pattern");
      else if(p.fields[0]==="(")need(v.tuple&&parts(inside(p.fields,"(")).length===v.tuple.length&&
        parts(inside(p.fields,"(")).every(r=>r.join("")==="_"),"tuple pattern");
      else need(!v.tuple&&(bind(p.fields,"{..}")||name==="Impl"&&bind(p.fields,"{of_trait}")),"record pattern");
      return name;
    });
    need(tags.length&&new Set(tags).size===tags.length,"repeated tags");
    const leading=notes(0,"DefKind","::",tags[0]);
    const impl=pattern.includes("of_trait");
    need(!impl||tags.length===1,"optional binding");
    const body=renderBody(value,a,impl,notes);
    if(pos<pattern.length){
      const guard=read(pattern.slice(pos),"if @tcx.anon_const_kind(@id)!=ty::AnonConstKind::@except",a);
      need(tags.length===1&&!guards.has(tags[0])&&inputs.anon.has(guard.except[0])&&body.startsWith("return "),"anon guard");
      guards.set(tags[0],leading+print(guard,'if (@tcx.anon_const_kind(@id) !== "@except") ')+body);
      continue;
    }
    const guarded=tags.filter(t=>guards.has(t));
    for(const t of guarded){
      need(!body,"nonempty guarded fallback");
      lines.push("case DefKind."+t+": {",indent(guards.get(t)!),"    break;","}");
    }
    const rest=tags.filter(t=>!guards.has(t));
    for(const tag of tags)left.delete(tag);
    lines.push(...leading?[leading.trimEnd()]:[]);
    if(!rest.length)continue;
    const cases=rest.map(tag=>"case DefKind."+tag+":").join("\n");
    if(body.startsWith("return "))lines.push(cases+" "+body);
    else if(!body)lines.push(cases+" break;");
    else lines.push(cases+" {",indent(body),"    break;","}");
  }
  need(!left.size,"missing definition variants");
  return lines.join("\n");
}

export function spannedWalk(tokens:Row,get:()=>RecordIndex){
  if(!["VisitorResult","try_visit","DefKind","explicit_clauses_of","TyCtxt","span_bug"].every(k=>tokens.includes(k)))return;
  const {a,arms,d,notes,emit}=visitorSource(tokens,grammar);
  const inputs=spannedInputs(get(),d);
  const {tags,resultPath,spec,visitable}=inputs;
  return notes(0,"pub")+`import { DefKind } from ${quote(tags)};
import type { LocalDefId, TyCtxt, Context, Span } from ${quote(spec)};
import type { TypeVisitable } from ${quote(visitable)};
import type { VisitorResult } from ${quote(resultPath)};
import { span_bug, instrument, debug as trace } from "@rc2ts/host";

`+emit`export interface @trait<tcx, R=void, B extends {}=never> {
    Result: VisitorResult<R, B>;
    @visit(@location: Span, @value: TypeVisitable<Context<tcx>>): R;
}

export function @walk<tcx, R, B extends {}>(
    @tcx: TyCtxt<tcx>,
    @id: LocalDefId,
    @visitor: @trait<tcx, R, B>,
): R {
    let exit = instrument("@walk", { @id });
    try {
        let result!: R;
        function try_visit(value: R) {
            let b = @visitor.Result.branch(value);
            if (b === undefined) return false;
            result = @visitor.Result.from_residual(b);
            return true;
        }
        let @kind = @tcx.def_kind(@id);
        trace("@kind")?.(@kind);
        let @alias = () => {
            let @ty = @tcx.hir_node_by_def_id(@id).ty();
            if (@ty !== null) {
${notes(16,"if",a.ty[0])}                if (@ty.is_suggestable_infer_ty()) {
                    return @visitor.Result.output();
                }
${notes(16,"try_visit")}                if (try_visit(
                    @visitor.@visit(@ty.span, @tcx.type_of(@id).instantiate_identity().skip_norm_wip())
                )) return result;
            }
${indent(indent(indent(emitClauses(a))))}
            return @visitor.Result.output()
        };
        switch (@kind.tag) {
${indent(indent(indent(renderArms(arms,a,inputs,notes))))}
        }
        return @visitor.Result.output()
    } finally {
        exit();
    }
}
${notes(0)}`;
}
