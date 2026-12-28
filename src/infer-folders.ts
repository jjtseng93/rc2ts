// Region-insensitive and fallible folds share the interner and borrowed
// inference context. Keep the fast paths distinct from recursive descent.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {folderMethods} from "./folder-methods";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {members} from "./receiver-types";
import {stringToken} from "./record-code";
import {memberName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);
function inputs(ctx:RecordIndex,s:RecordScope){
  const fold=definition(s,"TypeFolder","trait","rustc_type_ir::fold");
  for(const n of ["FallibleTypeFolder","TypeFoldable","TypeSuperFoldable","PredicateProxy"])definition(s,n,"trait",fold.id);
  const visit=definition(s,"TypeVisitableExt","trait","rustc_type_ir::visit");
  for(const f of ["has_infer","has_non_region_infer"])signature(visit,"fn "+f+"(&self)->bool");
  definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"Const","type","rustc_middle::ty::consts");
  definition(s,"ty::Region","type","rustc_middle::ty::region");
  definition(s,"ty::Clauses","type","rustc_middle::ty");
  definition(s,"bug","macro","rustc_span::macros");
  need(s.macro(["bug"])?.owner.id==="rustc_span::macros","resolver bug macro");
  const inf=definition(s,"InferCtxt","struct","rustc_infer::infer");
  definition(s,"FixupResult","type",inf.id);definition(s,"FixupError","struct",inf.id);
  signature(inf,"pub(crate) type FixupResult<T>=Result<T,FixupError>;");
  signature(inf,"pub struct FixupError{unresolved:TyOrConstInferVar,}");
  signature(inf,"pub fn shallow_resolve(&self,ty:Ty<'tcx>)->Ty<'tcx>");
  signature(inf,"pub fn shallow_resolve_const(&self,ct:ty::Const<'tcx>)->ty::Const<'tcx>");
  signature(inf,"lexical_region_resolutions:RefCell<Option<LexicalRegionResolutions<'tcx>>>,");
  signature(inf.find(["LexicalRegionResolutions"])?.owner,
    "pub(crate) fn resolve_region(&self,tcx:TyCtxt<'tcx>,r:ty::Region<'tcx>,)->ty::Region<'tcx>");
  const solve=definition(s,"TyOrConstInferVar","enum","rustc_type_ir::solve");
  definition(inf,"TyOrConstInferVar","enum",solve.id);
  signature(solve,"pub enum TyOrConstInferVar {Ty(TyVid),TyInt(IntVid),TyFloat(FloatVid),Const(ConstVid),}");
  const c=definition(s,"InferConst","enum","rustc_type_ir::const_kind");
  const t=s.variant(["ty","TyVar"])?.owner;
  const r=s.variant(["ty","ReVar"])?.owner;
  need(t?.id==="rustc_type_ir::ty_kind"&&r?.id==="rustc_type_ir::region_kind","kind variants");
  for(const [n,v,scope] of [["Type","TyKind",t],["Const","ConstKind",c],["Region","RegionKind",r]] as const){
    const name=n==="Type"?"sty":n==="Const"?"consts":"region";
    const src=definition(s,"ty::"+v,"type","rustc_middle::ty::"+name);
    const path=n==="Region"?"IrRegionKind":"ir::"+v;
    signature(src,"pub type "+v+"<'tcx>="+path+"<TyCtxt<'tcx>>;");
    need(src.find(path.split("::"))?.owner.id===scope.id,"kind alias");
  }
  for(const [name,kind] of [["TyVar","TyVid"],["IntVar","IntVid"],["FloatVar","FloatVid"],["Infer","InferTy"]]){
    need(s.variant(["ty",name])?.owner.id===t.id,"type variant");
    signature(t,name+"("+kind+"),");
  }
  signature(t,"pub enum InferTy {TyVar(TyVid),IntVar(IntVid),FloatVar(FloatVid),FreshTy(u32),FreshIntTy(u32),FreshFloatTy(u32),}");
  signature(c,"Infer(InferConst),");
  signature(c,"pub enum InferConst {Var(ConstVid),Fresh(u32),}");
  signature(r,"ReVar(RegionVid),");
  const {spec,inputs}=folderMethods(ctx,fold);
  return `import type { TypeSuperFoldable,TypeFoldable } from ${quote(spec)};
import type { Interner } from ${quote(inputs)};
import type { Result } from "@rc2ts/compat";
export { TypeFolder,FallibleTypeFolder,type TypeFoldable,type TypeSuperFoldable } from ${quote(spec)};
export type { TypeVisitable as TypeVisitableExt, PredicateProxy } from ${quote(inputs)};
export { Ok, Err, type Result, bug } from "@rc2ts/compat";
${variantTags(t,"TyKind")}
${variantTags(t,"InferTy")}
${variantTags(c,"ConstKind","ConstTag")}
${variantTags(c,"InferConst")}
${variantTags(r,"RegionKind")}
export const { TyVar,IntVar,FloatVar,FreshTy,FreshIntTy,FreshFloatTy } = InferTy;
// Keep nested discriminants separate from ordinary, non-negative tags.
export function Infer(tag:InferTy){return -1-tag}
export const ConstKind={
    Infer(tag:InferConst){return -1-tag},
    match(k:Kind<ConstTag.Infer,ConstTag,InferConst>){
        if(k.tag!==ConstTag.Infer)return {tag:k.tag,vid:undefined};
        const {tag,vid}=k.value;
        return {tag:-1-tag,vid};
    }
};
type Kind<T extends number,U extends number,V extends number> =
    {tag:T;value:{tag:V;vid:number}} | {tag:Exclude<U,T>};
export function match(k:Kind<TyKind.Infer,TyKind,InferTy>){
    if(k.tag!==TyKind.Infer)return {tag:k.tag,vid:undefined};
    const {tag,vid}=k.value;
    return {tag:-1-tag,vid};
}
export const { ReVar } = RegionKind;

export type TyOrConstInferVar = { tag:"Ty"|"TyInt"|"TyFloat"|"Const"; vid:number };
export const TyOrConstInferVar = {
    Ty(vid:number):TyOrConstInferVar{return {tag:"Ty",vid}},
    TyInt(vid:number):TyOrConstInferVar{return {tag:"TyInt",vid}},
    TyFloat(vid:number):TyOrConstInferVar{return {tag:"TyFloat",vid}},
    Const(vid:number):TyOrConstInferVar{return {tag:"Const",vid}},
};
export class FixupError {
    readonly unresolved:TyOrConstInferVar;
    constructor(fields:{unresolved:TyOrConstInferVar}){this.unresolved=fields.unresolved}
}
export type FixupResult<T> = Result<T,FixupError>;
export interface TyCtxt<I> extends Interner<TyCtxt<I>> {
    readonly Ty:Ty<I>; readonly Const:Const<I>; readonly Region:Region<I>; readonly Clauses:Clauses<I>;
}
export interface Region<I> extends TypeFoldable<TyCtxt<I>,Region<I>> { kind():{tag:RegionKind} }
export interface Ty<I> extends TypeSuperFoldable<TyCtxt<I>,Ty<I>> {
    kind():Kind<TyKind.Infer,TyKind,InferTy>;
    debug():string;
}
export interface Const<I> extends TypeSuperFoldable<TyCtxt<I>,Const<I>> {
    kind():Kind<ConstTag.Infer,ConstTag,InferConst>;
    debug():string;
}
export interface Clauses<I> extends TypeSuperFoldable<TyCtxt<I>,Clauses<I>> {}
export interface InferCtxt<I> {
    tcx:TyCtxt<I>;
    shallow_resolve(t:Ty<I>):Ty<I>;
    shallow_resolve_const(t:Const<I>):Const<I>;
    lexical_region_resolutions:{borrow():{as_ref():{expect(message:string):{
        resolve_region(tcx:TyCtxt<I>,r:Region<I>):Region<I>
    }}}};
}
`;
}

