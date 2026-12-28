// A type query runs the *super* fold while the public operation starts
// at fold_with. Re-entering that query on its own root would recurse.
import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {folderMethods} from "./folder-methods";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {verifyEvent} from "./linked-schema";
import {members} from "./receiver-types";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);

// flagInfo has verified the generated bitflag wrappers, the exact bit
// values and forwarded OR operator. Keep qualified references, including
// aliases of later declarations, in dependency order.
export function flagConstants(ctx:RecordIndex,name:string,names:Row){
  const b=ctx.scope.find([name]),f=b?.flags;
  need(b&&b.owner.local&&b.kind==="struct"&&f?.bitOr&&names.every(n=>f.members.has(n)),"verified flag set "+name);
  const lines=f.ts.trimEnd().split("\n").slice(2).map(line=>{
    const m=/^export const (\w+) = (.+);$/.exec(line);
    need(m&&f.values.get(m[1])===m[2],"flag declaration");
    const value=m[2].split(" | ").map(key=>f.members.has(key)?b.name+"."+key:key).join(" | ");
    return "    "+m[1]+" = "+value+",";
  });
  need(lines.length===f.members.size,"all flag values");
  const ts=["export enum "+b.name+" {",...lines,"}",""].join("\n");
  const report=checkSimilarity(b.owner.id+"::"+b.name,f.source,ts);
  return {source:f.source,ts,report,spec:ctx.provide(b.owner,"bits."+b.name,ts)};
}

function inputs(ctx:RecordIndex,s:RecordScope,a:Capture){
  const ir=definition(s,"TypeFolder","trait","rustc_type_ir::fold");
  for(const n of ["TypeFoldable","TypeSuperFoldable","PredicateProxy"])definition(s,n,"trait",ir.id);
  const ext=definition(s,"TypeVisitableExt","trait","rustc_type_ir::visit");
  signature(ext,"fn has_type_flags(&self,flags:TypeFlags)->bool;");
  signature(ext,"fn has_infer(&self)->bool");
  definition(s,"TypeFlags","struct","rustc_type_ir::flags");
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"ty::Clauses","type",ty.id);
  definition(s,"ty::Const","type",ty.id+"::consts");
  const r=definition(s,"ty::Region","type",ty.id+"::region");
  const region=r.find(["IrRegionKind"])?.owner;
  need(region?.id==="rustc_type_ir::region_kind"&&s.variant(["ty","ReBound"])?.owner.id===region.id,"bound region");
  signature(region,"ReBound(BoundVarIndexKind,BoundRegion<I>),");
  signature(definition(s,"ty::Binder","type",ty.id+"::sty"),"pub type Binder<'tcx,T>=ir::Binder<TyCtxt<'tcx>,T>;");
  const tcx=definition(s,"TyCtxt","struct",ty.id+"::context");
  signature(tcx,"pub re_erased:Region<'tcx>,");
  signature(ty.child("fold"),"pub fn anonymize_bound_vars<T>(self,value:Binder<'tcx,T>)->Binder<'tcx,T> where T:TypeFoldable<TyCtxt<'tcx>>,");
  signature(definition(s,"Providers","struct","rustc_middle::queries"),"query "+a.query+"(ty:Ty<'tcx>)->Ty<'tcx>");
  const flags=flagConstants(ctx,"TypeFlags",[a.first,a.second]);
  const base=folderMethods(ctx,ir);
  return `import type { TypeSuperFoldable } from ${quote(base.spec)};
import type { Interner,ty } from ${quote(base.inputs)};
export { TypeFolder,type TypeFoldable,type TypeSuperFoldable } from ${quote(base.spec)};
export type { TypeVisitable as TypeVisitableExt,PredicateProxy } from ${quote(base.inputs)};
export { TypeFlags } from ${quote(flags.spec)};
export { debug } from "@rc2ts/linked";
${variantTags(region,"RegionKind")}
export const { ReBound }=RegionKind;
export interface Region<I> { kind():{tag:RegionKind} }
export interface Ty<I> extends TypeSuperFoldable<TyCtxt<I>,Ty<I>> {}
export interface Clauses<I> extends TypeSuperFoldable<TyCtxt<I>,Clauses<I>> {}
export interface Const<I> extends TypeSuperFoldable<TyCtxt<I>,Const<I>> {}
export type Binder<I,T> = ty.Binder<TyCtxt<I>,T>;
export interface TyCtxt<I> extends Interner<TyCtxt<I>> {
    readonly Ty:Ty<I>; readonly Const:Const<I>; readonly Region:Region<I>; readonly Clauses:Clauses<I>;
    readonly lifetimes:{readonly re_erased:Region<I>};
    anonymize_bound_vars<T>(t:Binder<I,T>):Binder<I,T>;
    ${a.query}(value:Ty<I>):Ty<I>;
}
export interface Providers { ${a.query}<I>(tcx:TyCtxt<I>,ty:Ty<I>):Ty<I> }
`;
}