function method(row:Row,a:Capture,fallible:boolean){
  const id=row[1];
  if(id==="cx"){
    requireShape(row,"fn cx(&self)->TyCtxt<'@lt>{self.@field.tcx}",a);
    return substitute("cx(): TyCtxt<$@lt> { return this.@field.tcx }",a);
  }
  const k=id.slice(fallible?9:5),p=k==="predicate",b:Capture={...a};
  const ty=({ty:"Ty<'@lt>",region:"ty::Region<'@lt>",const:(fallible?"ty::":"")+"Const<'@lt>",
    predicate:"@P",clauses:"ty::Clauses<'@lt>"} as Record<string,string>)[k];
  need(ty,"folder slot");
  const type=ty.replace("::",".").replace("'@lt","$@lt");
  const ret=fallible?"Result<"+ty+",Self::Error>":ty;
  const begin="fn "+(fallible?"try_":"")+"fold_"+k+(p?"<@P:PredicateProxy<TyCtxt<'@lt>>>":"")+
    "(&mut self,@v:"+ty+")->"+ret+"{";
  const proto=id+(p?"<@P extends PredicateProxy<TyCtxt<$@lt>>>":"")+"(this: this, @v: "+type+"): "+
    (fallible?"Result<"+type+", FixupError>":type)+" {";
  let code="";
  const shallow=k==="ty"?"shallow_resolve":k==="const"?"shallow_resolve_const":"";
  if(!fallible){
    const step=shallow?"let @z=self.@field."+shallow+"(@v);@z":"@v";
    requireShape(row,begin+"if !@v.has_non_region_infer(){@v}else{"+step+".super_fold_with(self)}}",b);
    const bind=shallow?(b.z===b.v?"@v":"let @z")+" = this.@field."+shallow+"(@v);\n            ":"";
    code=`if (!@v.has_non_region_infer()) {
            return @v
        } else {
            ${bind}return ${shallow?"@z":"@v"}.super_fold_with(this)
        }`;
  }else if(k==="region"){
    const msg=row[row.indexOf("expect")+2];
    requireShape(row,begin+`match @v.kind(){
      ty::ReVar(_)=>Ok(self.@field.lexical_region_resolutions.borrow().as_ref().expect(${msg}).resolve_region(self.@field.tcx,@v)),
      _=>Ok(@v),}}`,b);
    code=`switch (@v.kind().tag) {
            case ty.ReVar: return Ok(this.@field.lexical_region_resolutions.borrow().as_ref()
                .expect(%MESSAGE%).resolve_region(this.@field.tcx, @v));
            default: return Ok(@v)
        }`;
  }else{
    need(shallow,"fallible slot");
    const msg=row[row.indexOf("bug")+3];
    need(/^[^{}]*\{:\?\}[^{}]*$/.test(stringToken(msg)??""),"debug format");
    const cases=k==="ty"?[["TyVar","Ty"],["IntVar","TyInt"],["FloatVar","TyFloat"]]:[["Var","Const"]];
    const arms=cases.map(([tag,name])=>k==="ty"?
      `ty::Infer(ty::${tag}(@vid))=>{Err(FixupError{unresolved:TyOrConstInferVar::${name}(@vid)})}`:
      `ty::ConstKind::Infer(InferConst::${tag}(@vid))=>{return Err(FixupError{unresolved:super::TyOrConstInferVar::${name}(@vid)});}`);
    const rest=k==="ty"?"ty::Infer(_)":"ty::ConstKind::Infer(InferConst::Fresh(_))";
    const other=k==="ty"?"_=>@v.try_super_fold_with(self),}":"_=>{}}@v.try_super_fold_with(self)";
    requireShape(row,begin+`if !@v.has_infer(){Ok(@v)}else{
      let @v=self.@field.${shallow}(@v);match @v.kind(){${arms.join("")}
      ${rest}=>{bug!(${msg},@v);}${other}}}`,b);
    const prefix=k==="ty"?"ty.":"InferConst.";
    const variant=k==="ty"?"ty.Infer":"ty.ConstKind.Infer";
    const lines=cases.map(([tag,name])=>`                case ${variant}(${prefix}${tag}): return Err(new FixupError({ unresolved: TyOrConstInferVar.${name}(@vid!) }));`);
    const otherTags=k==="ty"?["FreshTy","FreshIntTy","FreshFloatTy"]:["Fresh"];
    const fallback=otherTags.map(tag=>"                case "+variant+"("+prefix+tag+"):").join("\n");
    code=`if (!@v.has_infer()) {
            return Ok(@v)
        } else {
            @v = this.@field.${shallow}(@v);
            const { tag, ${b.vid==="vid"?"vid":"vid: @vid"} } = ${k==="ty"?"ty":"ty.ConstKind"}.match(@v.kind());
            switch (tag) {
${lines.join("\n")}
${fallback}
                    bug(%MESSAGE%, @v.debug());
            }
            return @v.try_super_fold_with(this)
        }`;
  }
  need(!["tag","Ok","Err","ty","bug","InferConst","FixupError","TyOrConstInferVar",b.vid].includes(b.v),"shadowed variable");
  const m=row.includes("bug")?row[row.indexOf("bug")+3]:row[row.indexOf("expect")+2];
  if(b.vid)distinct([b.vid,"tag","ty","Err","InferConst","FixupError","TyOrConstInferVar","bug"]);
  const rendered=substitute(proto+"\n        "+code+"\n    }",b);
  if(!rendered.includes("%MESSAGE%"))return rendered;
  const message=stringToken(m);
  need(message!==undefined,"resolver message");
  return rendered.replace("%MESSAGE%",()=>quote(message));
}

function folderClass(item:Entry,a:Capture,fallible:boolean,notes:(at:number)=>Row){
  const name=fallible?"FallibleTypeFolder":"TypeFolder",local=fallible?"@full":"@deep";
  const row=item.d.row,open=row.indexOf("{");
  requireShape(row.slice(0,open),"impl<'@a,'@lt>"+name+"<TyCtxt<'@lt>> for "+local+"<'@a,'@lt>",a);
  const methods=[...members(row,open)];
  let offset=item.at+open+1;
  if(fallible){
    const e=methods.shift()?.row??[];
    requireShape(e,"type Error=FixupError;",a);
    offset+=e.length;
  }
  const lines=[substitute((fallible?"":"export ")+"class "+local+"<$@a,$@lt> extends "+name+
    "<TyCtxt<$@lt>"+(fallible?", FixupError":"")+"> {\n    constructor(readonly @field: InferCtxt<$@lt>) { super(); }",a)];
  if(!fallible)lines.push(substitute("    static "+memberName(a.new)+"<$@a,$@lt>(@field: InferCtxt<$@lt>) { return new @deep<$@a,$@lt>(@field) }",a));
  const names=new Set(["cx",...(fallible?["try_fold_ty","try_fold_region","try_fold_const"]:["fold_ty","fold_const","fold_predicate","fold_clauses"])]);
  for(const d of methods){
    need(!d.vis&&names.delete(d.row[d.start+1])&&d.attrs.every(r=>r.join("")==="inline"),"resolver method");
    const code=method(d.row.slice(d.start),a,fallible);
    offset+=d.row.length;
    const comments=notes(offset).map(line=>"            "+line);
    lines.push("    "+(comments.length&&code.includes("            return ")?
      code.replace("            return ",()=>comments.join("\n")+"\n            return "):comments.concat(code).join("\n")));
  }
  need(!names.size,"resolver methods");
  return [...lines,"}"].join("\n");
}