function flags(a:Capture){
  return "TypeFlags."+a.first+" | TypeFlags."+a.second;
}
const mask="TypeFlags::@first|TypeFlags::@second";
function override(row:Row,a:Capture){
  const b={...a},id=row[1];
  if(id==="cx"){
    requireShape(row,"fn cx(&self)->TyCtxt<'@lt>{self.@tcx}",b);
    return substitute("cx(): TyCtxt<$@lt> { return this.@tcx }",b);
  }
  const ty=({fold_ty:"Ty<'@lt>",fold_const:"ty::Const<'@lt>",fold_clauses:"ty::Clauses<'@lt>",
    fold_region:"ty::Region<'@lt>",fold_binder:"ty::Binder<'@lt,@T>",fold_predicate:"@P"} as Record<string,string>)[id];
  need(ty,"folder override");
  const pred=id==="fold_predicate",binder=id==="fold_binder",type=ty.replace("::",".").replace("'@lt","$@lt");
  const generics=pred?"<@P:PredicateProxy<TyCtxt<'@lt>>>":binder?"<@T>":"";
  const tsParams=pred?"<@P extends PredicateProxy<TyCtxt<$@lt>>>":binder?"<@T extends TypeFoldable<TyCtxt<$@lt>,@T>>":"";
  const head="fn "+id+generics+"(&mut self,@v:"+ty+")->"+ty+
    (binder?"where @T:TypeFoldable<TyCtxt<'@lt>>,":"")+"{";
  let body:string;
  if(id==="fold_ty"){
    requireShape(row,head+`if !@v.has_type_flags(${mask}){@v}else if @v.has_infer(){@v.super_fold_with(self)}
      else{self.@tcx.@query(@v)}}`,b);
    body=`if (!@v.has_type_flags(${flags(a)})) {
            return @v
        } else if (@v.has_infer()) {
            return @v.super_fold_with(this)
        } else {
            return this.@tcx.@query(@v)
        }`;
  }else if(binder){
    requireShape(row,head+"let @u=self.@tcx.anonymize_bound_vars(@v);@u.super_fold_with(self)}",b);
    need(b.u!==b.v,"binder variable shadow");
    body="let @u = this.@tcx.anonymize_bound_vars(@v);\n        return @u.super_fold_with(this)";
  }else if(id==="fold_region"){
    requireShape(row,head+"match @v.kind(){ty::ReBound(..)=>@v,_=>self.@tcx.lifetimes.re_erased,}}",b);
    need(b.v!=="ty","region module");
    body=`switch (@v.kind().tag) {
            case ty.ReBound: return @v;
            default: return this.@tcx.lifetimes.re_erased
        }`;
  }else{
    requireShape(row,head+`if @v.has_type_flags(${mask}){@v.super_fold_with(self)}else{@v}}`,b);
    body=`if (@v.has_type_flags(${flags(a)})) {
            return @v.super_fold_with(this)
        } else {
            return @v
        }`;
  }
  need(b.v!=="TypeFlags","flags shadow");
  return substitute(id+tsParams+"(this: this, @v: "+type+"): "+type+" {\n        "+body+"\n    }",b);
}