export function inferFolders(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!["TypeFolder","FallibleTypeFolder","shallow_resolve_const","lexical_region_resolutions"].every(n=>tokens.includes(n)))return;
  const plan=implementationItems(tokens,["fn","struct","impl"]);
  need(plan?.items.map(e=>e.kind).join()==="struct,impl,impl,fn,struct,impl","folder pair");
  const ctx=get(),s=ctx.scope,{items,notes}=plan;
  const names=plan.groups.flat().map(u=>{
    const target=s.find([u.local]);
    need(!u.glob&&u.path.at(-1)===u.local&&target&&sameBinding(s.find(u.path),target),"folder import "+u.local);
    return u.local;
  });
  const expected=["ty","Const","FallibleTypeFolder","InferConst","Ty","TyCtxt","TypeFoldable","TypeFolder",
    "TypeSuperFoldable","TypeVisitableExt","bug","PredicateProxy","FixupError","FixupResult","InferCtxt","TyOrConstInferVar"];
  need([...names].sort().join()===expected.sort().join(),"resolver imports");
  const [first,ctor,normal,fn,last,attempt]=items,a:Capture={};
  const fields="<'@a,'@lt>{@field:&'@a InferCtxt<'@lt>,}";
  requireShape(first.d.row,"pub struct @deep"+fields,a);
  requireShape(last.d.row,"struct @full"+fields,a);
  requireShape(ctor.d.row,`impl<'@a,'@lt>@deep<'@a,'@lt>{
    #[inline] pub fn @new(@field:&'@a InferCtxt<'@lt>)->Self{@deep{@field}}}`,a);
  requireShape(fn.d.row,`pub fn @resolve<'@lt,@T>(@field:&InferCtxt<'@lt>,@val:@T)->FixupResult<@T>
    where @T:TypeFoldable<TyCtxt<'@lt>>, {@val.try_fold_with(&mut @full{@field})}`,a);
  distinct([...names,a.deep,a.full,a.field,a.resolve,a.val,a.T,"Result","Err","Ok"]);
  need(a.new!=="prototype"&&a.field!=="constructor"&&a.a!==a.lt,"folder names");
  const start=notes(normal.at+1);
  const deep=folderClass(normal,a,false,notes);
  const main=substitute(`export function @resolve<$@lt, @T extends TypeFoldable<TyCtxt<$@lt>, @T>>(
    @field: InferCtxt<$@lt>, @val: @T,
): FixupResult<@T> {
    return @val.try_fold_with(new @full(@field))
}`,a);
  const sections=[...start,deep,"",...notes(fn.at+1),main,"",...notes(attempt.at+1),folderClass(attempt,a,true,notes),...notes(Infinity)];
  ctx.provide(s,"inputs",inputs(ctx,s));
  const spec=quote(ctx.relative(s,"inputs"));
  return ["import * as ty from "+spec+";","import { "+names.filter(n=>n!=="ty").join(", ")+", Result, Ok, Err } from "+spec+";","",...sections,""].join("\n");
}