export function folderErasure(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!["TypeFolder","fold_binder","anonymize_bound_vars","TypeFlags","Providers"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["impl","fn","struct"]);
  need(plan?.items.map(e=>e.kind).join()==="fn,fn,impl,struct,impl","erasure query and visitor");
  const ctx=get(),s=ctx.scope,{items,notes}=plan;
  const names=plan.groups.flat().map(u=>{
    const target=s.find([u.local]);
    need(!u.glob&&u.path.at(-1)===u.local&&target&&sameBinding(s.find(u.path),target),"query import "+u.local);
    return u.local;
  });
  const expected=["TypeFolder","PredicateProxy","TypeFoldable","TypeSuperFoldable","TypeVisitableExt","TypeFlags",
    "Ty","TyCtxt","ty","debug","Providers"];
  need([...names].sort().join()===expected.sort().join(),"erasure imports");
  const [provide,query,inherent,record,impl]=items,a:Capture={};
  requireShape(provide.d.row,`pub(super) fn @provide(@providers:&mut Providers){
    *@providers=Providers{@query,..*@providers};}`,a);
  requireShape(query.d.row,`fn @query<'@lt>(@tcx:TyCtxt<'@lt>,@ty:Ty<'@lt>)->Ty<'@lt>{
    @ty.super_fold_with(&mut @visitor{@tcx})}`,a);
  requireShape(record.d.row,"struct @visitor<'@lt>{@tcx:TyCtxt<'@lt>,}",a);
  const r=inherent.d.row,traces:Row=[];
  for(let i=0;i<r.length;i++)if(r[i]==="debug"&&r[i+1]==="!"){
    const msg=stringToken(r[i+3]);
    need(msg&&/^[^{}]*\{:\?\}[^{}]*$/.test(msg),"fold trace");
    verifyEvent(s,"debug",r.slice(i+3,r.indexOf(")",i)));
    traces.push(r[i+3]);
  }
  need(traces.length===2,"fold events");
  requireShape(r,`impl<'@lt> TyCtxt<'@lt>{
    pub fn @operation<@T>(self,@value:@T)->@T where @T:TypeFoldable<TyCtxt<'@lt>>,{
      if !@value.has_type_flags(${mask}){return @value;}
      debug!(${traces[0]},@value);
      let @after=@value.fold_with(&mut @visitor{@tcx:self});
      debug!(${traces[1]},@after);
      @after
    }}`,a);
  distinct([...names,a.visitor,a.operation,a.query,a.provide,a.providers,a.value,a.after,a.tcx,"self"]);
  need(a.ty!==a.tcx&&a.ty!==a.visitor&&a.tcx!=="constructor","query parameters");
  const rs=impl.d.row,open=rs.indexOf("{");
  requireShape(rs.slice(0,open),"impl<'@lt> TypeFolder<TyCtxt<'@lt>> for @visitor<'@lt>",a);
  const fields=new Set(["cx","fold_ty","fold_region","fold_const","fold_predicate","fold_clauses","fold_binder"]);
  const lines=[...notes(provide.at+1),substitute(`export function @provide(@providers: Providers) {
    @providers.@query = @query;
}`,a),"",...notes(query.at+1),substitute(`function @query<$@lt>(@tcx: TyCtxt<$@lt>, @ty: Ty<$@lt>): Ty<$@lt> {`,a),
    ...notes(query.at+query.d.row.length).map(c=>"    "+c),substitute(`    return @ty.super_fold_with(new @visitor(@tcx))
}`,a),"",...notes(inherent.at+r.indexOf("fn")+1),
    substitute(`export function @operation<$@lt,@T extends TypeFoldable<TyCtxt<$@lt>,@T>>(self: TyCtxt<$@lt>, @value: @T): @T {`,a),
    ...notes(inherent.at+r.length).map(c=>"    "+c),
    substitute(`    if (!@value.has_type_flags(${flags(a)})) {
        return @value;
    }
    debug(%A%)?.(@value);
    let @after = @value.fold_with(new @visitor(self));
    debug(%B%)?.(@after);
    return @after
}`,a).replace(/%([AB])%/g,(_,k)=>quote(stringToken(traces[k==="A"?0:1])!)),
    "",...notes(impl.at+1),substitute(`class @visitor<$@lt> extends TypeFolder<TyCtxt<$@lt>> {
    constructor(readonly @tcx: TyCtxt<$@lt>) { super(); }`,a)];
  let at=impl.at+open+1;
  for(const d of members(rs,open)){
    need(!d.vis&&!d.attrs.length&&fields.delete(d.row[1]),"query override");
    at+=d.row.length;
    const body=override(d.row,a),comments=notes(at).map(c=>"        "+c+"\n").join("");
    lines.push("    "+body.replace("{\n",()=>"{\n"+comments));
  }
  need(!fields.size,"query methods");
  ctx.provide(s,"inputs",inputs(ctx,s,a));
  const spec=quote(ctx.relative(s,"inputs"));
  return ["import { "+names.filter(n=>n!=="ty").join(", ")+" } from "+spec+";","import * as ty from "+spec+";","",...lines,"}",...notes(Infinity),""].join("\n");
}
